// Event-sourced store on Node's built-in SQLite. Zero native dependencies.
// All mutations append to `events` (append-only, replayable) and update
// projection tables inside the same transaction.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { assertTransition, assertActor } from './state.js';
import { Journal } from './journal.js';

const now = () => new Date().toISOString();
const shortId = (p) => `${p}-${randomUUID().slice(0, 8)}`;

export class Store {
  constructor(dataDir, onEvent = () => {}) {
    mkdirSync(dataDir, { recursive: true });
    this.onEvent = onEvent;
    this.db = new DatabaseSync(path.join(dataDir, 'relay.db'));
    this.db.exec('PRAGMA journal_mode = WAL;');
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
        path TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        task_id TEXT,
        claimed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS team_tasks (
        project_id TEXT NOT NULL,
        slot INTEGER NOT NULL,
        generation INTEGER NOT NULL,
        task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id),
        PRIMARY KEY(project_id,slot,generation)
      );
      CREATE TABLE IF NOT EXISTS decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL,
        text TEXT NOT NULL,
        ts TEXT NOT NULL
      );
    `);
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
    this.db.exec('BEGIN');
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

  createTask({ from, to, title, description = '', files = [], deliverable = '', team }) {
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
        if(generation>0){
          const old=this.db.prepare('SELECT t.* FROM tasks t JOIN team_tasks m ON t.id=m.task_id WHERE m.project_id=? AND m.slot=? AND m.generation=?').get(id,slot,generation-1);
          if(old?.status!=='expired'||old.from_agent!==from||old.to_agent!==to||old.title!==title||
             old.description!==description||old.deliverable!==deliverable)throw Error('只能补发同一项已过期的分工。');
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
      if(team)this.db.prepare('INSERT INTO team_tasks(project_id,slot,generation,task_id) VALUES (?,?,?,?)')
        .run(team.id,team.slot,team.generation,task.id);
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
    let rows = this.db.prepare('SELECT id FROM tasks ORDER BY created_at').all();
    let tasks = rows.map((r) => this.getTask(r.id));
    if (filter.agent) {
      tasks = tasks.filter((t) => t.from_agent === filter.agent || t.to_agent === filter.agent);
    }
    if (filter.status) tasks = tasks.filter((t) => t.status === filter.status);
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
      // Do not commit an automatic delivery based on a stale snapshot.
      // Check the event watermark inside the same transaction as the write.
      if (extra.expected_last !== undefined &&
          this.journal.read(task,{limit:1}).entries.at(-1)?.id !== extra.expected_last) {
        throw new Error('刚收到新的共享记录，请重新读取再继续。');
      }
      if(task.team&&['delivered','verified'].includes(to)&&!task.team.slot){
        const children=this.db.prepare(`SELECT m.slot,t.status FROM tasks t JOIN team_tasks m ON t.id=m.task_id
          WHERE m.project_id=? AND m.slot>0 AND m.generation=(
            SELECT MAX(m2.generation) FROM team_tasks m2 WHERE m2.project_id=m.project_id AND m2.slot=m.slot)
          ORDER BY m.slot`).all(task.team.id);
        if(children.length<2||children.some((x,i)=>x.slot!==i+1||x.status!=='verified'))throw Error('仍有分工尚未验收。');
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
          'SELECT path FROM claims WHERE agent_id = ? AND (task_id = ? OR (? = 1 AND task_id IS NULL))'
        ).all(agentId, id, extra.expected_last===undefined?1:0);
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

  claimFiles(agentId, paths, taskId = null) {
    return this.#tx(() => {
      if (!this.getAgent(agentId)) throw new Error('Unknown agent');
      if (taskId && !this.getTask(taskId)) throw new Error('Unknown task');
      const claimed = [];
      const conflicts = [];
      for (const p of paths) {
        const holder = this.db.prepare('SELECT * FROM claims WHERE path = ?').get(p);
        if (holder && holder.agent_id !== agentId) {
          conflicts.push({ path: p, held_by: holder.agent_id, task_id: holder.task_id, since: holder.claimed_at });
          continue;
        }
        this.db
          .prepare(`INSERT INTO claims (path, agent_id, task_id, claimed_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT(path) DO UPDATE SET task_id=excluded.task_id, claimed_at=excluded.claimed_at`)
          .run(p, agentId, taskId, now());
        claimed.push(p);
      }
      if (conflicts.length) this.#emit('claim.conflict', { agent_id: agentId, conflicts });
      if (claimed.length) this.#emit('claim.acquired', { agent_id: agentId, paths: claimed, task_id: taskId });
      return { claimed, conflicts };
    });
  }

  releaseFiles(agentId, paths = null) {
    return this.#tx(() => {
      const rows = paths
        ? paths.map((p) => this.db.prepare('SELECT * FROM claims WHERE path = ? AND agent_id = ?').get(p, agentId)).filter(Boolean)
        : this.db.prepare('SELECT * FROM claims WHERE agent_id = ?').all(agentId);
      return this.#release(agentId, rows);
    });
  }

  #release(agentId, rows) {
    const released = [...new Set(rows.map((r) => r.path))];
    const del = this.db.prepare('DELETE FROM claims WHERE path = ? AND agent_id = ?');
    for (const p of released) del.run(p, agentId);
    if (released.length) this.#emit('claim.released', { agent_id: agentId, paths: released });
    return { released };
  }

  listClaims() {
    return this.db.prepare('SELECT * FROM claims ORDER BY path').all();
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

  snapshot() {
    return {
      teamVersion:1,
      agents: this.listAgents(),
      tasks: this.listTasks({memory:true}),
      claims: this.listClaims(),
      decisions: this.listDecisions(),
    };
  }
}
