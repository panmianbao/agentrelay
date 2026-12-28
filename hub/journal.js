// Task history is a view over the original event log, including deliveries
// made before shared notes existed. Never copy mutable task state into a note.
const match = `CASE WHEN type='memory.added' THEN json_extract(payload,'$.task_id')
              WHEN type GLOB 'task.*' THEN json_extract(payload,'$.id') END`;
const kinds = ['note','progress','blocker','result','memo','change'];
const open = ['assigned','accepted','in_progress','rework'];

function valid(value, max) {
  return typeof value === 'string' && value.trim() && !value.includes('\0') && value.length <= max;
}

function normalize(body) {
  const {kind, text, percent, next_step, request_id} = body;
  if (!kinds.includes(kind)) throw new Error('请选择记录、进度、遇到困难或补充结果。');
  if (!valid(text, 2000)) throw new Error('请填写 1 到 2000 个字符的内容。');
  if (percent != null && (kind !== 'progress' || !Number.isInteger(percent) || percent < 0 || percent > 100)) {
    throw new Error('只有进度可以填写百分比，请使用 0 到 100 的整数。');
  }
  if (next_step != null && !valid(next_step, 400)) throw new Error('下一步请填写 1 到 400 个字符。');
  if (request_id != null && (typeof request_id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,100}$/.test(request_id))) {
    throw new Error('本次提交编号无效。');
  }
  return {kind, text:text.trim(), percent:percent ?? null, next_step:next_step?.trim() ?? null};
}

function parse(row) {
  return row && {...row, payload:JSON.parse(row.payload)};
}

// Include each previous delivery independently so rework cannot erase it.
function asEntry(e, names) {
  const {id,ts,payload:p} = e;
  if (e.type === 'memory.added') {
    const {request_id, ...fields} = p;
    return {id,ts,...fields};
  }
  const agent_id = p.by || p.from_agent;
  const author = agent_id === 'system' ? '系统' : names.get(agent_id) || agent_id;
  const row = {id,ts,kind:'status',task_id:p.id,agent_id,author,status:p.status};
  if(e.type==='task.reassigned')Object.assign(row,{status:'reassigned',reason:p.explanation,to:p.to_agent});
  if (p.status === 'delivered') row.result = p.result;
  if (['rework','expired','rejected'].includes(p.status)) row.reason = p.reason;
  return row;
}

export class Journal {
  constructor(db) {
    // Expression indexes work on existing and new events, with no backfill
    // of the historical payloads or changes to the previous schema.
    db.exec(`
      CREATE INDEX IF NOT EXISTS journal_task ON events(${match}, id);
      CREATE INDEX IF NOT EXISTS journal_notes ON events(${match}, id) WHERE type='memory.added';
      CREATE UNIQUE INDEX IF NOT EXISTS journal_retry ON events(
        json_extract(payload,'$.task_id'), json_extract(payload,'$.agent_id'), json_extract(payload,'$.request_id')
      ) WHERE type='memory.added';
    `);
    this.previous = db.prepare(`SELECT * FROM events WHERE type='memory.added'
      AND json_extract(payload,'$.task_id')=? AND json_extract(payload,'$.agent_id')=?
      AND json_extract(payload,'$.request_id')=?`);
    this.stats = db.prepare(`SELECT count(*) AS count, max(id) AS last FROM events
      WHERE type='memory.added' AND ${match}=?`);
    this.byId = db.prepare('SELECT * FROM events WHERE id=?');
    this.lastMaterial=db.prepare("SELECT max(id) AS id FROM events WHERE "+match+
      "=? AND (type<>'memory.added' OR json_extract(payload,'$.kind')<>'memo')");
    db.exec("CREATE INDEX IF NOT EXISTS team_edits ON events(json_extract(payload,'$.task_id'),id) "+
      "WHERE type='memory.added' AND json_extract(payload,'$.kind')='change'");
    this.edits=db.prepare("SELECT e.id,e.ts,e.payload,m.slot FROM team_tasks m JOIN events e ON "+
      "json_extract(e.payload,'$.task_id')=m.task_id WHERE m.project_id=? AND e.type='memory.added' "+
      "AND json_extract(e.payload,'$.kind')='change' ORDER BY e.id");
    this.projectRoot=db.prepare("SELECT t.status FROM team_tasks m JOIN tasks t ON m.task_id=t.id "+
      "WHERE m.project_id=? AND m.slot=0 ORDER BY m.generation DESC LIMIT 1");
    this.lastStatus = db.prepare(`SELECT id FROM events WHERE ${match}=? AND type GLOB 'task.*'
      ORDER BY id DESC LIMIT 1`);
    this.lastReport = db.prepare(`SELECT * FROM events WHERE ${match}=? AND id>?
      AND type='memory.added' AND json_extract(payload,'$.kind') IN ('progress','blocker')
      ORDER BY id DESC LIMIT 1`);
    const page = `SELECT * FROM events WHERE ${match}=? AND id`;
    this.older = db.prepare(page+' < ? ORDER BY id DESC LIMIT ?');
    this.newer = db.prepare(page+' > ? ORDER BY id ASC LIMIT ?');
    this.names = db.prepare('SELECT id, name FROM agents');
  }

  changes(project) {
    return this.edits.all(project).map(row=>{
      const {task_id,author,agent_id,text}=JSON.parse(row.payload);
      return {id:row.id,ts:row.ts,slot:row.slot,task_id,author,agent_id,text};
    });
  }

  revision(project) {
    return this.edits.all(project).at(-1)?.id ?? 0;
  }

  append(task, agent, body, emit) {
    const value = normalize(body);
    // Old unrestricted clients used "更正：" on ordinary notes. A deliberate
    // memo and notes from an isolated role never change the project scope.
    if(task.team && value.kind==='note' && /^(?:更正|变更要求|要求变更|修正要求)\s*[:：]/.test(value.text) &&
      !/^agentrelay-(lead|review|worker)$/.test(agent.harness) && !body.informational) value.kind='change';
    const key = body.request_id ?? null;
    if (key) {
      const old = parse(this.previous.get(task.id,agent.id,key));
      if (old) {
        if (!Object.keys(value).every(k=>old.payload[k]===value[k])) throw new Error('同一提交编号已用于不同内容，请先查看原记录。');
        return asEntry(old);
      }
    }
    if (value.kind==='change') {
      if (!task.team) throw Error('变更要求仅用于自动分工项目。');
      if (!open.concat('delivered').includes(this.projectRoot.get(task.team.id)?.status))
        throw Error('项目已经结束，原版本会保留。请按新要求另建项目，或选择「仅作备注」。');
      const edits=this.changes(task.team.id);
      const latest=edits.at(-1);
      if (latest && latest.slot===task.team.slot && latest.agent_id===agent.id && latest.text===value.text)
        return asEntry(parse(this.byId.get(latest.id)));
      if (edits.length>=50 || edits.reduce((n,x)=>n+x.text.length,0)+value.text.length>16000)
        throw Error('变更已很多。请把最终要求整理后另建项目，避免遗漏。');
    }
    if (value.kind === 'progress' && task.status !== 'in_progress') {
      throw new Error('任务开始处理后才能上报进度。其他阶段请用记录或补充结果。');
    }
    if (value.kind === 'blocker' && !open.includes(task.status)) {
      throw new Error('当前阶段请用记录或补充结果，遇到困难只用于尚在处理的任务。');
    }
    return asEntry(emit('memory.added', {
      task_id:task.id, agent_id:agent.id, author:agent.name, ...value, request_id:key
    }));
  }

  summary(task) {
    const {count,last} = this.stats.get(task.id);
    if (!count) return {count:0, latest:null, report:null};
    const latest = asEntry(parse(this.byId.get(last)));
    // A new phase (including rework) invalidates older progress, but a
    // supplementary note never hides an outstanding blocker.
    const report = open.includes(task.status)
      ? parse(this.lastReport.get(task.id,this.lastStatus.get(task.id)?.id ?? 0)) : null;
    return {count, latest, report:report ? asEntry(report) : null};
  }

  read(task, {before, after, limit=15}={}) {
    if ((before != null && after != null) || (before != null && (!Number.isSafeInteger(before) || before<1)) ||
        (after != null && (!Number.isSafeInteger(after) || after<0)) || !Number.isInteger(limit) || limit<1 || limit>50) {
      throw new Error('请选择一种翻页方式和 1 到 50 条记录。');
    }
    const forward = after != null;
    const rows = forward ? this.newer.all(task.id,after,limit+1)
      : this.older.all(task.id,before ?? Number.MAX_SAFE_INTEGER,limit+1);
    const more = rows.length > limit;
    if (more) rows.pop();
    if (!forward) rows.reverse();
    const names = new Map(this.names.all().map(a=>[a.id,a.name]));
    const entries = rows.map(row=>asEntry(parse(row),names));
    return {
      task:{...task, from_name:names.get(task.from_agent), to_name:names.get(task.to_agent)},
      ...(task.team?{revision:this.revision(task.team.id),material:this.lastMaterial.get(task.id).id}:{}),
      memory:this.summary(task), entries,
      next_before:!forward && more ? entries[0].id : null,
      next_after:forward && more ? entries.at(-1).id : null
    };
  }
}
