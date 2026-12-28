// The renderer never receives the workspace token or a general-purpose
// HTTP / filesystem bridge. All endpoints here are fixed loopback addresses.
const { fork, execFile } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs/promises');
const { join, isAbsolute, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');

function checkPort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('请输入 1024 到 65535 之间的端口号。');
  }
  return port;
}

function checkDir(dir) {
  if (typeof dir !== 'string' || !isAbsolute(dir) || (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(dir))) {
    throw new Error('请在本机磁盘上选择数据目录。');
  }
  return resolve(dir);
}

async function loadSettings(profile, defaults, env = process.env) {
  let stored = {};
  try {
    stored = JSON.parse(await fs.readFile(join(profile, 'workspace.json'), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('无法读取工作区设置，请重新选择数据目录和端口。');
  }
  return {
    dir: checkDir(env.RELAY_DATA_DIR ? resolve(env.RELAY_DATA_DIR) : stored.dir ?? defaults.dir),
    port: checkPort(env.RELAY_PORT ?? stored.port ?? defaults.port),
  };
}

async function saveSettings(profile, config) {
  const data = { dir: checkDir(config.dir), port: checkPort(config.port) };
  await fs.mkdir(profile, { recursive: true });
  const file = join(profile, 'workspace.json');
  await fs.writeFile(file + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(file + '.tmp', file);
}

function runtimeEnv(dir, port) {
  // In particular, don't let a shell's previous RELAY_URL or RELAY_TOKEN
  // redirect a packaged demo to a real project.
  const env = {};
  for (const key of Object.keys(process.env)) {
    if (/^(SystemRoot|windir|Path|PATHEXT|ComSpec|USERPROFILE|HOME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|TEMP|TMP|ProgramFiles|LANG|TZ)$/i.test(key)) env[key] = process.env[key];
  }
  return { ...env, ELECTRON_RUN_AS_NODE: '1', RELAY_DATA_DIR: dir, RELAY_PORT: String(port) };
}

function address(port) { return 'http://127.0.0.1:' + port; }

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const exit = once(child, 'exit').catch(() => {});
  if (child.connected) child.send({ kind: 'stop' }, () => {});
  else child.kill();
  await Promise.race([exit, delay(2200, null, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await Promise.race([exit, delay(1000, null, { ref: false })]);
  }
}

// Use the same Hub executable entry point as npm run hub. The IPC channel
// also lets an orphaned Hub close SQLite if the desktop process goes away.
async function spawnHub(runtime, dir, port) {
  const env = runtimeEnv(dir, port);
  if (port && Number(process.env.RELAY_TASK_TTL_MS) > 0) env.RELAY_TASK_TTL_MS = process.env.RELAY_TASK_TTL_MS;
  const child = fork(join(runtime.root, 'hub', 'server.js'), [], {
    execPath: runtime.exe, execArgv: [], cwd: runtime.root, env,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true
  });
  let diagnostic = '';
  child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-500); });
  try {
    const actualPort = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => fail('TIMEOUT'), 12000);
      function fail(code) {
        clearTimeout(timeout);
        reject(Object.assign(new Error(diagnostic.trim() || 'Hub startup failed'), { code }));
      }
      child.once('message', msg => {
        if (msg?.kind !== 'ready') return fail(msg?.code || 'STARTUP');
        clearTimeout(timeout);
        resolve(msg.port);
      });
      child.once('error', err => fail(err.code));
      child.once('exit', () => fail('EXIT'));
    });
    return { child, port: actualPort };
  } catch (err) {
    await stopChild(child);
    throw err;
  }
}

async function verifyHub(dir, port) {
  // Never send the existing credential to an unrelated service on a busy
  // port. First require the same token the local board would have received.
  const token = (await fs.readFile(join(dir, 'token.txt'), 'utf8')).trim();
  if (!token) throw new Error('本地令牌为空，请检查数据目录。');
  const r = await fetch(address(port) + '/', { redirect: 'error', signal: AbortSignal.timeout(2200) });
  if (!r.ok || !r.headers.get('content-type')?.includes('text/html')) throw new Error('无可用的本机看板。');
  const body = await r.text();
  const value = body.match(/<meta\s+name="relay-token"\s+content="([^"]+)"/)?.[1];
  if (!value || decodeURIComponent(value) !== token || !body.includes('AgentRelay')) {
    throw new Error('该服务与所选工作区不匹配。');
  }
  return token;
}

async function api(port, token, path, body) {
  const res = await fetch(address(port) + '/api/' + path, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error',
    headers: { 'x-relay-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5500),
  });
  if(res.status===404&&path.startsWith('feed?'))throw Error('legacy-feed');
  if (res.status === 401) throw new Error('工作区令牌已变更，请重新连接。');
  if (!res.ok && path.endsWith('/memory')) {
    if (res.status===404) throw new Error('当前服务版本较早，请升级服务后再补充记录。');
    if (res.status===400 && body?.kind==='change') {
      const reason=String((await res.json().catch(()=>({}))).error||'');
      if(reason.startsWith('项目已经结束'))throw Error('项目已结束，原成果会保留。请到自动分工页选择「按原要求新建一版」，或只添加备注。');
      if(reason.startsWith('变更已很多'))throw Error('变更过多，请整理最新要求后新建项目。');
    }
    if (res.status===400) throw new Error('这条记录未保存。请核对任务阶段、内容和进度，再重试。');
  }
  if (!res.ok) throw new Error('操作未完成，任务状态可能已更新。请刷新后重试。');
  return res.json();
}

async function readSnapshot(port, token, cursor = 0) {
  let after = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
  const events = [];
  for (;;) {
    const page = await api(port, token, 'events?since=' + after);
    if (!Array.isArray(page) || (page.length && page.at(-1).id <= after)) throw new Error('无法读取事件列表。');
    events.push(...page);
    if (page.length < 500) break;
    after = events.at(-1).id;
  }
  const state = await api(port, token, 'state');
  if (!['agents','tasks','claims','decisions'].every(k => Array.isArray(state[k]))) throw new Error('工作区响应无效。');
  return { ...state, events };
}

async function demo(runtime, signal) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'agentrelay-demo-'));
  let server;
  try {
    signal?.throwIfAborted();
    server = await spawnHub(runtime, dir, 0);
    const token = await verifyHub(dir, server.port);
    signal?.throwIfAborted();
    await new Promise((resolve, reject) => {
      execFile(runtime.exe, [join(runtime.root, 'scripts', 'simulate.js')], {
        cwd: runtime.root, env: { ...runtimeEnv(dir, server.port), AGENT_WORKDIR: 'demo-project' },
        timeout: 30000, windowsHide: true, signal
      }, (err, stdout) => {
        if (err || !stdout.includes('E2E OK:')) reject(new Error('模拟客户端未完成，请重新运行演示。'));
        else resolve();
      });
    });
    const data = await readSnapshot(server.port, token);
    if (data.tasks.length !== 1 || data.tasks[0].status !== 'verified' || data.claims.length ||
        !data.events.some(e => e.type === 'claim.conflict')) throw new Error('演示验收未通过，请重试。');
    return data;
  } finally {
    await stopChild(server?.child);
    // Only this newly-created, private temp directory is disposable.
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

const SELF = '桌面用户';
const HARNESS = 'agentrelay-desktop';
const isSelf = a => a.name === SELF && a.harness === HARNESS;
function required(value, max = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('请检查必填内容和长度。');
  return value.trim();
}
function paths(value) {
  if (!Array.isArray(value) || value.length > 100) throw new Error('文件清单最多 100 行。');
  return [...new Set(value.map(p => required(p, 1024).replaceAll('\\', '/')))];
}
const formats = {opencode:'opencode', generic:'mcp', codex:'codex', qwenwork:'qwenwork', dsh:'dsh'};
function clientSpec(runtime, config, name, format) {
  if (typeof format !== 'string' || !Object.hasOwn(formats,format)) throw new Error('请选择支持的客户端。');
  name = required(name, 60);
  if (name === SELF || /[\x00-\x1f\x7f]/.test(name)) throw new Error('请给工具另取一个名字。');
  const env = {
    ELECTRON_RUN_AS_NODE: '1', RELAY_DATA_DIR: checkDir(config.dir), RELAY_URL: address(checkPort(config.port)),
    AGENT_NAME: name, AGENT_HARNESS: formats[format],
    // A global client may start in unrelated projects. Keep their paths out of the shared board.
    AGENT_WORKDIR: 'AgentRelay', RELAY_LAZY: '1'
  };
  return {command:runtime.exe, args:[join(runtime.root, 'mcp', 'server.js')], env};
}
function mcpConfig(runtime, config, name, format) {
  const spec = clientSpec(runtime,config,name,format);
  const {command,args,env} = spec;
  const quote = s => JSON.stringify(s).replaceAll('\x7f','\\u007f');
  if (format === 'codex') {
    return ['[mcp_servers.agentrelay]', 'command = '+quote(command), 'args = '+quote(args),
      '', '[mcp_servers.agentrelay.env]',
      ...Object.entries(env).map(([key,value])=>key+' = '+quote(value))].join('\n');
  }
  if (format === 'dsh') {
    return ['agentrelay:', '  transport: stdio', '  command: '+quote(command), '  args: '+quote(args), '  env:',
      ...Object.entries(env).map(([key,value])=>'    '+key+': '+quote(value))].join('\n');
  }
  if (format === 'opencode') {
    return JSON.stringify({mcp:{agentrelay:{type:'local',command:[command,...args],environment:env,enabled:true}}},null,2);
  }
  const server = format === 'qwenwork' ? {type:'stdio',...spec} : spec;
  return JSON.stringify({mcpServers:{agentrelay:server}},null,2);
}

class Workspace extends EventEmitter {
  constructor(runtime) {
    super();
    this.runtime = runtime;
    this.phase = 'offline';
    this.problem = '';
    this.serial = 0;
  }
  info() {
    return {
      ...this.config, phase: this.phase, problem: this.problem, managed: !!this.child,
      url: this.config ? address(this.config.port) : '', self: SELF
    };
  }
  status(phase, problem = '') {
    this.phase = phase;
    this.problem = problem;
    this.emit('status', this.info());
    return this.info();
  }
  async close() {
    this.serial++;
    this.token = null;
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.on('error', () => {});
      this.socket.terminate();
      this.socket = null;
    }
    const child = this.child;
    this.child = null;
    this.status('offline');
    await stopChild(child);
  }
  async open(config,{temporary=false}={}) {
    await this.close();
    const serial = this.serial;
    const dir = checkDir(config.dir);
    let port = temporary ? 0 : checkPort(config.port);
    this.config = { dir, port };
    this.status('starting');
    try {
      const owned = await spawnHub(this.runtime, dir, port);
      if (serial !== this.serial) { await stopChild(owned.child); return this.info(); }
      this.child = owned.child;
      if (temporary) this.config.port = port = owned.port;
      this.child.once('exit', () => {
        if (serial !== this.serial) return;
        this.child = null;
        this.token = null;
        this.status('offline', '本机服务已退出，点击重新连接。');
      });
    } catch (err) {
      if (serial !== this.serial) return this.info();
      if (temporary || err.code !== 'EADDRINUSE') {
        const msg = err.code === 'TIMEOUT' ? '启动超时。' : '无法启动本机服务。';
        return this.status('offline', msg + '请检查数据目录的权限或更换端口。');
      }
      // A Hub started from the terminal can be reused, but never stopped.
    }
    try {
      const token = await verifyHub(dir, port);
      if (serial !== this.serial) return this.info();
      this.token = token;
      const WebSocket = require(join(this.runtime.root, 'node_modules', 'ws'));
      const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws?token=' + encodeURIComponent(token), {
        handshakeTimeout: 4000, followRedirects: false
      });
      this.socket = socket;
      socket.on('error', () => {});
      socket.on('message', () => {
        if (serial === this.serial && this.phase === 'ready') this.emit('changed');
      });
      socket.once('close', () => {
        if (serial !== this.serial) return;
        this.token = null;
        this.status('offline', '连接已断开，点击重新连接。');
      });
      await once(socket, 'open');
      if (serial !== this.serial) return this.info();
      return this.status('ready');
    } catch {
      if (serial !== this.serial) return this.info();
      const own = !!this.child;
      await this.close();
      return this.status('offline', own
        ? '无法验证本机看板，检查数据目录后重试。'
        : '端口 ' + port + ' 已被占用。请选用已有 Hub 的数据目录，或在设置中更换端口。');
    }
  }
  async feed({key='',after=0,full=false}={}){
    const read=this.connection();
    const query=(cursor,version,until)=>read('feed?after='+cursor+'&key='+encodeURIComponent(version)+
      (full?'&full=1':'')+(until==null?'':'&until='+until));
    let page;
    try{page=await query(after,key);}
    catch(err){
      if(err.message!=='legacy-feed')throw err;
      // Existing external Hubs do not understand the new endpoint.
      return {...await this.snapshot(0),reset:true,cursor:0,key:'legacy',legacy:true};
    }
    if(page.unchanged)return page;
    const events=[],tasks=new Map(),result={reset:page.reset,key:page.key,teamVersion:page.teamVersion};
    const stop=page.until;
    for(;;){
      if(page.key!==result.key||!Number.isSafeInteger(page.cursor)||page.cursor>stop||page.more&&!page.events?.length)
        throw Error('同步位置无效，请重新连接。');
      for(const field of ['total','todo','claims','decisions','agents'])if(page[field]!==undefined)result[field]=page[field];
      for(const t of page.tasks)tasks.set(t.id,t);
      events.push(...page.events);
      if(!page.more)break;
      const prev=page.cursor;
      page=await query(prev,page.key,stop);
      if(page.reset||!(page.cursor>prev))throw Error('工作区已变化，请重新连接。');
    }
    return {...result,cursor:page.cursor,events,tasks:[...tasks.values()]};
  }
  async snapshot(cursor) {
    if (!this.token) throw new Error('请先连接本机服务。');
    return readSnapshot(this.config.port, this.token, cursor);
  }
  // Main process only. The closure expires when the workspace changes.
  connection() {
    const {serial,token,config}=this;
    if (!token || this.phase!=='ready') throw new Error('请先连接本机服务。');
    return (path,body)=>{
      if(this.serial!==serial || this.token!==token || this.phase!=='ready') throw new Error('连接已变化。');
      return api(config.port,token,path,body);
    };
  }
  async act(action, input = {}) {
    if (!this.token) throw new Error('请先连接本机服务。');
    const request = api.bind(null, this.config.port, this.token);
    let note;
    if (action==='memory') {
      if (typeof input.id!=='string' || !/^task-[\w-]{1,64}$/.test(input.id)) throw new Error('请核对任务编号。');
      if (!['progress','blocker','note','memo','change','result'].includes(input.kind)) throw new Error('请选择记录类别。');
      note={kind:input.kind,text:required(input.text)};
      if (input.next_step?.trim()) note.next_step=required(input.next_step,400);
      if (input.percent!=null && input.percent!=='') {
        if (input.kind!=='progress' || !/^\d{1,3}$/.test(String(input.percent)) || Number(input.percent)>100) {
          throw new Error('进度请填 0 到 100 的整数，不确定可以留空。');
        }
        note.percent=Number(input.percent);
      }
      if (input.request_id!=null) note.request_id=required(input.request_id,100);
    }
    const agents = await request('agents');
    let self = agents.find(isSelf);
    if (!self && (action === 'join' || action === 'assign' || action === 'memory')) {
      if (agents.some(a => a.name === SELF)) throw new Error('“桌面用户”名称已被其他工具使用。');
      self = await request('agents/register', { name: SELF, harness: HARNESS });
    }
    if (!self) throw new Error('请先以桌面用户身份加入。');
    if (action === 'join') return self;
    if (action === 'memory') {
      return request('tasks/'+input.id+'/memory',{...note,agent:self.id});
    }
    if (action === 'assign') {
      if (!agents.some(a => a.id === input.to && a.id !== self.id)) throw new Error('请选择其他接单工具。');
      return request('tasks', {
        from: self.id, to: input.to, title: required(input.title, 120),
        description: input.description ? required(input.description, 3000) : '',
        deliverable: input.deliverable ? required(input.deliverable) : '', files: paths(input.files ?? [])
      });
    }
    if (action === 'decide') return request('decisions', { agent: self.id, text: required(input.text) });
    if (action === 'claim') {
      const files = paths(input.files);
      if (!files.length) throw new Error('请填写文件路径。');
      if (input.task && !(await request('tasks')).some(t =>
        t.id === input.task && t.to_agent === self.id && t.status === 'in_progress'
      )) throw new Error('只能关联桌面用户正在处理的任务。');
      return request('claims', { agent:self.id, paths:files, task_id:input.task || null,
        project_root:input.project_root?.trim() ? required(input.project_root,1024) : undefined });
    }
    if (action === 'release') {
      const result = await request('claims/release', { agent:self.id, paths:[required(input.id,1024)],
        project_root:input.project_root?.trim() ? required(input.project_root,1024) : undefined });
      if (!result.released.length) throw new Error('该文件已释放，或由其他成员占用。');
      return result;
    }
    const task = (await request('tasks')).find(t => t.id === input.id);
    if (!task) throw new Error('未找到任务。');
    const dispatcher = { verify: 'verified', rework: 'rework' };
    const worker = { accept: 'accepted', start: 'in_progress', reject: 'rejected', deliver: 'delivered' };
    const role = task.from_agent === self.id ? dispatcher : task.to_agent === self.id ? worker : null;
    if (!role || !Object.hasOwn(role, action)) throw new Error('只能操作由桌面用户派发或接手的任务。');
    const body = { agent: self.id, to: role[action] };
    if (action === 'reject' || action === 'rework') body.reason = required(input.reason);
    if (action === 'deliver') body.result = {
      summary: required(input.summary), verification: required(input.verification), changed_files: paths(input.files ?? [])
    };
    return request('tasks/' + task.id + '/transition', body);
  }
}
module.exports = { Workspace, loadSettings, saveSettings, checkDir, checkPort, mcpConfig, demo, isSelf, HARNESS };
