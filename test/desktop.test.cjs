const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const fs = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { Workspace, demo, loadSettings, saveSettings, mcpConfig, checkPort, isSelf } = require('../desktop/service.cjs');

const runtime = {
  exe: process.env.TEST_RELAY_RUNTIME || process.execPath,
  root: process.env.TEST_RELAY_ROOT || resolve(__dirname, '..')
};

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
    assert.equal((await client.listTools()).tools.length,9);
    const res = await client.callTool({name:'list_agents',arguments:{}});
    const agents = JSON.parse(res.content[0].text);
    assert.ok(agents.some(a=>a.id===self.id));
    assert.ok(agents.some(a=>a.name==='Tool A'));
  } finally {
    await client.close();
  }
});
