import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Store } from '../hub/db.js';

function tempData() {
  return mkdtempSync(join(tmpdir(), 'agentrelay-test-'));
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

function setup(t) {
  const dir = tempData();
  const events = [];
  const store = new Store(dir, e => events.push(e));
  t.after(() => { store.db.close(); cleanup(dir); });
  const from = store.registerAgent({ name: 'Planner' }).id;
  const to = store.registerAgent({ name: 'Builder' }).id;
  const assign = title => store.createTask({ from, to, title }).id;
  return { store, from, to, assign, events, dir };
}

test('claim identity follows the local filesystem, keeps display names, and never releases another project', t => {
  const {store,from,to,dir} = setup(t);
  const one=join(dir,'one'),two=join(dir,'two');
  for (const base of [one,two]) {
    mkdirSync(join(base,'src'),{recursive:true});
    writeFileSync(join(base,'src','example.js'),'fixture');
  }
  const same=existsSync(join(one,'src','EXAMPLE.js'));
  if (!same) writeFileSync(join(one,'src','EXAMPLE.js'),'distinct');
  const first='src\\example.js';
  assert.deepEqual(store.claimFiles(from,[first,'./src/example.js','src/tmp/../example.js'],null,one).claimed,[first]);
  assert.equal(store.claimFiles(to,[join(one,'src','example.js')]).conflicts.length,1);
  assert.equal(store.claimFiles(to,['src/EXAMPLE.js'],null,one).conflicts.length,same?1:0);
  if (!same) store.releaseFiles(to);
  assert.deepEqual(store.claimFiles(from,[first],null,two).claimed,[first]);
  assert.equal(store.listClaims().length,2);
  assert.deepEqual(store.releaseFiles(to,[first],one).released,[]);
  assert.deepEqual(store.releaseFiles(from,[same?'src/EXAMPLE.js':'./src/example.js'],one).released,[first]);
  assert.equal(store.claimFiles(to,[first],null,one).claimed.length,1);
  assert.equal(store.claimFiles(to,[first],null,two).conflicts.length,1);
  assert.equal(store.releaseFiles(from,null,one).released.length,0);
  assert.equal(store.releaseFiles(from,null,two).released.length,1);
  assert.equal(store.listClaims().length,1);
  assert.throws(()=>store.claimFiles(from,['ok','//private/share/a']));
  assert.throws(()=>store.claimFiles(from,['ok'],null,'bad'));
  assert.equal(store.listClaims().length,1);
});

test('upgrade retains legacy claims for both owners without merging their releases', t => {
  const dir=tempData(), db=new DatabaseSync(join(dir,'relay.db'));
  db.exec("CREATE TABLE claims(path TEXT PRIMARY KEY, agent_id TEXT NOT NULL, task_id TEXT, claimed_at TEXT NOT NULL);"+
    "INSERT INTO claims VALUES('x.js','first',NULL,'t1'),('./x.js','second',NULL,'t2')");
  db.close();
  const store=new Store(dir);
  t.after(()=>{store.db.close();cleanup(dir);});
  assert.deepEqual(store.listClaims().map(x=>x.agent_id),['second','first']);
  const third=store.registerAgent({name:'Third'}).id;
  assert.equal(store.claimFiles(third,['sub/../x.js']).conflicts.length,1);
  assert.equal(store.listClaims().length,2);
});

test('delivery preserves claims for other tasks and notifies only after commit', t => {
  const { store, from, to, assign, events } = setup(t);
  const a = assign('A'), b = assign('B');
  store.transitionTask(a, 'accepted', to);
  store.transitionTask(a, 'in_progress', to);
  store.claimFiles(to, ['a.js'], a);
  store.claimFiles(to, ['b.js'], b);
  assert.equal(store.claimFiles(from, ['a.js']).conflicts[0].held_by, to);
  assert.deepEqual(store.releaseFiles(from, ['a.js']).released, []);
  const prior = events.length;
  assert.throws(() => store.transitionTask(a, 'delivered', from), /not the owner/);
  assert.equal(events.length, prior);
  store.onEvent = e => {
    assert.deepEqual(store.listClaims().map(c => c.path), ['b.js']);
    events.push(e);
  };
  store.transitionTask(a, 'delivered', to, {result: {summary: 'ready'}});
  assert.deepEqual(events.slice(prior).map(e => e.type), ['task.delivered', 'claim.released']);
  assert.equal(store.inbox(from)[0].result.summary, 'ready');
});

test('rework and rejection reach the right inbox, and verification is final', t => {
  const { store, from, to, assign } = setup(t);
  const id = assign('Rework');
  store.transitionTask(id, 'accepted', to);
  store.transitionTask(id, 'in_progress', to);
  store.transitionTask(id, 'delivered', to);
  store.transitionTask(id, 'rework', from, {reason:'check date'});
  assert.equal(store.inbox(to)[0].reason, 'check date');
  store.transitionTask(id, 'in_progress', to);
  store.transitionTask(id, 'delivered', to);
  store.transitionTask(id, 'verified', from);
  assert.deepEqual(store.inbox(from), []);
  assert.throws(() => store.transitionTask(id, 'rework', from), /Illegal/);
  store.transitionTask(assign('Reject'), 'rejected', to);
  assert.equal(store.inbox(from)[0].status, 'rejected');
});

test('one member can receive both worker and dispatcher notifications without duplicate deliveries', t => {
  // Same eight records used in the QwenWork / Codex desktop handoff.
  const { store, from:other, to:me, assign } = setup(t);
  const send = title => store.createTask({from:me, to:other, title}).id;
  function delivered(id, owner) {
    for (const step of ['accepted', 'in_progress', 'delivered']) store.transitionTask(id, step, owner);
    return id;
  }
  assign('R1');
  store.transitionTask(assign('R2'), 'accepted', me);
  store.transitionTask(delivered(assign('R3'), me), 'rework', other, { reason: 'check' });
  delivered(assign('R4'), me);
  delivered(send('R5'), other);
  store.transitionTask(delivered(send('R6'), other), 'verified', me);
  store.transitionTask(send('R7'), 'expired', 'system');
  store.transitionTask(send('R8'), 'rejected', other);
  const inbox = store.inbox(me);
  assert.deepEqual(inbox.map(t=>t.title).sort(), ['R1','R3','R5','R7','R8']);
  assert.equal(inbox.filter(t=>t.to_agent===me).length,2);
  assert.equal(inbox.filter(t=>t.from_agent===me).length,3);
});

test('only unaccepted tasks expire, exactly once, and the event log survives a restart', t => {
  const { store, from, to, assign, dir } = setup(t);
  const a = assign('A'), b = assign('B');
  store.transitionTask(b, 'accepted', to);
  assert.throws(() => store.transitionTask(a, 'expired', from), /not the system/);
  store.db.prepare("UPDATE tasks SET created_at = ?").run('2020-01-01T00:00:00Z');
  assert.deepEqual(store.expireStaleTasks(60000).map(t => t.id), [a]);
  assert.deepEqual(store.expireStaleTasks(60000), []);
  assert.equal(store.inbox(from)[0].status, 'expired');
  const copy = new Store(dir);
  try {
    assert.deepEqual(copy.snapshot(), store.snapshot());
    assert.deepEqual(copy.eventsSince(), store.eventsSince());
  } finally { copy.db.close(); }
});

test('shared notes are ordered, isolated and durable, including older deliveries and every rework round', t=>{
  const {store,from,to,assign,dir}=setup(t);
  const id=assign('Project A'), other=assign('Project B');
  const third=store.registerAgent({name:'Reviewer'}).id;
  const note=store.appendMemory(id,{agent:from,kind:'note',text:' 第一版范围 ',next_step:'核对表格'});
  assert.equal(note.author,'Planner');
  assert.equal(note.text,'第一版范围');
  for (const status of ['accepted','in_progress']) store.transitionTask(id,status,to);
  const progress=store.appendMemory(id,{agent:to,kind:'progress',percent:0,text:'已开始'});
  assert.equal(store.taskMemory(id).memory.report.percent,0);
  store.appendMemory(id,{agent:third,kind:'blocker',text:'还差一份表格'});
  store.appendMemory(id,{agent:from,kind:'note',text:'准备中'});
  assert.equal(store.taskMemory(id).memory.report.kind,'blocker');
  store.appendMemory(id,{agent:to,kind:'progress',percent:100,text:'已补全'});
  assert.equal(store.getTask(id).status,'in_progress');
  assert.equal(store.taskMemory(id).memory.report.percent,100);
  store.transitionTask(id,'delivered',to,{result:{summary:'v1'}});
  assert.equal(store.taskMemory(id).memory.report,null);
  store.transitionTask(id,'rework',from,{reason:'补一项'});
  store.transitionTask(id,'in_progress',to);
  assert.equal(store.taskMemory(id).memory.report,null);
  store.transitionTask(id,'delivered',to,{result:{summary:'v2'}});
  store.transitionTask(id,'verified',from);
  const task=store.getTask(id);
  const supplement=store.appendMemory(id,{agent:third,kind:'result',text:'第三人复核',author:'Planner',status:'rework'});
  assert.equal(supplement.author,'Reviewer');
  assert.deepEqual(store.getTask(id),task);
  assert.deepEqual(store.inbox(from),[]);
  assert.throws(()=>store.appendMemory(id,{agent:to,kind:'progress',text:'再改'}));
  const memory=store.taskMemory(id,{limit:50});
  assert.equal(memory.memory.count,6);
  assert.equal(memory.task.result.summary,'v2');
  assert.equal(memory.task.from_name,'Planner');
  assert.deepEqual(memory.entries.filter(e=>e.result).map(e=>e.result.summary),['v1','v2']);
  assert.deepEqual(memory.entries.filter(e=>e.reason).map(e=>e.reason),['补一项']);
  assert.ok(memory.entries.every(e=>e.task_id===id));
  assert.equal(store.taskMemory(other).entries.length,1);
  assert.equal(store.taskMemory(other).memory.count,0);
  const replay=store.taskMemory(id,{after:progress.id,limit:1});
  assert.equal(replay.entries[0].author,'Reviewer');
  assert.equal(replay.next_after,replay.entries[0].id);
  const copy=new Store(dir);
  try {assert.deepEqual(copy.taskMemory(id,{limit:50}),memory);} finally {copy.db.close();}
});

test('duplicate retries do not duplicate events, invalid input and changed retries write nothing',t=>{
  const {store,from,to,assign,events}=setup(t);
  const id=assign('Notes');
  const base={agent:from,kind:'note',text:'合并内容',request_id:'id-123'};
  const entry=store.appendMemory(id,base);
  const count=events.length;
  assert.ok(!('request_id' in entry));
  assert.deepEqual(store.appendMemory(id,base),entry);
  assert.throws(()=>store.appendMemory('task-missing',base));
  const invalid=[{text:'不同'},{agent:'missing'},{percent:10},{text:' '},{text:123},{text:'末'.repeat(2001)},
    {next_step:'空'.repeat(401)},{kind:'verified'},{request_id:'!/'},{kind:'progress',percent:50},
    ...[-1,53.1,101,'50'].map(percent=>({kind:'progress',percent}))];
  for (const patch of invalid) assert.throws(()=>store.appendMemory(id,{...base,...patch}));
  for (const options of [{before:1,after:2},{limit:0},{limit:51},{after:-3},{before:0}]) {
    assert.throws(()=>store.taskMemory(id,options));
  }
  assert.equal(events.length,count);
  assert.equal(store.taskMemory(id).memory.count,1);
  assert.notEqual(store.appendMemory(id,{...base,agent:to}).id,entry.id);
  assert.equal(store.taskMemory(id).memory.count,2);
});

test('newest and incremental pages agree without duplicates during interleaved appends',t=>{
  const {store,from,to,assign}=setup(t);
  const id=assign('Long'), other=assign('Separate');
  for (let i=0;i<56;i++) {
    store.appendMemory(id,{agent:i%2?from:to,kind:'note',text:String(i)});
    store.appendMemory(other,{agent:from,kind:'note',text:'unrelated'});
  }
  let page=store.taskMemory(id);
  assert.equal(page.entries.length,15);
  let seen=page.entries;
  const cursor=seen.at(-1).id;
  store.appendMemory(id,{agent:from,kind:'result',text:'after'});
  while (page.next_before) {
    page=store.taskMemory(id,{before:page.next_before});
    seen=page.entries.concat(seen);
  }
  assert.deepEqual(seen.slice(1).map(e=>e.text),Array.from({length:56},(_,i)=>String(i)));
  assert.equal(store.taskMemory(id,{after:cursor}).entries[0].text,'after');
  let after=0,forward=[];
  do {
    const res=store.taskMemory(id,{after,limit:7});
    forward.push(...res.entries);
    after=res.next_after;
  } while(after);
  assert.deepEqual(seen,forward.slice(0,-1));
  assert.equal(new Set(forward.map(e=>e.id)).size,58);
});

test('REST rejects missing token and client expiry while serving the local board', {timeout:15000}, async t => {
  const dir = tempData();
  const child = spawn(process.execPath, [fileURLToPath(new URL('../hub/server.js', import.meta.url))], {
    env: { ...process.env, RELAY_PORT: '0', RELAY_DATA_DIR: dir }, windowsHide: true
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'exit');
      child.kill();
      await closed;
    }
    cleanup(dir);
  });
  const base = await new Promise((resolve, reject) => {
    let logs = '';
    child.once('error', reject);
    child.once('exit', () => reject(new Error('Hub stopped before listening')));
    child.stdout.on('data', chunk => {
      logs += chunk;
      const url = logs.match(/http:\/\/127\.0\.0\.1:\d+(?=\s)/)?.[0];
      if (url) resolve(url);
    });
  });
  const headers = { 'x-relay-token':readFileSync(join(dir, 'token.txt'),'utf8').trim() };
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(base + '/api/tasks')).status, 401);
  const post = async (path, body) => fetch(base + path, {method: 'POST', headers, body:JSON.stringify(body)});
  const reg = async name => (await (await post('/api/agents/register', {name})).json()).id;
  const from = await reg('Sender'), to = await reg('Worker');
  const task = await (await post('/api/tasks', {from, to, title:'review'})).json();
  assert.ok(task.id);
  const transition = '/api/tasks/' + task.id + '/transition';
  assert.equal((await post(transition, {agent:'system', to:'expired'})).status, 403);
  assert.equal((await post(transition, {agent:to, to:'accepted'})).status, 200);
  const journal='/api/tasks/'+task.id+'/memory';
  assert.equal((await fetch(base+journal)).status,401);
  assert.equal((await fetch(base+journal,{method:'POST',body:'{}'})).status,401);
  assert.equal((await fetch(base+journal,{headers:{...headers,origin:'http://other.local'}})).status,403);
  for (const q of ['?limit=0','?limit=5&limit=4','?before=x','?before=5&after=2']) {
    assert.equal((await fetch(base+journal+q,{headers})).status,400);
  }
  const posts=await Promise.all(Array.from({length:20},(_,i)=>
    post(journal,{agent:i%2?from:to,kind:'note',text:'并行 '+i,request_id:String(i)})));
  for (const r of posts) assert.equal(r.status,200);
  const view=await (await fetch(base+journal+'?limit=50',{headers})).json();
  const notes=view.entries.filter(e=>e.kind==='note');
  assert.equal(view.memory.count,20);
  assert.equal(new Set(notes.map(n=>n.text)).size,20);
  assert.equal(notes.filter(n=>n.author==='Worker').length,10);
  assert.equal(view.task.status,'accepted');
});

test('workspace feed is small at rest, pages by event id, resets across workspaces and includes changed notes', t=>{
  const {store,from,assign}=setup(t);
  const ids=Array.from({length:530},(_,n)=>assign('组别 '+n));
  const first=store.feed({});
  assert.ok(first.reset);assert.equal(first.total,530);
  assert.equal(first.tasks.length,40);assert.equal(first.events.length,0);
  const q={after:first.cursor,key:first.key};
  const idle=store.feed(q);
  assert.equal(idle.unchanged,true);assert.ok(JSON.stringify(idle).length<150);
  store.appendMemory(ids[0],{agent:from,kind:'note',text:'这是新备注'});
  const diff=store.feed(q);
  assert.equal(diff.events.length,1);
  assert.deepEqual(diff.tasks.map(t=>t.id),[ids[0]]);
  assert.equal(diff.tasks[0].memory.latest.text,'这是新备注');
  const again=store.feed({after:diff.cursor,key:'unrelated'});
  assert.ok(again.reset);assert.ok(again.tasks.some(t=>t.id===ids[0]));
  let packet=store.feed({full:true}),events=packet.events;
  assert.ok(packet.more);const until=packet.until;
  assign('多出来的');
  while(packet.more){
    packet=store.feed({full:true,key:packet.key,after:packet.cursor,until});
    events.push(...packet.events);
  }
  assert.equal(events.length,until);
  assert.deepEqual(events.map((v,i)=>v.id===i+1),events.map(()=>true));
  const next=store.feed({full:true,key:packet.key,after:packet.cursor});
  assert.equal(next.events.length,1);assert.equal(next.tasks[0].title,'多出来的');
  assert.ok(store.feed({key:q.key,after:999999}).reset);
  assert.throws(()=>store.feed({key:q.key,after:NaN}));
});

test('npm demo runs both disposable workflows and ignores an existing workspace and stale connection settings', { timeout: 45000 }, async t => {
  const dir = tempData();
  t.after(() => cleanup(dir));
  const script = fileURLToPath(new URL('../scripts/demo.js', import.meta.url));
  const env = { ...process.env, TMP: dir, TEMP: dir, TMPDIR: dir, RELAY_PORT: '1',
    RELAY_DATA_DIR: join(dir, 'do-not-touch'), RELAY_URL: 'http://127.0.0.1:1', RELAY_TOKEN: 'fixture-only' };
  const child = spawn(process.execPath, [script, '--json'], { env, cwd: dir, windowsHide: true, timeout: 40000 });
  t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill(); });
  let output = '', diagnostic = '';
  child.stdout.setEncoding('utf8').on('data', s => { output += s; });
  child.stderr.setEncoding('utf8').on('data', s => { diagnostic += s; });
  const [code] = await once(child, 'close');
  assert.equal(code, 0, diagnostic);
  assert.doesNotMatch(output, /fixture-only|token\.txt|relay\.db/);
  assert.ok(!output.includes(dir));
  const { simulated, team, mcp } = JSON.parse(output);
  assert.equal(simulated, true);
  assert.deepEqual(team.rows.at(-1), ['总座位', '21']);
  assert.deepEqual(team.files.map(f => f.name).sort(), ['notice.html', 'seats.csv']);
  assert.ok(team.trace.every((n, i, a) => !i || n > a[i - 1]));
  assert.equal(mcp.status, 'verified');
  assert.equal(mcp.events.length, 16);
  assert.deepEqual(mcp.events[mcp.conflict - 1], { id: 9, type: 'claim.conflict' });
  assert.equal(existsSync(env.RELAY_DATA_DIR), false);
  const { readdirSync } = await import('node:fs');
  assert.deepEqual(readdirSync(dir).filter(n => /^(agentrelay-demo-|relay-example-)/.test(n)), []);
});
