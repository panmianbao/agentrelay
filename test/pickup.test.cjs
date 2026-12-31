'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once,EventEmitter}=require('node:events');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {createServer}=require('node:net');
const fs=require('node:fs/promises');
const {PassThrough}=require('node:stream');
const {createInterface}=require('node:readline');
const {setTimeout:wait}=require('node:timers/promises');
const {Workspace}=require('../desktop/service.cjs');
const {Pickup}=require('../desktop/dispatch/queue.cjs');
const {tools,taskTools}=require('../desktop/dispatch/tools.cjs');
const {runCodex}=require('../desktop/dispatch/codex.cjs');
const {runOpenCode}=require('../desktop/dispatch/opencode.cjs');
const {serveTask}=require('../desktop/dispatch/scoped-server.cjs');

const runtime={root:process.env.TEST_RELAY_ROOT||resolve(__dirname,'..'),exe:process.env.TEST_RELAY_RUNTIME||process.execPath};
const timeout=20000;
const eventually=async(fn,name='condition')=>{
  for(let i=0;i<140;i++){const x=await fn();if(x)return x;await wait(35);}
  assert.fail('Timed out: '+name);
};
async function scenario(t,driver=async()=>{},settings={}){
  const profile=await fs.mkdtemp(join(tmpdir(),'AgentRelay 自动接单 '));
  const hub=new Workspace(runtime);
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const config={dir:join(profile,'data'),port:probe.address().port};
  probe.close();await once(probe,'close');
  const drivers={codex:driver,opencode:()=>{throw Error('unexpected driver');}};
  const queue=new Pickup({hub,profile,runtime,drivers,...settings});
  t.after(async()=>{
    await queue.close();await hub.close();
    await fs.rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:100});
  });
  assert.equal((await hub.open(config)).phase,'ready');
  const api=hub.connection();
  const [codex,source,other]=await Promise.all(['codex','opencode','qwenwork'].map(harness=>
    api('agents/register',{name:'Guest '+harness,harness})));
  const assign=(fields={})=>queue.act('assign',{mode:'auto',to:codex.id,title:'文字汇总',...fields});
  const view=async id=>(await queue.decorate(await hub.snapshot(Number.MAX_SAFE_INTEGER))).tasks.find(t=>t.id===id);
  const state=(id,status)=>eventually(async()=>{const t=await view(id);return t?.pickup?.state===status&&t;},status);
  return {profile,hub,queue,api,config,codex,source,other,assign,view,state};
}
async function begin({call}){
  const view=await call('read_task_memory');
  if(view.task.status==='assigned')await call('update_task',{action:'accept'});
  if(view.task.status!=='in_progress')await call('update_task',{action:'start'});
  return view;
}
const deliver=call=>call('deliver_result',{summary:'核对完成',verification:'逐项复核'});
test('manual, unsupported, historical and file-linked tasks cannot spend a model turn',{timeout},async t=>{
  let runs=0;
  const x=await scenario(t,()=>{runs++;});
  const a=await x.assign({mode:'inbox'});
  await assert.rejects(x.assign({to:x.other.id}),/接入工具/);
  await assert.rejects(x.assign({files:['main.js']}),/文字/);
  await x.api('tasks',{from:x.source.id,to:x.codex.id,title:'先前派发'});
  await x.queue.act('armPickup',{id:x.codex.id,enabled:true});
  await x.api('tasks',{from:x.source.id,to:x.codex.id,title:'改文件',files:['test.txt']});
  await x.assign({mode:'inbox'});
  await wait(180);
  assert.equal(runs,0);
  assert.equal((await x.view(a.id)).pickup,undefined);
  assert.equal((await x.api('tasks')).length,4);
});
test('a new assignment triggers once, pauses, resumes on new facts and reworks without impersonating the reviewer',{timeout},async t=>{
  const runs=[];
  const s=await scenario(t,async r=>{
    r.opened({session:'session-'+r.round,model:'test-model'});
    const view=await begin(r);
    runs.push(view.task.status);
    if(r.round===1){
      await r.call('append_task_memory',{kind:'progress',text:'已核对首批',percent:50});
      await r.call('append_task_memory',{kind:'blocker',text:'缺第二批'});
      return;
    }
    if(r.round===2)assert.ok(view.entries.some(e=>e.text==='第二批资料'));
    await deliver(r.call);
  });
  const a=await s.assign();
  assert.ok(a.automatic);
  for(let n=0;n<12;n++)s.hub.emit('changed');
  await s.state(a.id,'waiting');
  await s.api('tasks/'+a.id+'/memory',{agent:s.other.id,kind:'note',text:'无关成员不能启动'});
  await wait(150);assert.equal(runs.length,1);
  await s.queue.act('memory',{id:a.id,kind:'note',text:'第二批资料'});
  const second=await s.state(a.id,'delivered');
  assert.equal(second.pickup.round,2);
  assert.equal(second.status,'delivered');
  await s.queue.act('rework',{id:a.id,reason:'需要再检查一次'});
  await eventually(async()=>{const t=await s.view(a.id);return t.status==='delivered'&&t.pickup.round===3;},'rework');
  await s.queue.act('verify',{id:a.id});
  await s.state(a.id,'closed');
  const log=await s.api('tasks/'+a.id+'/memory?limit=50');
  assert.deepEqual(runs,['assigned','in_progress','rework']);
  assert.equal(log.entries.filter(e=>e.status==='delivered').length,2);
  assert.equal(log.entries.at(-1).agent_id,a.from_agent);
  assert.equal(log.entries.filter(e=>e.status==='accepted').length,1);
});
test('one-off assignments keep rules local and accept a new snapshot only for their next request',{timeout},async t=>{
  const calls=[],entered=Promise.withResolvers(),release=Promise.withResolvers();
  const s=await scenario(t,async r=>{
    calls.push(r.allocation);await begin(r);
    if(r.round===1){
      entered.resolve();await release.promise;
      await r.call('append_task_memory',{kind:'blocker',text:'还缺另一份名单'});return;
    }
    await deliver(r.call);
  });
  const tuning={tools:{codex:{all:{model:'gpt-example',effort:'low',maxTokens:8192}}}};
  const {id}=await s.assign({tuning});
  await entered.promise;
  assert.equal(calls[0].model,'gpt-example');
  assert.doesNotMatch(JSON.stringify(await s.hub.snapshot(0)),/gpt-example/);
  const changed={id,revision:0,tuning:{tools:{codex:{worker:{effort:'high',maxTokens:7168}}}},apply:'next'};
  await s.queue.act('tunePickup',changed);
  await assert.rejects(s.queue.act('tunePickup',changed),/变化/);
  assert.equal(calls[0].maxTokens,8192);
  release.resolve();await s.state(id,'waiting');
  await s.queue.act('memory',{id,kind:'note',text:'第二批已到'});
  await s.state(id,'delivered');
  assert.equal(calls.length,2);assert.equal(calls[1].effort,'high');assert.equal(calls[1].maxTokens,7168);
  await assert.rejects(s.queue.act('tunePickup',{...changed,revision:1}),/变化/);
});
test('one-off assignment restart waits for the correct round, preserves the original task and never starts twice',{timeout},async t=>{
  const entered=Promise.withResolvers(),turns=[];
  const s=await scenario(t,async r=>{
    turns.push(r);await begin(r);
    if(r.round===1){entered.resolve();await once(r.signal,'abort');return;}
    await deliver(r.call);
  });
  const {id}=await s.assign();await entered.promise;
  const update={id,revision:0,apply:'restart',tuning:{tools:{codex:{all:{effort:'high'}}}}};
  await assert.rejects(s.queue.act('tunePickup',{...update,turns:[['codex','worker',0,2]]}),/轮次/);
  assert.equal(turns[0].signal.aborted,false);
  await s.queue.act('tunePickup',{...update,turns:[['codex','worker',0,1]]});
  await s.state(id,'delivered');
  assert.equal(turns.length,2);assert.equal(turns[0].signal.aborted,true);
  assert.equal(turns[1].allocation.effort,'high');
  assert.equal((await s.api('tasks')).length,1);
});
test('opt-in intake for future AI assignments is bounded and resets when the workspace reconnects',{timeout},async t=>{
  const order=[];let concurrent=0;
  const s=await scenario(t,async r=>{
    concurrent++;assert.equal(concurrent,1);
    assert.equal(r.allowLaunch,false);
    order.push(r.task.id);
    await begin(r);await wait(35);await deliver(r.call);concurrent--;
  });
  const send=()=>s.api('tasks',{from:s.source.id,to:s.codex.id,title:'来自另一位 AI'});
  const previous=await send();
  await s.queue.act('armPickup',{id:s.codex.id,enabled:true});
  const tasks=[];
  for(let i=0;i<4;i++)tasks.push(await send());
  await s.state(tasks[2].id,'delivered');
  assert.deepEqual(order,tasks.slice(0,3).map(x=>x.id));
  assert.equal((await s.view(previous.id)).pickup,undefined);
  assert.equal((await s.view(tasks[3].id)).pickup,undefined);
  await s.hub.open(s.config);
  await s.hub.connection()('tasks',{from:s.source.id,to:s.codex.id,title:'重新连接后'});
  await wait(190);
  assert.equal(order.length,3);
  assert.deepEqual((await s.queue.decorate({tasks:[]})).auto.armed,[]);
});
test('stopping a running task invalidates its tools and explicit retry creates exactly one new turn',{timeout},async t=>{
  let saved,attempts=0;
  const s=await scenario(t,async r=>{
    attempts++;saved=r.call;await begin(r);
    if(attempts===1){await once(r.signal,'abort');return;}
    await deliver(r.call);
  });
  const task=await s.assign();
  await eventually(async()=>(await s.view(task.id)).status==='in_progress');
  await s.queue.act('stopPickup',{id:task.id});
  await s.state(task.id,'stopped');
  await assert.rejects(deliver(saved));
  await eventually(()=>!s.queue.active.size);
  await s.queue.act('retryPickup',{id:task.id});
  await s.state(task.id,'delivered');
  assert.equal(attempts,2);
});
test('errors do not automatically retry, downgrade a quota restriction, or expose provider text',{timeout},async t=>{
  let n=0;
  const s=await scenario(t,async()=>{n++;throw Error(n===1?'quota':'private text');});
  const a=await s.assign();
  assert.match((await s.state(a.id,'failed')).pickup.problem,/额度/);
  await s.hub.open(s.config);await wait(140);
  assert.equal(n,1);
  await s.queue.act('retryPickup',{id:a.id});
  const result=await s.state(a.id,'failed');
  assert.doesNotMatch(JSON.stringify(result.pickup),/private/);
  assert.equal(n,2);
});
test('workspace change stops the previous turn, does not relaunch it and preserves the original history',{timeout},async t=>{
  let n=0,old;
  const s=await scenario(t,async r=>{n++;old=r.call;await begin(r);await once(r.signal,'abort');});
  const task=await s.assign();
  await eventually(async()=>(await s.view(task.id)).status==='in_progress');
  await s.hub.open({...s.config,dir:join(s.profile,'other')});
  await assert.rejects(old('read_task_memory'));
  assert.equal((await s.hub.snapshot()).tasks.length,0);
  await s.hub.open(s.config);
  const original=await s.state(task.id,'failed');
  assert.equal(original.status,'in_progress');
  assert.match(original.pickup.problem,/中断/);
  assert.equal(n,1);
});
test('task-scoped tool contract is read-before-write and rejects stale, cross-task, shell and verify actions',{timeout},async t=>{
  const s=await scenario(t);
  const task=await s.assign({mode:'inbox'});
  const call=taskTools({task,request:s.api});
  await assert.rejects(call('update_task',{action:'accept'}),/读取/);
  await assert.rejects(call('read_task_memory',{task_id:'task-12345678'}));
  await assert.rejects(call('shell',{command:'anything'}));
  await begin({call});
  await assert.rejects(call('update_task',{action:'verify'}));
  await assert.rejects(call('append_task_memory',{text:'数据',kind:'note',agent:'other'}));
  await assert.rejects(call('deliver_result',{summary:'ok',verification:'ok',changed_files:['a.txt']}));
  const stale=(await s.api('tasks/'+task.id+'/memory')).entries.at(-1).id;
  await s.queue.act('memory',{id:task.id,kind:'note',text:'新资料'});
  await assert.rejects(deliver(call),/新资料/);
  await assert.rejects(s.api('tasks/'+task.id+'/transition',{to:'delivered',agent:s.codex.id,expected_last:stale,result:{summary:'旧的'}}));
  await s.api('claims',{agent:s.codex.id,paths:['unrelated.js']});
  await call('read_task_memory');await deliver(call);
  assert.deepEqual((await s.api('claims')).map(x=>x.path),['unrelated.js']);
  assert.equal((await s.view(task.id)).status,'delivered');
  await assert.rejects(call('append_task_memory',{kind:'result',text:'late'}));
});
test('first-use registration keeps existing identities and continuous intake ends when disabled',{timeout},async t=>{
  const seen=[];
  const s=await scenario(t,async r=>{seen.push(r.task.id);await begin(r);await deliver(r.call);});
  await assert.rejects(s.queue.act('joinPickup',{driver:'codex',name:s.other.name}),/同名/);
  const codex=await s.queue.act('joinPickup',{driver:'codex',name:'My reader'});
  const again=await s.queue.act('joinPickup',{driver:'codex',name:'My reader'});
  assert.equal(codex.id,again.id);
  await assert.rejects(s.queue.act('joinPickup',{driver:'other',name:'Other'}));
  await s.queue.act('armPickup',{id:codex.id,enabled:true,scope:'session'});
  const tasks=[];
  for(let i=0;i<4;i++)tasks.push(await s.api('tasks',{from:s.other.id,to:codex.id,title:'check '+i}));
  await s.state(tasks.at(-1).id,'delivered');
  assert.deepEqual(seen,tasks.map(t=>t.id));
  await s.queue.act('armPickup',{id:codex.id,enabled:false});
  const next=await s.api('tasks',{from:s.other.id,to:codex.id,title:'after disabling'});
  await wait(180);
  assert.equal((await s.view(next.id)).pickup,undefined);
  assert.equal(seen.length,4);
});
test('a stopped receipt is not retried on a late incoming note and a timed out turn has no further access',{timeout},async t=>{
  let call,count=0;
  const s=await scenario(t,async r=>{
    count++;call=r.call;await begin(r);
    await once(r.signal,'abort');
  },{timeout:500});
  const task=await s.assign();
  assert.match((await s.state(task.id,'failed')).pickup.problem,/超时/);
  await assert.rejects(deliver(call),/cancelled/);
  await s.queue.act('memory',{id:task.id,kind:'note',text:'late'});
  await wait(170);
  assert.equal(count,1);
  assert.equal((await s.view(task.id)).status,'in_progress');
});
test('temporary OpenCode bridge only accepts its random credential, rejects browser origins and closes after abort',{timeout},async t=>{
  const ctrl=new AbortController();
  const server=await serveTask(runtime.root,async name=>({name}),ctrl.signal);
  t.after(()=>server.close());
  const headers={accept:'application/json, text/event-stream','content-type':'application/json'};
  const rpc=(key,extras={},method='tools/list',params={})=>fetch(server.spec.url,{method:'POST',
    headers:{...headers,Authorization:key,...extras},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  const key=server.spec.headers.Authorization;
  assert.equal((await rpc('other')).status,403);
  assert.equal((await rpc(key,{Origin:'http://localhost'})).status,403);
  const list=await (await rpc(key)).json();
  assert.deepEqual(list.result.tools.map(t=>t.name),tools.map(t=>t.name));
  const r=await (await rpc(key,{},'tools/call',{name:'read_task_memory',arguments:{}})).json();
  assert.equal(JSON.parse(r.result.content[0].text).name,'read_task_memory');
  ctrl.abort();
  await assert.rejects(rpc(key));
});
test('a desktop OpenCode project never inherits a paid default, workspace secrets or a persistent response URL',{timeout},async t=>{
  const dir=await fs.mkdtemp(join(tmpdir(),'AgentRelay connector '));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:5}));
  let turn;
  const promise=runOpenCode({runtime,home:dir,task:{id:'task-12345678'},round:1,call:()=>{},prepare:async()=>{},
    opened:r=>{turn=r;},signal:AbortSignal.timeout(8000)});
  const next=await eventually(async()=>fs.readFile(join(dir,'next.json'),'utf8').then(JSON.parse,()=>false));
  const project=join(dir,next.run);
  const cfg=JSON.parse(await fs.readFile(join(project,'opencode.json'),'utf8'));
  assert.equal(cfg.model,'opencode/deepseek-v4.1-flash-free');
  assert.equal(cfg.model,cfg.small_model);
  assert.equal(cfg.permission['*'],'deny');
  assert.equal(cfg.permission['relayworker_*'],'allow');
  assert.equal(cfg.mcp.agentrelay.enabled,false);
  assert.equal(cfg.mcp.relayworker.oauth,false);
  assert.doesNotMatch(JSON.stringify(cfg),/RELAY_TOKEN|token\.txt|RELAY_DATA_DIR/);
  await fs.writeFile(join(project,'opened.json'),JSON.stringify({session:'ses_example',model:'free'}));
  await fs.writeFile(join(project,'result.json'),'{"code":"quota"}');
  await assert.rejects(promise,/quota/);
  assert.equal(turn.session,'ses_example');
  await assert.rejects(fs.access(join(project,'opencode.json')));
  await assert.rejects(fs.access(join(dir,'next.json')));
});
test('Codex refuses non-ChatGPT auth and runtimes without isolated tool support before starting a model request',{timeout},async t=>{
  const dir=await fs.mkdtemp(join(tmpdir(),'AgentRelay codex '));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:5}));
  for(const api of [true,false]){
    const methods=[];
    const launch=(exe,args,opts)=>{
      assert.ok(args.includes('chatgpt')&&opts.windowsHide);
      const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),exitCode:0});
      const input=createInterface({input:child.stdin});
      input.on('line',line=>{
        const msg=JSON.parse(line);methods.push(msg.method);
        if(msg.id==null)return;
        if(msg.method==='thread/start') {
          assert.equal(msg.params.isolatedDynamicTools,true);
          assert.equal(msg.params.ephemeral,true);
          assert.deepEqual(msg.params.dynamicTools.map(t=>t.name),tools.map(t=>t.name));
        }
        const result=msg.method==='account/read'?{account:{type:api?'apiKey':'chatgpt'}}:
          msg.method==='thread/start'?{thread:{ephemeral:true,id:'id'},modelProvider:'openai',isolatedDynamicTools:false}:{};
        child.stdout.write(JSON.stringify({id:msg.id,result})+'\n');
      });return child;
    };
    await assert.rejects(runCodex({folder:dir,signal:AbortSignal.timeout(5000),launch,executable:join(dir,'codex.exe')}),
      api?/codex-login/:/protocol/);
    assert.equal(methods.includes('turn/start'),false);
  }
});

test('a missing Windows desktop never blocks startup or forces a new shortcut',()=>{
  const {desktopExe}=require('../desktop/dispatch/opencode.cjs');
  const home=resolve('fixture'),target=join(home,'OpenCode.exe'),checked=[];
  const shell={readShortcutLink(link){checked.push(link);return {target};}};
  assert.equal(desktopExe(shell,undefined,''),null);
  assert.equal(desktopExe(shell,'not-an-absolute-path',''),null);
  assert.equal(checked.length,0);
  assert.equal(desktopExe(shell,undefined,home),target);
  assert.deepEqual(checked,[join(home,'Microsoft','Windows','Start Menu','Programs','OpenCode.lnk')]);
  assert.equal(desktopExe({readShortcutLink(){throw Error('missing');}},home,home),null);
});

test('Codex distinguishes setup errors, checks revisions on safe reconnect and never repeats a submitted turn',{timeout},async t=>{
  const dir=await fs.mkdtemp(join(tmpdir(),'AgentRelay session '));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:5}));
  const {errors}=require('../desktop/dispatch/queue.cjs');
  assert.match(errors['codex-prepare'],/尚未发出/);
  assert.ok(!errors['codex-prepare'].includes('更新'));
  async function attempt(kind,expected,opens,sends){
    let starts=0,submitted=0,charged=0,guards=0;
    const launch=()=>{
      const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),exitCode:0});
      const input=createInterface({input:child.stdin});
      const write=o=>child.stdout.write(JSON.stringify(o)+'\n');
      input.on('line',s=>{
        const {method,id}=JSON.parse(s);
        if(id==null)return;
        const fail=message=>write({id,error:{code:-32000,message:message+' secret-not-for-storage'}});
        if(method==='account/read')return write({id,result:{account:{type:'chatgpt'}}});
        if(method==='thread/start'){
          starts++;
          if(kind==='unknown')return fail('session initialization failed');
          if(kind==='incompatible')return fail('unknown field isolatedDynamicTools');
          if(kind==='quota')return fail('usage limit, server is busy');
          if(kind==='busy'||starts===1&&kind!=='submitted')return fail('server is busy');
          return write({id,result:{thread:{id:'test-session',ephemeral:true},isolatedDynamicTools:true,modelProvider:'openai',model:'test'}});
        }
        if(method==='turn/start'){
          submitted++;
          if(kind==='submitted')return fail('server is busy');
          write({id,result:{turn:{id:'run'}}});
          setImmediate(()=>write({method:'turn/completed',params:{threadId:'test-session',turn:{id:'run',status:'completed'}}}));
          return;
        }
        write({id,result:{}});
      });
      return child;
    };
    const promise=runCodex({folder:dir,signal:AbortSignal.timeout(5000),launch,executable:join(dir,'codex.exe'),
      task:{id:'case'},opened:()=>{},sent:()=>{charged++;},
      beforeSend:()=>{guards++;if(kind==='edited'&&starts===1)throw Object.assign(Error('changed'),{unsent:true});}});
    if(expected)await assert.rejects(promise,e=>{
      assert.equal(e.message,expected);assert.equal(e.unsent,!sends);
      assert.ok(!JSON.stringify(e).includes('secret-not-for-storage'));
      return true;
    });
    else await promise;
    assert.equal(starts,opens);assert.equal(submitted,sends);assert.equal(charged,sends);
    assert.ok(guards>=2);
  }
  await attempt('unknown','codex-prepare',1,0);
  await attempt('incompatible','protocol',1,0);
  await attempt('quota','quota',1,0);
  await attempt('busy','codex-prepare',2,0);
  await attempt('edited','changed',1,0);
  await attempt('ready',null,2,1);
  await attempt('submitted','codex-turn',1,1);
});
