const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const fs = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { Workspace, demo, loadSettings, saveSettings, mcpConfig, checkPort, isSelf } = require('../desktop/service.cjs');
const { planCodex, saveCodex } = require('../desktop/clients.cjs');
const { TrayPanel, launchIntent } = require('../desktop/tray.cjs');
require('../desktop/ui/story.js');
const { parse } = require('node:module').createRequire(resolve(__dirname,'../desktop/package.json'))('smol-toml');

const runtime = {
  exe: process.env.TEST_RELAY_RUNTIME || process.execPath,
  root: process.env.TEST_RELAY_ROOT || resolve(__dirname, '..')
};

function testPanel() {
  const created=[],shown=[];
  const panel=new TrayPanel(()=>{
    const view=new (require('node:events').EventEmitter)();
    view.hide=()=>{view.hidden=true;};
    view.isDestroyed=()=>!!view.destroyed;
    view.destroy=()=>{view.destroyed=true;view.emit('closed');};
    created.push(view);
    return view;
  },view=>shown.push(view));
  return {created,shown,panel};
}
test('background entry points never request a visible dashboard',()=>{
  assert.equal(launchIntent(['C:\\a b\\resources\\relay\\mcp\\server.js']),'worker');
  assert.equal(launchIntent(['D:/test/hub/server.js','--show-agentrelay']),'worker');
  assert.equal(launchIntent(['scripts/simulate.js']),'worker');
  assert.equal(launchIntent(['--version']),'probe');
  assert.equal(launchIntent(['--tray']),'tray');
  assert.equal(launchIntent([]),'normal');
  const {panel,created,shown}=testPanel();
  panel.start(true);
  for (let i=0;i<50;i++) {
    for (const intent of ['normal','tray','worker','probe',undefined]) panel.secondInstance({intent});
  }
  assert.equal(created.length,0);
  panel.secondInstance({intent:launchIntent(['--show-agentrelay'])});
  assert.equal(created.length,1);
  created[0].emit('ready-to-show');
  assert.equal(shown.length,1);
});
test('tray mode removes the native panel; repeated launches remain silent until an explicit restore',async()=>{
  const {panel,created,shown}=testPanel();
  panel.start(false);
  created[0].emit('ready-to-show');
  panel.park();
  assert.equal(created[0].hidden,true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(created[0].destroyed,true);
  assert.equal(panel.view,null);
  for (const intent of ['normal','tray','worker','probe',undefined]) panel.secondInstance({intent});
  assert.equal(shown.length,1);
  assert.equal(created.length,1);
  panel.open();
  created[1].emit('ready-to-show');
  assert.deepEqual(shown,[created[0],created[1]]);
});
test('late renderer readiness, early restore and repeated requests cannot revive a closed panel',async()=>{
  const pending=testPanel();
  pending.panel.start(false);
  pending.panel.park();
  pending.created[0].emit('ready-to-show');
  pending.panel.open();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.shown.length,1);
  assert.equal(pending.created[0].isDestroyed(),false);
  const {panel,created,shown}=testPanel();
  panel.start(false);
  panel.park();
  created[0].emit('ready-to-show');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(shown.length,0);
  panel.open();
  created[1].emit('ready-to-show');
  panel.park();
  panel.open();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(created.length,2);
  assert.equal(created[1].isDestroyed(),false);
  panel.closing=true;
  const count=shown.length;
  panel.secondInstance({intent:'show'});
  assert.equal(shown.length,count);
});

async function setup(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'AgentRelay 复测 '));
  const hub = new Workspace(runtime);
  t.after(async () => {
    await hub.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 140 });
  });
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  probe.close();
  await once(probe, 'close');
  const config = { dir, port };
  return { hub, config, dir, port };
}
async function worker(config, path, input) {
  const token = (await fs.readFile(join(config.dir, 'token.txt'), 'utf8')).trim();
  const r = await fetch('http://127.0.0.1:' + config.port + '/api/' + path, {
    method:'POST', headers:{'x-relay-token':token}, body:JSON.stringify(input)
  });
  assert.equal(r.status, 200);
  return r.json();
}

test('workspace settings persist locally, MCP snippets contain no secrets', async t => {
  const { dir, config } = await setup(t);
  assert.throws(() => checkPort(70000));
  assert.throws(() => checkPort(0));
  await saveSettings(dir, config);
  assert.deepEqual(await loadSettings(dir, {}, {}), config);
  const json = JSON.parse(mcpConfig(runtime,config,'研发工具','opencode'));
  assert.equal(json.mcp.agentrelay.environment.RELAY_DATA_DIR, dir);
  assert.equal(json.mcp.agentrelay.command[0], runtime.exe);
  const generic = JSON.parse(mcpConfig(runtime,config,'Builder','generic')).mcpServers.agentrelay;
  assert.equal(generic.env.AGENT_NAME, 'Builder');
  assert.ok(!('RELAY_TOKEN' in generic.env));
});

test('client presets share a workspace, have distinct names and cannot inject extra TOML', async t => {
  const {config}=await setup(t);
  const name='评审 "甲" \\ [mcp_servers.other]';
  const from=kind=>mcpConfig(runtime,config,name,kind);
  const codex=parse(from('codex')).mcp_servers;
  const qwen=JSON.parse(from('qwenwork')).mcpServers.agentrelay;
  const open=JSON.parse(from('opencode')).mcp.agentrelay;
  assert.deepEqual(Object.keys(codex),['agentrelay']);
  assert.equal(codex.agentrelay.env.AGENT_NAME,name);
  assert.equal(codex.agentrelay.env.AGENT_HARNESS,'codex');
  assert.equal(qwen.type,'stdio');
  assert.equal(qwen.env.AGENT_HARNESS,'qwenwork');
  assert.equal(qwen.env.RELAY_DATA_DIR,config.dir);
  assert.equal(qwen.env.RELAY_URL,codex.agentrelay.env.RELAY_URL);
  assert.deepEqual([qwen.command,...qwen.args],open.command);
  assert.equal(qwen.env.RELAY_LAZY,'1');
  assert.equal(qwen.env.AGENT_WORKDIR,'AgentRelay');
  assert.match(from('dsh'),/transport: stdio/);
  assert.match(from('dsh'),/AGENT_HARNESS: "dsh"/);
  for (const kind of ['qwenwork','codex','opencode','dsh','generic']) {
    assert.doesNotMatch(from(kind),/RELAY_TOKEN|token\.txt/);
  }
  assert.throws(()=>from('__proto__'));
  assert.throws(()=>mcpConfig(runtime,config,'new\n[section]','codex'));
  assert.throws(()=>mcpConfig(runtime,config,'桌面用户','qwenwork'));
});

test('Codex setup preserves unrelated bytes and backs up, never replaces an existing service', async t => {
  const {config,dir}=await setup(t);
  const file=join(dir,'config.toml');
  const before='# 已有设置\r\n[mcp_servers.other]\r\ncommand = "sample"\r\n';
  await fs.writeFile(file,before);
  const plan=(name='Codex')=>planCodex(dir,runtime,config,name);
  const first=await plan();
  assert.equal(first.status,'add');
  const {backup}=await saveCodex(first);
  assert.equal(await fs.readFile(backup,'utf8'),before);
  const added=await fs.readFile(file,'utf8');
  assert.ok(added.startsWith(before));
  assert.equal(parse(added).mcp_servers.other.command,'sample');
  assert.equal((await plan()).status,'configured');
  assert.equal((await plan('另一个成员')).status,'conflict');
  await assert.rejects(saveCodex(first),/变化/);
  await assert.rejects(saveCodex(await plan('另一个成员')),/未覆盖/);
  assert.equal(await fs.readFile(file,'utf8'),added);
});

test('Codex setup rejects malformed or concurrently edited settings and can start with no config', async t=>{
  const {dir,config}=await setup(t);
  const file=join(dir,'config.toml');
  const plan=()=>planCodex(dir,runtime,config,'Codex');
  const first=await plan();
  await fs.writeFile(file,'[broken');
  await assert.rejects(saveCodex(first),/变化/);
  await assert.rejects(plan(),/安全合并/);
  assert.equal(await fs.readFile(file,'utf8'),'[broken');
  const added=await saveCodex(await planCodex(join(dir,'new'),runtime,config,'Codex'));
  assert.equal(added.backup,null);
  assert.equal(parse(await fs.readFile(join(dir,'new','config.toml'),'utf8')).mcp_servers.agentrelay.env.AGENT_NAME,'Codex');
});

test('QwenWork and Codex STDIO clients can start before Hub, then exchange, deliver and verify a task', {timeout:35000}, async t=>{
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const {hub,config}=await setup(t);
  const open=async spec=>{
    const client=new Client({name:spec.env.AGENT_HARNESS,version:'1'});
    t.after(()=>client.close());
    await client.connect(new StdioClientTransport({...spec,stderr:'pipe'}));
    const catalog=(await client.listTools()).tools.map(t=>t.name);
    const shift=['qwenwork','dsh'].includes(spec.env.AGENT_HARNESS);
    assert.equal(catalog.length,shift?13:12);
    assert.equal(catalog.includes('relay_shift'),shift);
    for (const key of ['find_tasks','read_task_memory','append_task_memory']) assert.ok(catalog.includes(key));
    return async (name,args={})=>{
      const result=await client.callTool({name,arguments:args});
      if (result.isError) throw new Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
  };
  const qwen=await open(JSON.parse(mcpConfig(runtime,config,'千问办公','qwenwork')).mcpServers.agentrelay);
  const codex=await open(parse(mcpConfig(runtime,config,'Codex','codex')).mcp_servers.agentrelay);
  await assert.rejects(qwen('poll_inbox'),/AgentRelay/);
  assert.equal((await hub.open(config)).phase,'ready');
  assert.equal((await hub.snapshot()).agents.length,0);
  await qwen('list_agents');
  await codex('poll_inbox');
  const dispatch=await codex('assign_task',{to:'千问办公',title:'检查数字',description:'3 + 4'});
  const task_id=dispatch.id;
  const seed=await codex('append_task_memory',{task_id,kind:'note',text:'用加法',request_id:'a1'});
  assert.equal(seed.author,'Codex');
  assert.equal((await qwen('read_task_memory',{task_id})).entries.at(-1).text,'用加法');
  assert.equal((await qwen('poll_inbox'))[0].id,task_id);
  await qwen('update_task',{task_id,action:'accept'});
  await qwen('update_task',{task_id,action:'start'});
  await qwen('append_task_memory',{task_id,kind:'progress',percent:50,text:'已检查输入',next_step:'计算总和'});
  assert.equal((await codex('read_task_memory',{task_id})).memory.report.percent,50);
  assert.deepEqual(await qwen('poll_inbox'),[]);
  assert.equal((await qwen('find_tasks',{query:'检查数',mine:true})).items[0].task_id,task_id);
  await assert.rejects(qwen('append_task_memory',{task_id,kind:'progress',percent:101,text:'无效'}));
  await assert.rejects(codex('read_task_memory',{task_id:'../agents'}));
  await Promise.all([
    codex('append_task_memory',{task_id,kind:'note',text:'请注明算式'}),
    qwen('append_task_memory',{task_id,kind:'result',text:'3 + 4 = 7'})
  ]);
  assert.equal((await qwen('read_task_memory',{task_id})).task.status,'in_progress');
  await qwen('deliver_result',{task_id,summary:'7',verification:'3 + 4 = 7'});
  assert.equal((await codex('poll_inbox'))[0].result.summary,'7');
  assert.equal((await codex('update_task',{task_id,action:'verify'})).status,'verified');
  assert.equal((await hub.snapshot()).agents.length,2);
  assert.deepEqual(await codex('poll_inbox'),[]);
  const third=await open(JSON.parse(mcpConfig(runtime,config,'复核','generic')).mcpServers.agentrelay);
  const found=await third('find_tasks',{query:task_id});
  assert.equal(found.items[0].records,4);
  const before=await third('read_task_memory',{task_id});
  assert.equal(before.task.status,'verified');
  assert.equal(before.task.result.summary,'7');
  assert.equal(before.entries.find(e=>e.kind==='progress').author,'千问办公');
  await third('append_task_memory',{task_id,kind:'result',text:'另行复算一致'});
  const delta=await codex('read_task_memory',{task_id,after:before.entries.at(-1).id});
  assert.deepEqual(delta.entries.map(e=>e.author),['复核']);
  assert.deepEqual(delta.task,before.task);
  assert.deepEqual(await third('find_tasks',{mine:true}),{items:[],next_offset:null});
});

test('reuses only the matching Hub, detaches on close and preserves events after restart', {timeout:30000}, async t => {
  const { hub, config } = await setup(t);
  const visitor = new Workspace(runtime);
  t.after(() => visitor.close());
  const info = await hub.open(config);
  assert.equal(info.phase, 'ready', info.problem);
  assert.equal(info.managed, true);
  await hub.act('join');
  const borrowed = await visitor.open(config);
  assert.equal(borrowed.phase, 'ready', borrowed.problem);
  assert.equal(borrowed.managed, false);
  assert.ok((await visitor.snapshot()).agents.find(isSelf));
  await visitor.close();
  await hub.act('decide', {text:'保留命名导出'});
  assert.equal((await hub.snapshot()).decisions.length,1);
  await hub.close();
  assert.equal((await hub.open(config)).phase, 'ready');
  assert.equal((await hub.snapshot()).events.length,2);
});

test('a one-task connector hides unrelated inbox items and rejects cross-task reads, writes and actions',async t=>{
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const {hub,config}=await setup(t);
  await hub.open(config);
  const b=await worker(config,'agents/register',{name:'Reader',harness:'mcp'});
  const scoped=await hub.act('assign',{to:b.id,title:'Visible'});
  const hidden=await hub.act('assign',{to:b.id,title:'Private'});
  const spec=JSON.parse(mcpConfig(runtime,config,'Reader','generic')).mcpServers.agentrelay;
  spec.env.RELAY_TASK_ID=scoped.id;
  const client=new Client({name:'restricted',version:'1'});
  t.after(()=>client.close());
  await client.connect(new StdioClientTransport({...spec,stderr:'pipe'}));
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),
    ['append_task_memory','deliver_result','poll_inbox','read_task_memory','update_task']);
  const call=(name,args={})=>client.callTool({name,arguments:args});
  const read=res=>JSON.parse(res.content[0].text);
  assert.deepEqual(read(await call('poll_inbox')).map(t=>t.id),[scoped.id]);
  assert.equal(read(await call('read_task_memory',{task_id:scoped.id})).task.title,'Visible');
  for (const [tool,fields] of [['read_task_memory',{}],['append_task_memory',{kind:'note',text:'test'}],
    ['update_task',{action:'accept'}],['deliver_result',{summary:'fake'}]]) {
    assert.ok((await call(tool,{task_id:hidden.id,...fields})).isError);
  }
  const state=await hub.snapshot();
  assert.equal(state.tasks.find(t=>t.id===hidden.id).memory.count,0);
  assert.equal(state.tasks.find(t=>t.id===hidden.id).status,'assigned');
});

test('busy foreign port is refused before sending a token or opening SQLite', {timeout:15000}, async t => {
  const { hub, config, dir, port } = await setup(t);
  await fs.writeFile(join(dir,'token.txt'), 'test-only-local-credential');
  const seen = [];
  const foreign = createServer((req,res) => {
    seen.push([req.url, req.headers['x-relay-token']]);
    res.writeHead(200,{'content-type':'text/html'});
    res.end('<html>Something else</html>');
  });
  foreign.listen(port,'127.0.0.1');
  await once(foreign,'listening');
  t.after(()=>foreign.close());
  const info = await hub.open(config);
  assert.equal(info.phase, 'offline');
  assert.match(info.problem, /占用/);
  assert.deepEqual(seen,[['/',undefined]]);
  await assert.rejects(fs.access(join(dir,'relay.db')));
});

test('desktop dispatch, rework and verify only as the actual dispatcher', {timeout:20000}, async t => {
  const { hub, config } = await setup(t);
  await hub.open(config);
  const b = await worker(config,'agents/register',{ name:'Builder' });
  const change = once(hub,'changed');
  const task = await hub.act('assign',{to:b.id,title:'纯函数重构',files:['src\\math.js']});
  await change;
  assert.deepEqual(task.files, ['src/math.js']);
  await assert.rejects(hub.act('accept',{id:task.id}), /只能/);
  for (const to of ['accepted','in_progress','delivered']) {
    await worker(config,'tasks/'+task.id+'/transition',{agent:b.id,to});
  }
  await hub.act('rework',{id:task.id, reason:'补充边界用例'});
  for (const to of ['in_progress','delivered']) await worker(config,'tasks/'+task.id+'/transition',{agent:b.id,to});
  assert.equal((await hub.act('verify',{id:task.id})).status,'verified');
  const all = await hub.snapshot();
  assert.equal((await hub.snapshot(all.events.at(-1).id)).events.length,0);
});

test('desktop accepts an incoming task, delivers evidence and cannot self-verify', {timeout:20000}, async t => {
  const { hub, config } = await setup(t);
  await hub.open(config);
  const self = await hub.act('join');
  const p = await worker(config,'agents/register',{ name:'Planner' });
  const { id } = await worker(config,'tasks',{from:p.id,to:self.id,title:'复核变更'});
  await hub.act('accept',{id});
  await hub.act('start',{id});
  const output = await hub.act('deliver',{id,summary:'核对完成',verification:'两项通过',files:['m.js']});
  assert.deepEqual(output.result.changed_files,['m.js']);
  await assert.rejects(hub.act('verify',{id}), /只能/);
});

test('real MCP demo uses a disposable Hub and leaves live workspace unchanged', {timeout:45000}, async t => {
  const { hub, config } = await setup(t);
  await hub.open(config);
  const before = await hub.snapshot();
  const d = await demo(runtime);
  assert.equal(d.events.length,16);
  assert.equal(d.events[8].type,'claim.conflict');
  assert.equal(d.tasks[0].status,'verified');
  assert.equal(d.claims.length,0);
  assert.deepEqual(await hub.snapshot(), before);
});

test('plain-language task steps never infer a percentage and do not mistake an old result for a new one',()=>{
  const who=id=>({a:'派单人',b:'接单人'})[id];
  const subject={id:'task-test',from_agent:'a',to_agent:'b',updated_at:'2026-01-01',result:{summary:'初版计算'}};
  const view=(status,memory={})=>TaskStory.summary({...subject,status,memory},who);
  assert.equal(view('assigned').stage,1);
  assert.match(view('accepted').now,/接单人/);
  assert.equal(view('in_progress').pct,null);
  assert.doesNotMatch(view('in_progress').what,/初版/);
  assert.match(view('delivered').now,/派单人/);
  assert.equal(view('verified').stage,5);
  assert.equal(view('verified').what,'初版计算');
  assert.equal(view('rework').labels[2],'待修改');
  for(const s of ['expired','rejected']) assert.equal(view(s).stopped,true);
  const report={kind:'blocker',author:'复核人',text:'缺少数据',next_step:'请补数据'};
  const stuck=view('in_progress',{report,latest:{kind:'note',text:'收到',ts:'2026-01-02'}});
  assert.equal(stuck.blocked,true);
  assert.equal(stuck.what,'缺少数据');
  assert.equal(stuck.next,'请补数据');
  assert.equal(view('in_progress',{report:{kind:'progress',percent:0}}).pct,0);
});

test('desktop can annotate a task between other members and keep the original roles and result', async t=>{
  const {hub,config}=await setup(t);
  await hub.open(config);
  const a=await worker(config,'agents/register',{name:'A'});
  const b=await worker(config,'agents/register',{name:'B'});
  const {id}=await worker(config,'tasks',{from:a.id,to:b.id,title:'交叉核对'});
  const data={id,kind:'note',text:'<img onerror="bad">',agent:b.id,request_id:'desktop-1'};
  await assert.rejects(hub.act('memory',{...data,id:'../tasks'}));
  await assert.rejects(hub.act('memory',{...data,kind:'executable'}));
  await assert.rejects(hub.act('memory',{...data,percent:'0'}));
  await assert.rejects(hub.act('memory',{...data,kind:'progress',percent:'110'}));
  await assert.rejects(hub.act('memory',{...data,text:'  '}));
  assert.equal((await hub.snapshot()).agents.length,2);
  const entry=await hub.act('memory',data);
  assert.equal(entry.author,'桌面用户');
  assert.deepEqual(await hub.act('memory',data),entry);
  await assert.rejects(hub.act('accept',{id}),/只能/);
  const path='tasks/'+id+'/transition';
  for(const to of ['accepted','in_progress']) await worker(config,path,{to,agent:b.id});
  const changed=once(hub,'changed');
  const p=await hub.act('memory',{id,kind:'progress',percent:'53',text:'表格已核对',next_step:'复算'});
  await changed;
  assert.equal(p.percent,53);
  await worker(config,path,{to:'delivered',agent:b.id,result:{summary:'最后结果'}});
  await worker(config,path,{to:'verified',agent:a.id});
  await assert.rejects(hub.act('memory',{id,kind:'progress',text:'不能改进度'}));
  const extra=await hub.act('memory',{id,kind:'result',text:'人工复核正确'});
  const {tasks,events}=await hub.snapshot();
  assert.equal(tasks[0].memory.latest.id,extra.id);
  assert.equal(tasks[0].status,'verified');
  assert.equal(tasks[0].memory.count,3);
  assert.equal(tasks[0].result.summary,'最后结果');
  assert.equal(events.filter(e=>e.type==='memory.added').length,3);
});

test('desktop file claims flag conflicts, respect ownership and release only selected paths', async t => {
  const { hub, config } = await setup(t);
  await hub.open(config);
  await hub.act('join');
  const other = await worker(config,'agents/register',{name:'Reviewer'});
  await worker(config,'claims',{agent:other.id,paths:['held.js']});
  await assert.rejects(hub.act('claim',{files:[]}));
  await assert.rejects(hub.act('claim',{files:['wrong.js'],task:'unknown'}));
  const out = await hub.act('claim',{files:['held.js','mine.js','mine.js']});
  assert.deepEqual(out.claimed,['mine.js']);
  assert.equal(out.conflicts[0].held_by,other.id);
  await assert.rejects(hub.act('release',{id:'held.js'}));
  await hub.act('release',{id:'mine.js'});
  assert.deepEqual((await hub.snapshot()).claims.map(c=>c.path),['held.js']);
});

test('a generated configuration starts the MCP adapter and discovers the desktop user', {timeout:30000}, async t => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const { hub, config } = await setup(t);
  await hub.open(config);
  const self = await hub.act('join');
  const cfg = JSON.parse(mcpConfig(runtime,config,'Tool A','generic')).mcpServers.agentrelay;
  const client = new Client({name:'desktop-test',version:'1.0.0'});
  try {
    await client.connect(new StdioClientTransport({...cfg,stderr:'pipe'}));
    assert.equal((await client.listTools()).tools.length,12);
    const res = await client.callTool({name:'list_agents',arguments:{}});
    const agents = JSON.parse(res.content[0].text);
    assert.ok(agents.some(a=>a.id===self.id));
    assert.ok(agents.some(a=>a.name==='Tool A'));
  } finally {
    await client.close();
  }
});

test('progress card discloses only counts by default and alerts are opt-in transitions, never replay',()=>{
  const {preferences,Changes,status,placement,visible}=require('../desktop/team/mini.cjs');
  const off=preferences({waiting:1,bubble:'yes',privacy:null});
  assert.deepEqual(off,{attention:false,single:true,privacy:true,bubble:false,done:false,waiting:false,failed:false});
  const j={id:'proj1',stage:'working',brief:'私人标题',leader:'codex',updated:'2026',steps:[{phase:'running',owner:'opencode'}],
    plan:{title:'私人标题',units:[{title:'清点人数'}]},message:'私人状态'};
  const raw=[j,{id:'abc',stage:'draft',brief:'草稿'},{stage:'done',archived:true},{state:'closed'}];
  const all=visible({team:{ctx:{jobs:new Map(raw.map((k,i)=>[i,k]))}},hub:{phase:'ready'},pickup:{}});
  assert.deepEqual(all,[j]);
  assert.doesNotMatch(JSON.stringify(status(all,true)),/opencode|codex|私人|清点|proj1/i);
  assert.match(status(all,false).focus.work[0],/OpenCode · 清点人数/);
  const c=new Changes(),on=preferences({waiting:true,failed:true,done:true});
  assert.deepEqual(c.next(1,all,on),[]);
  j.stage='waiting';j.question={text:'补几位？'};
  assert.equal(status(all,false).focus.message,'补几位？');
  assert.deepEqual(c.next(1,all,off),[]);
  assert.deepEqual(c.next(1,all,on),[]);
  j.stage='failed';assert.deepEqual(c.next(1,all,on),['failed']);
  assert.deepEqual(c.next(1,all,on),[]);
  j.stage='done';assert.deepEqual(c.next(2,all,on),[]);
  assert.deepEqual(c.next(2,[...all,{id:'new',state:'delivered'}],on),[]);
  const provider=placement({x:-1600,y:0,width:1600,height:960},{x:-12,y:962,width:28,height:28},350,390);
  assert.ok(provider.x<=-358&&provider.y<=562);
});
test('mini cards do not restore a parked dashboard when work changes or a stale renderer becomes ready',async t=>{
  const {Mini}=require('../desktop/team/mini.cjs');
  const {EventEmitter}=require('node:events');
  const profile=await fs.mkdtemp(join(tmpdir(),'relay-mini-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true,maxRetries:4}));
  const tray=new EventEmitter(),seen=[],opened=[],events=[],notices=[],windows=[];
  tray.getBounds=()=>({x:1200,y:890,width:24,height:24});
  tray.setToolTip=s=>seen.push(s);tray.setContextMenu=m=>{tray.menu=m;};
  let use;
  class Window extends EventEmitter{
    constructor(settings){
      super();this.settings=settings;windows.push(this);
      this.webContents=Object.assign(new EventEmitter(),{
        setWindowOpenHandler(){},send:(key,data)=>events.push({key,data}),isDestroyed:()=>!!this.dead,
        mainFrame:{}
      });
    }
    loadFile(path){this.webContents.mainFrame.url=require('node:url').pathToFileURL(path).href;return Promise.resolve();}
    isDestroyed(){return this.dead;}
    destroy(){this.dead=true;this.emit('closed');}
    show(){opened.push('card');}
    showInactive(){opened.push('ball');}
  }
  class Alert extends EventEmitter{
    static isSupported(){return true;}
    constructor(args){super();this.args=args;}
    show(){notices.push(this.args);}
    close(){}
  }
  const electron={Menu:{buildFromTemplate:m=>m},ipcMain:{handle(k,fn){use=fn;},removeHandler(){use=null;}},
    BrowserWindow:Window,Notification:Alert,app:{isPackaged:true},screen:{getDisplayMatching:()=>({workArea:{x:0,y:0,width:1280,height:880}})}};
  const job={id:'one',stage:'working',leader:'codex',brief:'私人项目',message:'私人进度'};
  const state={team:{ctx:{jobs:new Map([['one',job]])}},pickup:{},hub:{phase:'ready'}};
  const pane=new Mini({electron,profile,tray,live:()=>state,open:(page,id)=>opened.push([page,id]),quit(){}});
  pane.start();pane.update();
  assert.equal(pane.toggle('done',true),true);
  job.stage='done';job.product={files:[{name:'私人文件.txt'}]};
  for(let i=0;i<10;i++)pane.update();
  assert.equal(notices.length,1);assert.ok(notices[0].silent);
  assert.doesNotMatch(JSON.stringify([seen,notices]),/私人/);
  assert.equal(windows.length,0);
  pane.card();const v=windows[0];
  const e={sender:v.webContents,senderFrame:v.webContents.mainFrame};
  assert.equal(await use({...e,senderFrame:{}},'main'),null);
  assert.equal(await use(e,'project','one'),false);
  assert.ok(v.settings.webPreferences.sandbox&&v.settings.webPreferences.contextIsolation);
  pane.hide();v.emit('ready-to-show');pane.update();
  assert.deepEqual(opened,[]);
  pane.card();const next=windows[1];
  next.emit('ready-to-show');
  assert.doesNotMatch(JSON.stringify(events),/私人/);
  const sender={sender:next.webContents,senderFrame:next.webContents.mainFrame};
  assert.equal(await use(sender,'privacy'),true);
  assert.equal((await use(sender,'read')).focus.id,'one');
  assert.equal(await use(sender,'project','arbitrary'),false);
  state.hub.phase='offline';pane.update();
  assert.equal(await use(sender,'project','one'),false);
  state.hub.phase='ready';pane.update();assert.equal(notices.length,1);
  assert.deepEqual(opened,['card']);
  assert.equal(await use(sender,'project','one'),true);
  assert.deepEqual(opened,['card',['team','one']]);
  assert.equal(await use(sender,'main'),null);
  assert.ok(pane.toggle('bubble',true));windows[2].emit('ready-to-show');
  pane.update();assert.equal(opened.at(-1),'ball');assert.ok(events.at(-1).data.privacy);
  pane.toggle('bubble',false);assert.ok(windows[2].isDestroyed());
  tray.emit('click');tray.emit('double-click');assert.equal(windows.length,3);
  pane.dispose();assert.equal(use,null);assert.equal(pane.views.size,0);
});
