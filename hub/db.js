// Event-sourced store on Node's built-in SQLite. Zero native dependencies.
// All mutations append to `events` (append-only, replayable) and update
// projection tables inside the same transaction.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { assertTransition, assertActor } from './state.js';
import { Journal } from './journal.js';
import { Claims, projectRoot } from './claims.js';

const now = () => new Date().toISOString();
const shortId = (p) => `${p}-${randomUUID().slice(0, 8)}`;

export class Store {
  constructor(dataDir, onEvent = () => {}) {
    mkdirSync(dataDir, { recursive: true });
    this.onEvent = onEvent;
    this.db = new DatabaseSync(path.join(dataDir, 'relay.db'));
    this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode = WAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        type TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        harness TEXT NOT NULL,
        workdir TEXT NOT NULL,
        last_seen TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        from_agent TEXT NOT NULL,
        to_agent TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        files TEXT NOT NULL DEFAULT '[]',
        deliverable TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        result TEXT,
        reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS claims (
        path TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        task_id TEXT,
        claimed_at TEXT NOT NULL,
        file_key TEXT NOT NULL,
        project_root TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS team_tasks (
        project_id TEXT NOT NULL,
        slot INTEGER NOT NULL,
        generation INTEGER NOT NULL,
        task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id),
        PRIMARY KEY(project_id,slot,generation)
      );
      CREATE TABLE IF NOT EXISTS relay_workspace (
        singleton INTEGER PRIMARY KEY CHECK (singleton=1),
        id TEXT UNIQUE NOT NULL,
        output_local INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS project_records (
        id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        record TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL,
        text TEXT NOT NULL,
        ts TEXT NOT NULL
      );
    `);
    this.db.prepare('INSERT OR IGNORE INTO relay_workspace(singleton,id) VALUES (1,?)').run(randomUUID());
    if(!this.db.prepare('PRAGMA table_info(team_tasks)').all().some(c=>c.name==='revision'))
      this.db.exec('ALTER TABLE team_tasks ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
    this.claims = new Claims(this.db);
    this.journal = new Journal(this.db);
    // Local auth token, generated once, never leaves the machine.
    const tokenFile = path.join(dataDir, 'token.txt');
    if (!existsSync(tokenFile)) writeFileSync(tokenFile, randomUUID(), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    this.token = readFileSync(tokenFile, 'utf8').trim();
    if (!this.token) throw new Error('Empty token.txt: start with a fresh data directory');
  }

  #pending = [];

  #emit(type, payload) {
    const ts = now();
    const info = this.db
      .prepare('INSERT INTO events (ts, type, payload) VALUES (?, ?, ?)')
      .run(ts, type, JSON.stringify(payload));
    const event = { id: Number(info.lastInsertRowid), ts, type, payload };
    this.#pending.push(event);
    return event;
  }

  #tx(fn) {
    // Desktop checkpoints also write this WAL. Reserve the write slot before
    // reading so an intervening checkpoint cannot invalidate the snapshot.
    this.db.exec('BEGIN IMMEDIATE');
    let out;
    try {
      out = fn();
      this.db.exec('COMMIT');
    } catch (err) {
      this.#pending.length = 0;
      this.db.exec('ROLLBACK');
      throw err;
    }
    // Notify the board after the entire operation has committed.
    for (const event of this.#pending.splice(0)) this.onEvent(event);
    return out;
  }

  touchAgent(agentId) {
    this.db.prepare('UPDATE agents SET last_seen = ? WHERE id = ?').run(now(), agentId);
  }

  registerAgent({ id, name, harness, workdir }) {
    return this.#tx(() => {
      const existing = id
        ? this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id)
        : this.db.prepare('SELECT * FROM agents WHERE name = ?').get(name);
      const agent = {
        id: existing?.id ?? shortId('agent'),
        name: name ?? existing?.name,
        harness: harness ?? existing?.harness ?? 'generic',
        workdir: workdir ?? existing?.workdir ?? '',
        last_seen: now(),
      };
      this.db
        .prepare(`INSERT INTO agents (id, name, harness, workdir, last_seen)
                  VALUES (?, ?, ?, ?, ?)
                  ON CONFLICT(id) DO UPDATE SET name=excluded.name, harness=excluded.harness,
                  workdir=excluded.workdir, last_seen=excluded.last_seen`)
        .run(agent.id, agent.name, agent.harness, agent.workdir, agent.last_seen);
      this.#emit('agent.registered', agent);
      return agent;
    });
  }

  listAgents() {
    const agents = this.db.prepare('SELECT * FROM agents ORDER BY name').all();
    return agents.map((a) => {
      const busy = this.db
        .prepare("SELECT COUNT(*) AS n FROM tasks WHERE to_agent = ? AND status = 'in_progress'")
        .get(a.id).n;
      const pending = this.db
        .prepare("SELECT COUNT(*) AS n FROM tasks WHERE to_agent = ? AND status IN ('assigned','rework')")
        .get(a.id).n;
      return { ...a, status: busy > 0 ? 'busy' : pending > 0 ? 'pending' : 'idle' };
    });
  }

  getAgent(id) {
    return this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id);
  }

  createTask({ from, to, title, description = '', files = [], deliverable = '', team, revision=0 }) {
    return this.#tx(() => {
      if (!this.getAgent(from)) throw new Error(`Unknown dispatcher agent: ${from}`);
      if (!this.getAgent(to)) throw new Error(`Unknown target agent: ${to}`);
      if (from === to) throw new Error('Cannot assign a task to yourself');
      if(team!==undefined){
        const {id,slot,generation}=team||{};
        if(typeof id!=='string'||!/^team-[0-9a-f]{32}$/.test(id)||!Number.isInteger(slot)||slot<0||slot>5||
          !Number.isInteger(generation)||generation<0||generation>99||!Array.isArray(files)||files.length)
          throw Error('分工编号或任务资料无效。');
        const found=this.db.prepare('SELECT task_id FROM team_tasks WHERE project_id=? AND slot=? AND generation=?')
          .get(id,slot,generation);
        if(found){
          const t=this.getTask(found.task_id);
          if(t.from_agent!==from||t.to_agent!==to||t.title!==title||t.description!==description||t.deliverable!==deliverable)
            throw Error('不能覆盖已有分工。');
          return t;
        }
        if(revision!==this.journal.revision(id))throw Error('项目要求已改变，请先读取变更。');
        if(generation>0){
          const old=this.db.prepare('SELECT t.*,m.revision FROM tasks t JOIN team_tasks m ON t.id=m.task_id WHERE m.project_id=? AND m.slot=? AND m.generation=?').get(id,slot,generation-1);
          const edited=slot>0 && old && revision>old.revision;
          if(!old||old.from_agent!==from||old.to_agent!==to||old.title!==title||
            (!edited && (old.status!=='expired'||old.description!==description||old.deliverable!==deliverable)))
            throw Error('只能补发已过期或要求有变更的分工。');
          if(edited && !['verified','expired','rejected'].includes(old.status)){
            this.db.prepare("UPDATE tasks SET status='superseded',reason=?,updated_at=? WHERE id=?")
              .run('要求已更新，原结果仅供回看。',now(),old.id);
            this.#emit('task.superseded',{...this.getTask(old.id),by:from});
          }
        }
        if(slot!==0){
          const parent=this.db.prepare('SELECT t.to_agent,t.status FROM tasks t JOIN team_tasks m ON t.id=m.task_id WHERE m.project_id=? AND m.slot=0 ORDER BY m.generation DESC LIMIT 1').get(id);
          if(parent?.to_agent!==from||parent.status!=='in_progress')throw Error('只能由进行中项目的负责人派发子任务。');
        }
      }
      const task = {
        id: shortId('task'),
        from_agent: from,
        to_agent: to,
        title,
        description,
        files: JSON.stringify(files),
        deliverable,
        status: 'assigned',
        result: null,
        reason: null,
        created_at: now(),
        updated_at: now(),
      };
      this.db
        .prepare(`INSERT INTO tasks (id, from_agent, to_agent, title, description, files,
                   deliverable, status, result, reason, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(task.id, task.from_agent, task.to_agent, task.title, task.description,
          task.files, task.deliverable, task.status, task.result, task.reason,
          task.created_at, task.updated_at);
      if(team)this.db.prepare('INSERT INTO team_tasks(project_id,slot,generation,task_id,revision) VALUES (?,?,?,?,?)')
        .run(team.id,team.slot,team.generation,task.id,revision);
      this.#emit('task.assigned', this.getTask(task.id));
      return this.getTask(task.id);
    });
  }

  getTask(id) {
    const t = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!t) return null;
    const team=this.db.prepare('SELECT project_id AS id,slot,generation FROM team_tasks WHERE task_id=?').get(id);
    return { ...t, files: JSON.parse(t.files), result: t.result ? JSON.parse(t.result) : null, ...(team?{team}:{}) };
  }

  // Only an unstarted project assignment can change hands automatically.
  // The old assignment remains visible in the event log.
  reroute(id,{agent,previous,to,reason,expected_last}) {
    return this.#tx(()=>{
      const t=this.getTask(id);
      if(!t?.team?.slot||!['assigned','rework'].includes(t.status)||agent!==t.from_agent||
        t.to_agent!==previous||to===previous||to===agent||!this.getAgent(to)||
        typeof reason!=='string'||!reason.trim()||reason.length>500||
        this.journal.read(t,{limit:1}).entries.at(-1)?.id!==expected_last)throw Error('当前不能改派该任务。');
      this.db.prepare('UPDATE tasks SET to_agent=?,updated_at=? WHERE id=?').run(to,now(),id);
      const updated=this.getTask(id);
      this.#emit('task.reassigned',{...updated,by:agent,previous,explanation:reason});
      return updated;
    });
  }

  listTasks(filter = {}) {
    const rows = filter.status?this.db.prepare('SELECT id FROM tasks WHERE status=? ORDER BY created_at').all(filter.status)
      :this.db.prepare('SELECT id FROM tasks ORDER BY created_at').all();
    let tasks = rows.map((r) => this.getTask(r.id));
    if (filter.agent) {
      tasks = tasks.filter((t) => t.from_agent === filter.agent || t.to_agent === filter.agent);
    }
    if (filter.memory) return tasks.map(t=>({...t, memory:this.journal.summary(t)}));
    return tasks;
  }

  taskMemory(id, options) {
    const task = this.getTask(id);
    if (!task) throw new Error('找不到该任务，请核对编号。');
    return this.journal.read(task,options);
  }

  appendMemory(id, body) {
    return this.#tx(()=>{
      const task = this.getTask(id);
      if (!task) throw new Error('找不到该任务，请核对编号。');
      const author = typeof body.agent === 'string' && this.getAgent(body.agent);
      if (!author) throw new Error('请先登记工作区成员。');
      const entry=this.journal.append(task, author, body, (type, payload)=>this.#emit(type,payload));
      this.touchAgent(author.id);
      return entry;
    });
  }

  transitionTask(id, to, agentId, extra = {}) {
    return this.#tx(() => {
      const task = this.getTask(id);
      if (!task) throw new Error(`Unknown task: ${id}`);
      assertTransition(task.status, to);
      assertActor(task, to, agentId);
      if(task.team && (extra.expected_revision!==undefined||(!task.team.slot&&['delivered','verified'].includes(to))) &&
        (extra.expected_revision??0)!==this.journal.revision(task.team.id))throw Error('项目要求已改变，请重新核对。');
      if(extra.expected_material!==undefined && (!task.team || this.journal.lastMaterial.get(id).id!==extra.expected_material))
        throw Error('刚收到新的共享记录，请重新读取再继续。');
      // Do not commit an automatic delivery based on a stale snapshot.
      // Check the event watermark inside the same transaction as the write.
      if (extra.expected_last !== undefined &&
          this.journal.read(task,{limit:1}).entries.at(-1)?.id !== extra.expected_last) {
        throw new Error('刚收到新的共享记录，请重新读取再继续。');
      }
      if(task.team&&['delivered','verified'].includes(to)&&!task.team.slot){
        const children=this.db.prepare(`SELECT m.slot,m.revision,t.status FROM tasks t JOIN team_tasks m ON t.id=m.task_id
          WHERE m.project_id=? AND m.slot>0 AND m.generation=(
            SELECT MAX(m2.generation) FROM team_tasks m2 WHERE m2.project_id=m.project_id AND m2.slot=m.slot)
          ORDER BY m.slot`).all(task.team.id);
        // Only a matching, desktop-created single-author project may skip
        // the child gate. No request flag from a task client grants this.
        const direct=!children.length&&this.db.prepare(`SELECT 1 FROM project_records
          WHERE id=? AND json_extract(record,'$.mode')='direct'
            AND json_extract(record,'$.root.id')=? AND json_extract(record,'$.root.created')=?
            AND json_array_length(record,'$.steps')=0 AND json_array_length(record,'$.members')=1
            AND json_extract(record,'$.leader')=json_extract(record,'$.reviewer')
            AND json_extract(record,'$.stage') IN ('merging','final')`)
          .get(task.team.id,task.id,task.created_at);
        if(!direct&&(children.length<2||children.some((x,i)=>x.slot!==i+1||x.status!=='verified')))throw Error('仍有分工尚未验收。');
        const changed=this.journal.changes(task.team.id);
        if(children.some(c=>changed.some(e=>(!e.slot||c.slot===e.slot)&&e.id>c.revision)))
          throw Error('已变更的分工需要重新交付和验收。');
      }
      const result = to === 'delivered' ? JSON.stringify(extra.result ?? {}) : task.result ? JSON.stringify(task.result) : null;
      const reason = extra.reason ?? task.reason;
      this.db
        .prepare('UPDATE tasks SET status = ?, result = ?, reason = ?, updated_at = ? WHERE id = ?')
        .run(to, result, reason, now(), id);
      const updated = this.getTask(id);
      this.#emit(`task.${to}`, { ...updated, by: agentId });
      if (to === 'delivered') {
        // Text-only sessions never acquire files. Do not clear unscoped
        // claims made by an ordinary chat under the same member name.
        const rows = this.db.prepare(
          'SELECT rowid AS row_id,path FROM claims WHERE agent_id = ? AND (task_id = ? OR (? = 1 AND task_id IS NULL))'
        ).all(agentId, id, extra.expected_last===undefined && extra.expected_material===undefined?1:0);
        this.#release(agentId, rows);
      }
      return updated;
    });
  }

  inbox(agentId) {
    const actionable = this.listTasks({ agent: agentId }).filter(
      (t) =>
        (t.to_agent === agentId && ['assigned', 'rework'].includes(t.status)) ||
        (t.from_agent === agentId && ['delivered', 'rejected', 'expired'].includes(t.status))
    );
    this.touchAgent(agentId);
    return actionable;
  }

  claimFiles(agentId, paths, taskId = null, project) {
    return this.#tx(() => {
      const agent=this.getAgent(agentId);
      if (!agent) throw new Error('Unknown agent');
      if (taskId && !this.getTask(taskId)) throw new Error('Unknown task');
      if (!Array.isArray(paths)||!paths.length||paths.length>100) throw Error('请填写 1 至 100 个文件路径。');
      const root=projectRoot(agent.workdir,project);
      const {claimed,conflicts}=this.claims.acquire(agentId, paths, taskId, root, now());
      if (conflicts.length) this.#emit('claim.conflict', { agent_id: agentId, conflicts, project_root:root });
      if (claimed.length) this.#emit('claim.acquired', { agent_id: agentId, paths: claimed, task_id: taskId, project_root:root });
      return { claimed, conflicts };
    });
  }

  releaseFiles(agentId, paths = null, project) {
    return this.#tx(() => {
      const agent=this.getAgent(agentId);
      if (!agent) throw new Error('Unknown agent');
      if (paths && (!Array.isArray(paths)||paths.length>100)) throw Error('文件清单最多 100 行。');
      const root=projectRoot(agent.workdir,project);
      const rows=this.claims.owned(agentId,paths,root,project!=null);
      return this.#release(agentId, rows);
    });
  }

  #release(agentId, rows) {
    const released = rows.map((r) => r.path);
    const del = this.db.prepare('DELETE FROM claims WHERE rowid = ? AND agent_id = ?');
    for (const r of rows) del.run(r.row_id, agentId);
    if (released.length) this.#emit('claim.released', { agent_id: agentId, paths: released });
    return { released };
  }

  listClaims() {
    return this.db.prepare('SELECT path,agent_id,task_id,claimed_at,project_root FROM claims ORDER BY path,project_root').all();
  }

  addDecision(agentId, text) {
    return this.#tx(() => {
      if (!this.getAgent(agentId)) throw new Error('Unknown agent');
      const ts = now();
      const info = this.db
        .prepare('INSERT INTO decisions (agent_id, text, ts) VALUES (?, ?, ?)')
        .run(agentId, text, ts);
      const decision = { id: Number(info.lastInsertRowid), agent_id: agentId, text, ts };
      this.#emit('decision.logged', decision);
      return decision;
    });
  }

  listDecisions() {
    return this.db.prepare('SELECT * FROM decisions ORDER BY id').all();
  }

  eventsSince(since = 0, limit = 500) {
    return this.db
      .prepare('SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?')
      .all(since, limit)
      .map((e) => ({ ...e, payload: JSON.parse(e.payload) }));
  }

  // Assignee never accepted within ttlMs -> expired (system transition).
  expireStaleTasks(ttlMs) {
    const cutoff = Date.now() - ttlMs;
    const stale = this.listTasks({ status: 'assigned' }).filter(
      (t) => Date.parse(t.created_at) < cutoff
    );
    return stale.map((t) => this.transitionTask(t.id, 'expired', 'system', { reason: 'accept timeout' }));
  }

  // A workspace key prevents a cursor from another database from hiding history.
  // A fixed high-water mark keeps a burst of messages from starving the reader.
  feed({after=0,key='',full=false,until}={}){
    if(!Number.isSafeInteger(after)||after<0||until!=null&&(!Number.isSafeInteger(until)||until<after))
      throw Error('无效的同步位置。');
    const identity=this.db.prepare('SELECT id FROM relay_workspace WHERE singleton=1').get().id;
    const version=identity+(full?'-all':'-recent');
    const high=this.db.prepare('SELECT coalesce(MAX(id),0) AS n FROM events').get().n;
    const reset=key!==version||after>high;
    if(reset)after=0;
    if(!reset&&after===high)return {key:version,cursor:high,unchanged:true};
    const stop=reset?high:Math.min(high,until??high);
    const recent=reset&&!full;
    const events=recent?[]:this.eventsSince(after,320).filter(e=>e.id<=stop);
    const cursor=recent?high:events.at(-1)?.id??stop;
    const ids=new Set();
    // Include changes to old records even when the assignment itself is old.
    const remember=e=>{
      const id=e.type==='memory.added'?e.payload.task_id:e.type.startsWith('task.')?e.payload.id:null;
      if(id)ids.add(id);
    };
    if(recent){
      const rows=this.db.prepare("SELECT type,payload FROM events WHERE type='memory.added' OR type GLOB 'task.*' ORDER BY id DESC LIMIT 320").all();
      for(const r of rows){remember({type:r.type,payload:JSON.parse(r.payload)});if(ids.size===40)break;}
      if(ids.size<40)for(const r of this.db.prepare('SELECT id FROM tasks ORDER BY updated_at DESC,rowid DESC LIMIT 40').all()){
        ids.add(r.id);if(ids.size===40)break;
      }
    }else for(const event of events)remember(event);
    const tasks=[...ids].map(id=>this.getTask(id)).filter(Boolean).map(t=>({...t,memory:this.journal.summary(t)}));
    const data={key:version,cursor,until:stop,more:cursor<stop,reset,teamVersion:2,tasks,events,
      total:this.db.prepare('SELECT count(*) AS n FROM tasks').get().n};
    if(recent)data.tasks.reverse();
    if(reset||events.some(e=>e.type.startsWith('agent.')||e.type.startsWith('task.')||e.type==='memory.added')){
      data.agents=this.listAgents();
      const me=data.agents.find(a=>a.name==='桌面用户'&&a.harness==='agentrelay-desktop');
      data.todo=me?this.db.prepare("SELECT count(*) AS n FROM tasks WHERE (to_agent=? AND status IN ('assigned','accepted','in_progress','rework')) OR (from_agent=? AND status='delivered')").get(me.id,me.id).n:0;
    }
    if(full&&(reset||events.some(e=>e.type.startsWith('claim.'))))data.claims=this.listClaims();
    if(full&&(reset||events.some(e=>e.type.startsWith('decision.'))))data.decisions=this.listDecisions();
    return data;
  }

  snapshot() {
    return {
      teamVersion:2,
      agents: this.listAgents(),
      tasks: this.listTasks({memory:true}),
      claims: this.listClaims(),
      decisions: this.listDecisions(),
    };
  }
}
