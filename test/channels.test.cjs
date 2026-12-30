'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('node:net');
const {randomUUID}=require('node:crypto');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const fs=require('node:fs/promises');
const {setTimeout:delay}=require('node:timers/promises');
const {Workspace,mcpConfig}=require('../desktop/service.cjs');
const {Pickup}=require('../desktop/dispatch/queue.cjs');
const {Team}=require('../desktop/team/engine.cjs');
const {Shift,exchange}=require('../desktop/dispatch/shift.cjs');
const {qwenClient}=require('../desktop/dispatch/qwenwork.cjs');
const {prepare}=require('../desktop/dispatch/structured.cjs');
const {decision}=require('../desktop/team/decisions.cjs');

const runtime={root:process.env.TEST_RELAY_ROOT||resolve(__dirname,'..'),exe:process.env.TEST_RELAY_RUNTIME||process.execPath};
const timeout={timeout:30000};
const token='mock-user-authorization-sentinel';
const appId='app_test';
const sample={title:'活动准备',brief:'原有 8、6、5 人，请补 2 个座位。',why:'适合计算',acceptance:'要列出加法',needs:[]};
const ok={verdict:'pass',report:'对照活动人数和预留座位逐项复核通过。',changes:''};
const bad={verdict:'rework',report:'未包含需要预留的两个座位。',changes:'在 19 人基础上补上两个座位。'};
const work=summary=>({progress:'已核对每一组数字',summary,verification:'逐组相加并核对预留数。',missing:''});
const plan=(a,b)=>({title:'读书日',goal:'交付完整说明',units:[
  {...sample,owner:a,title:'核算座位'},{...sample,owner:b,title:'整理通知',brief:'周日到图书馆，座位数取已验收结果。',needs:[1]}
]});
const result={summary:'提交了完整通知',document:'周日到图书馆，共 21 个座位。',verification:'核对 8+6+5+2=21',files:[{name:'通知.md',text:'周日到图书馆，预留在内共 21 个座位。'}]};
const parse=prompt=>JSON.parse(prompt.split('\n').at(-1));
function reply(driver,prompt){
  const v=parse(prompt);
  if(v.available)return plan(driver==='qwenwork'?'dsh':'qwenwork',driver);
  if(v.task){
    if(v.task.title==='核算座位')return work(v.entries.some(e=>e.status==='rework')?'8+6+5+2=21':'8+6+5=19');
    if(v.task.title==='整理通知')return work('周日到图书馆，21 个座位。');
    return work('3+4=7');
  }
  if(v.delivery)return v.delivery.summary.endsWith('=19')?bad:ok;
  if(v.product)return ok;
  return result;
}
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
function cloud(answer,log=[]){
  const contexts=new Map();
  return async(url,options)=>{
    log.push({url,options});
    if(url.endsWith('/session-modes'))return json({items:[{mode:'standard',default:true}]});
    if(options.method==='POST'&&url.endsWith('/sessions')){
      const {text}=JSON.parse(options.body),session_id=randomUUID(),first_turn_id=randomUUID();
      contexts.set(session_id,{turn_id:first_turn_id,text});
      return json({session_id,first_turn_id,app_id:appId,agent_id:'agent_01'},202);
    }
    if(url.endsWith('/cancel'))return json({status:'cancelling'},202);
    const session_id=url.split('/').at(-3);
    const {text,turn_id}=contexts.get(session_id);
    return json({session_id,turn_id,status:'completed',error:null,
      final_message:JSON.stringify(await answer('qwenwork',text))});
  };
}
async function setup(t,answer=reply,transports={}){
  const profile=await fs.mkdtemp(join(tmpdir(),'relay channels '));
  const hub=new Workspace(runtime);
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const config={dir:join(profile,'data'),port:probe.address().port};
  probe.close();await once(probe,'close');
  const history=[],http=[];
  const respond=async(driver,text)=>{
    history.push({driver,view:parse(text),prompt:text});
    return answer(driver,text);
  };
  const fake={fetcher:cloud(respond,http),detect:async()=>({version:'test'}),
    harness:async opts=>{
      if(opts.check)return;
      opts.opened({session:'harness-'+randomUUID(),model:'Harness test'});
      return JSON.stringify(await respond('dsh',opts.prompt));
    },...transports};
  const pickup=new Pickup({hub,profile,runtime,transports:fake,timeout:7000});
  const team=new Team({hub,pickup,timeout:8000,detect:async()=>{
    const channels=pickup.channels.status();
    return {channels,qwenwork:channels.qwenwork.ready,dsh:channels.dsh.ready};
  }});
  t.after(async()=>{
    await team.close();await pickup.close();await hub.close();
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  assert.equal((await hub.open(config)).phase,'ready');
  const connect=(driver,mode='native',limit=12)=>pickup.act('connectChannel',{driver,mode,limit,consent:true,
    ...(driver==='qwenwork'&&mode==='native'?{appId,token}:{})});
  const run=async(leader,participants=['qwenwork','dsh'])=>{
    const {id}=await team.act('start',{brief:'整理读书日座位与通知',leader,members:participants,confirmUncapped:true});
    await team.active?.promise;
    return team.ctx.jobs.get(id);
  };
  const tool=async(driver,name=driver)=>{
    const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
    const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
    const configFor=JSON.parse(mcpConfig(runtime,config,name,'qwenwork')).mcpServers.agentrelay;
    configFor.env.AGENT_HARNESS=driver;
    const client=new Client({name,version:'1'});
    t.after(()=>client.close());
    await client.connect(new StdioClientTransport({...configFor,stderr:'pipe'}));
    const catalogue=(await client.listTools()).tools.map(t=>t.name);
    assert.equal(catalogue.includes('relay_shift'),['qwenwork','dsh'].includes(driver));
    return async(name,args={})=>{
      const result=await client.callTool({name,arguments:args});
      if(result.isError)throw Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
  };
  return {hub,pickup,team,profile,config,run,history,http,api:hub.connection(),connect,tool};
}

function longProduct(){
  const note='<html><body>读书会，19 人，预留 2 席，共 21 席。';
  const end='</body></html>';
  return {...result,files:[
    {name:'notice.html',text:note+'席'.repeat(38120-note.length-end.length)+end},
    {name:'details.txt',text:'人'.repeat(38000)},{name:'notes.md',text:'组'.repeat(30000)}
  ]};
}
for(const driver of ['dsh','qwenwork']){
  test(driver+' checks all 106120 characters via bounded turns then reconciles the evidence',timeout,async t=>{
    const source=longProduct();
    let interrupt=driver==='dsh';
    const s=await setup(t,(who,prompt)=>{
      const v=parse(prompt);
      if(v.available)return plan(driver,driver);
      if(v.task)return work('8+6+5+2=21');
      if(v.delivery)return ok;
      if(!v.product)return source;
      if(interrupt&&v.inspection?.index===2){interrupt=false;throw Error('dsh-turn');}
      return ok;
    });
    await s.connect(driver);
    const j=await s.run(driver,[driver]);
    if(driver==='dsh'){
      assert.equal(j.stage,'failed');assert.equal(j.audit.done.length,1);
      s.team.attach();
      await s.team.act('resume',{id:j.id,confirmUncapped:true});await s.team.active?.promise;
    }
    const finished=s.team.ctx.jobs.get(j.id);
    assert.equal(finished.stage,'done',finished.message);
    assert.equal(finished.audit.count,3);
    assert.equal(finished.audit.done.length,3);
    assert.equal(finished.audit.cross,ok.report);
    assert.equal(finished.audit.done.reduce((n,r)=>n+r.end-r.start,0),106120);
    const parts=s.history.filter(h=>h.view.inspection?.mode==='part');
    assert.equal(parts.filter(h=>h.view.inspection.index===1).length,1);
    assert.equal(s.history.filter(h=>h.view.available).length,1);
    for(const f of source.files){
      const part=parts.find(p=>p.view.inspection.name===f.name);
      assert.equal(part.view.product.files[0].text,f.text);
      assert.equal(await fs.readFile(join(s.team.folder(j.id),f.name),'utf8'),f.text);
    }
    assert.equal(s.history.at(-1).view.inspection.mode,'join');
    assert.equal(s.history.at(-1).view.inspection.checks.length,3);
    assert.ok(s.history.every(x=>x.prompt.length<=98000));
    assert.equal(s.pickup.channels.status()[driver].remaining,12-s.history.length);
  });
}
test('a rejected long passage returns to merge without resending the entire old draft',timeout,async t=>{
  let count=0;
  const s=await setup(t,(_who,prompt)=>{
    const v=parse(prompt);
    if(v.available)return plan('dsh','dsh');
    if(v.task)return work('8+6+5+2=21');
    if(v.delivery)return ok;
    if(!v.product)return ++count===1?longProduct():result;
    if(v.inspection?.index===2)return bad;
    return ok;
  });
  await s.connect('dsh');
  const j=await s.run('dsh',['dsh']);
  assert.equal(j.stage,'done',j.message);
  assert.equal(j.root.passes,1);
  assert.equal(j.audit.mode,'whole');
  const retry=s.history.find(h=>h.view.previous?.files);
  assert.ok(retry.view.previous.files.every(f=>!f.text&&f.sha256));
  assert.match(retry.view.revision.changes,/details\.txt/);
  assert.equal(j.product.files.length,1);assert.equal(j.product.files[0].name,'通知.md');
});
test('the local byte budget includes JSON escaping and preserves every UTF-16 character across pieces',()=>{
  const {fits,sections}=require('../desktop/team/inspection.cjs');
  const text='正文"\\\n🙂'.repeat(5100);
  const view={requirement:'检查单文件',plan:plan('ollama','ollama'),product:{...result,files:[{name:'a.md',text,sha256:'fixture'}]}};
  const {parts,assemble}=sections('ollama',view);
  assert.ok(parts.length>3);
  assert.ok(parts.every(p=>fits('ollama',p)));
  assert.equal(parts.map(p=>p.product.files[0].text).join(''),text);
  assert.ok(parts.every(p=>!/[\ud800-\udbff]$/.test(p.product.files[0].text)));
  assert.ok(fits('ollama',assemble(parts.map(p=>({...p.inspection,report:'检查完成'.repeat(360)})))));
});
async function eventually(fn){
  for(let i=0;i<210;i++){const result=await fn();if(result)return result;await delay(35);}
  throw Error('No expected change');
}
for(const leader of ['qwenwork','dsh']){
  test(leader+' leads, receives a dependent assignment, reviews rework and exports only the corrected product',timeout,async t=>{
    const s=await setup(t);
    const other=leader==='qwenwork'?'dsh':'qwenwork';
    const before=await s.team.refresh();
    assert.equal(before.catalog.filter(c=>c.ready).length,0);
    assert.equal(before.catalog.length,6);
    await assert.rejects(s.team.act('start',{leader,brief:'尚未授权'}));
    await s.connect(leader);await s.connect(other);
    assert.equal(s.history.length,0);
    const j=await s.run(leader);
    assert.equal(j.stage,'done',j.message);
    assert.equal(j.steps[0].passes,1);
    assert.equal(j.steps[0].round,2);
    assert.equal(j.steps[1].owner,leader);
    assert.equal(j.steps[0].owner,other);
    assert.equal(j.turns.filter(e=>e.driver===other&&e.role==='worker').length,2);
    assert.equal(j.turns.filter(e=>e.driver===leader&&e.role==='review').length,3);
    assert.ok(j.turns.some(e=>e.driver===leader&&e.role==='final'));
    assert.equal(j.turns.length,9);
    const tasks=(await s.hub.snapshot()).tasks;
    assert.equal(tasks.length,3);
    assert.ok(tasks.every(t=>t.status==='verified'));
    const later=s.history.find(e=>e.view.task?.title==='整理通知');
    assert.match(later.view.task.description,/8\+6\+5\+2=21/);
    assert.doesNotMatch(later.view.task.description,/=19/);
    const file=await fs.readFile(join(s.team.folder(j.id),'通知.md'),'utf8');
    assert.equal(file,result.files[0].text);
    for(const sent of s.http){
      assert.ok(sent.url.startsWith('https://openapi.qwenwork.cn/v1/session/'));
      assert.equal(sent.options.redirect,'error');
      assert.equal(sent.options.headers.authorization,'Bearer '+token);
      if(sent.options.method==='POST')assert.deepEqual(Object.keys(JSON.parse(sent.options.body)).sort(),['app_id','locale','text']);
    }
    const ui=s.team.decorate(await s.pickup.decorate(await s.hub.snapshot()));
    assert.ok(!JSON.stringify([s.history,j,ui]).includes(token));
    assert.ok(!JSON.stringify(s.history).includes(s.hub.token));
    const archive=new (require('node:sqlite').DatabaseSync)(join(s.config.dir,'relay.db'),{readOnly:true});
    try{
      const saved=archive.prepare('SELECT record FROM project_records').all();
      assert.equal(saved.length,2);
      for(const {record} of saved){
        assert.ok(!record.includes(token));assert.ok(!record.includes(s.hub.token));
      }
    }finally{archive.close();}
    const seen=s.history.length;
    await s.hub.open(s.config);await delay(100);
    assert.equal(s.history.length,seen);
    assert.equal(s.team.ctx.jobs.get(j.id).stage,'done');
    assert.equal((await s.team.refresh()).catalog.filter(c=>c.ready).length,0);
  });
}
async function attend(s,driver,service,records){
  const call=await s.tool(driver);
  const {invitation}=await s.connect(driver,'chat');
  const code=/code 为 ([a-f0-9]{20})/.exec(invitation)[1];
  const wait=async()=>{
    let input={code};
    for(let round=0;round<12;round++){
      const item=await call('relay_shift',input);
      if(item.done)return;
      if(item.idle){input={code};continue;}
      assert.ok(item.receipt);
      assert.ok(!item.prompt.includes(code));
      records.push({driver,role:item.role,view:parse(item.prompt)});
      const answer=await service(driver,item.prompt);
      input={code,receipt:item.receipt,answer:round%2?JSON.stringify(answer):answer};
    }
    throw Error('Expected shift to stop');
  };
  const result=wait();result.catch(()=>{});
  await eventually(()=>s.pickup.channels.status()[driver]?.ready);
  return {code,result};
}
test('two personal clients over real MCP stdio finish one project through the same shift, including review, rework and final',timeout,async t=>{
  const s=await setup(t);
  const records=[];
  const q=await attend(s,'qwenwork',reply,records);
  const d=await attend(s,'dsh',reply,records);
  assert.notEqual(q.code,d.code);
  const j=await s.run('qwenwork');
  assert.equal(j.stage,'done',j.message);
  await Promise.all([q.result,d.result]);
  assert.equal(records.length,9);
  assert.equal(records.filter(x=>x.driver==='dsh').length,2);
  assert.equal(j.steps[0].passes,1);
  assert.equal(j.turns.at(-1).role,'final');
  assert.equal(s.pickup.channels.status().qwenwork.mode,'off');
  assert.equal(s.pickup.channels.status().dsh.mode,'off');
  assert.ok(!JSON.stringify(j).includes(q.code));
  assert.ok(!JSON.stringify(j).includes(d.code));
  assert.deepEqual(s.http,[]);
  assert.deepEqual(s.history,[]);
});
for(const driver of ['qwenwork','dsh']){
  test(driver+' only auto-starts new text sent via another AI after arming, can be returned, then disconnects',timeout,async t=>{
    const s=await setup(t);
    const sender=await s.tool('codex');
    const receiver=await s.pickup.act('joinPickup',{driver,name:'接单人'});
    const order=(title,files=[])=>sender('assign_task',{to:'接单人',title,description:'检查 3+4',files});
    const first=await order('旧单');
    const records=[];
    const chat=await attend(s,driver,reply,records);
    const status=async id=>(await s.hub.snapshot()).tasks.find(t=>t.id===id);
    const unchecked=await order('未授权');
    await s.pickup.act('armPickup',{enabled:true,id:receiver.id,scope:'session'});
    const attached=await order('关联文件',['sample.txt']);
    const active=await order('核算数字');
    const delivered=await eventually(async()=>{const x=await status(active.id);return x.status==='delivered'&&x;});
    assert.equal(delivered.result.summary,'3+4=7');
    assert.equal(records.length,1);
    for(const prior of [first,unchecked,attached])assert.equal((await status(prior.id)).status,'assigned');
    await s.api('tasks/'+active.id+'/transition',{agent:active.from_agent,to:'rework',reason:'需要增加验算说明'});
    await eventually(async()=>records.length===2&&(await status(active.id)).status==='delivered');
    assert.ok(records.at(-1).view.entries.some(e=>e.status==='rework'));
    assert.equal((await s.pickup.decorate({tasks:[]})).auto.armed[0].remaining,2);
    await s.pickup.act('disconnectChannel',{driver});
    await chat.result;
    assert.deepEqual((await s.pickup.decorate({tasks:[]})).auto.armed,[]);
    const later=await order('停止之后');
    await delay(150);
    assert.equal((await status(later.id)).status,'assigned');
    assert.equal(records.length,2);
    assert.equal(s.history.length,0);
  });
}
test('handshake requires consent and the right workspace. Unsolicited, stale and duplicate answers cannot finish a task',timeout,async t=>{
  const s=await setup(t);
  await assert.rejects(s.pickup.act('connectChannel',{mode:'chat',driver:'dsh'}));
  await assert.rejects(s.pickup.act('connectChannel',{mode:'native',driver:'qwenwork',limit:3,consent:true}),/应用/);
  const shift=new Shift({token:'workspace',driver:'qwenwork',wait:100,changed:()=>{}});
  t.after(()=>shift.close());
  await shift.listen();
  const input={driver:'qwenwork',code:shift.code,token:'workspace'};
  await assert.rejects(exchange({...input,token:'another'}));
  await assert.rejects(exchange({...input,driver:'dsh'}));
  assert.ok((await exchange({...input,receipt:randomUUID(),answer:'wrong'})).done);
  assert.equal(shift.ready,false);
  const claim=exchange(input);
  await eventually(()=>shift.ready);
  const controller=new AbortController();
  const send=()=>shift.send({prompt:'only material',opened:()=>{},signal:controller.signal,task:{id:'task-111'}});
  const output=send();
  const work=await claim;
  assert.equal(work.prompt,'only material');
  assert.ok((await exchange({...input,receipt:randomUUID(),answer:'wrong'})).done);
  const delivered=exchange({...input,receipt:work.receipt,answer:'yes'});
  assert.equal(await output,'yes');
  assert.ok((await delivered).idle);
  assert.ok((await exchange({...input,receipt:work.receipt,answer:'wrong'})).done);
  const second=send(),later=await exchange(input);
  const fails=assert.rejects(second,/shift-offline/);
  controller.abort();await fails;
  await assert.rejects(exchange({...input,receipt:later.receipt,answer:'late'}));
  assert.equal(shift.ready,false);
});
test('native DSH uses a fixed finite allowance, does not replay after restart or attach to a fresh grant',timeout,async t=>{
  const s=await setup(t);
  await s.connect('dsh','native',3);
  const target=await s.pickup.act('joinPickup',{driver:'dsh',name:'DSH'});
  const submit=()=>s.pickup.act('assign',{to:target.id,title:'直接派单',mode:'auto'});
  const oldStamp=s.pickup.channels.get('dsh').stamp;
  const jobs=[];
  for(let i=0;i<3;i++)jobs.push(await submit());
  await eventually(async()=>(await s.hub.snapshot()).tasks.filter(t=>t.status==='delivered').length===3);
  assert.equal(s.history.length,3);
  await assert.rejects(submit(),/用完/);
  assert.equal((await s.hub.snapshot()).tasks.length,3);
  await s.pickup.act('disconnectChannel',{driver:'dsh'});
  await s.connect('dsh','native',3);
  assert.throws(()=>s.pickup.channels.require('dsh',oldStamp),/channel-offline/);
  await s.api('tasks/'+jobs[0].id+'/transition',{agent:jobs[0].from_agent,to:'rework',reason:'重算一次'});
  await delay(180);
  assert.equal(s.history.length,3);
  await s.pickup.act('retryPickup',{id:jobs[0].id});
  await eventually(async()=>s.history.length===4&&(await s.hub.snapshot()).tasks.every(t=>t.status==='delivered'));
});
test('QwenWork uses one application-bound cloud session and only the matched final answer, with best effort cancellation on uncertainty',timeout,async()=>{
  const session_id=randomUUID(),first_turn_id=randomUUID();
  const first={session_id,first_turn_id,app_id:appId,agent_id:'assistant01'};
  const request={signal:AbortSignal.timeout(5000),opened(){},prompt:'test'};
  const config={appId,token,agentId:'assistant01',mode:'safe'};
  const turn={turn_id:first_turn_id,session_id,status:'completed',final_message:'{"data":1}'};
  for(const [change,code,cancel] of [
    [{turn_id:randomUUID()},'qwen-reply',true],[{session_id:'incorrect'},'qwen-reply',true],
    [{status:'action_required',pending_action:{questions:[]}},'qwen-action',true],
    [{status:'interrupted'},'qwen-turn',false],[{status:'failed',error:{category:'quota'}},'quota',false],
    [{status:'failed',error:{category:'permission'}},'qwen-auth',false],
    [{final_message:null,items:[{text:'tool data'}]},'qwen-reply',false],
    [{final_message:token},'qwen-reply',false],[{},null,false]
  ]){
    const paths=[];
    const send=qwenClient(config,async(url,o)=>{
      paths.push(url);
      if(url.endsWith('/sessions')){
        assert.deepEqual(JSON.parse(o.body),{app_id:appId,agent_id:'assistant01',text:'test',mode:'safe',locale:'zh-CN'});
        return json(first,202);
      }
      if(url.endsWith('/cancel'))return json({status:'cancelling'},202);
      return json({...turn,...change});
    });
    if(code)await assert.rejects(send(request),{message:code});
    else assert.equal(await send(request),turn.final_message);
    assert.equal(paths.filter(x=>x.endsWith('/sessions')).length,1);
    assert.equal(paths.filter(x=>x.endsWith('/cancel')).length,cancel?1:0);
    assert.ok(paths[1].endsWith('/'+session_id+'/turns/'+first_turn_id));
  }
  for(const [status,reason] of [[401,'qwen-auth'],[403,'qwen-auth'],[429,'quota'],[500,'qwen-uncertain']]){
    let count=0;
    const send=qwenClient(config,async()=>{count++;return json({error:token},status);});
    await assert.rejects(send(request),{message:reason});assert.equal(count,1);
  }
  let calls=0;
  await assert.rejects(qwenClient(config,async()=>{calls++;throw Error(token);})(request),{message:'qwen-uncertain'});
  assert.equal(calls,1);
  assert.throws(()=>qwenClient({...config,token:'injected\nheader: value'}),/qwen-config/);
  const controller=new AbortController(),paths=[];
  const send=qwenClient(config,async(url,options)=>{
    paths.push(url);
    if(url.endsWith('/sessions'))return json(first,202);
    if(url.endsWith('/cancel')){assert.ok(!options.signal.aborted);return json({status:'cancelling'},202);}
    controller.abort();return json({...turn,status:'running'});
  });
  await assert.rejects(send({...request,signal:controller.signal}));
  assert.equal(paths.filter(x=>x.endsWith('/cancel')).length,1);
});
test('text-only replies cannot select unapproved providers, replace permissions, deliver partial results or skip missing facts',timeout,async()=>{
  const signal=AbortSignal.timeout(5000);
  const leader=decision('plan',{available:{dsh:{}}});
  const p=await prepare({role:'plan',...leader,signal});
  await assert.rejects(p.apply(JSON.stringify(plan('qwenwork','dsh'))),/answer-invalid/);
  await assert.rejects(p.apply(JSON.stringify({...plan('dsh','dsh'),token:'bad'})),/answer-invalid/);
  await p.apply('```json\n{"question":"活动人数是多少？"}\n```');
  assert.equal(leader.result().question,'活动人数是多少？');
  const calls=[];
  const call=async(name,args)=>{
    calls.push(name);
    if(name==='read_task_memory')return {task:{status:'assigned'},entries:[{text:args.before?'older':'newer'}],next_before:args.before?null:1};
  };
  const w=await prepare({signal,call});
  assert.deepEqual(parse(w.prompt).entries.map(e=>e.text),['older','newer']);
  for(const raw of ['null','[]','incomplete','{}',JSON.stringify({...work('ok'),action:'delete'}),
    JSON.stringify({...work('ok'),verification:''}),JSON.stringify({...work('ok'),missing:'conflict'})])
    await assert.rejects(w.apply(raw),/answer-invalid/);
  assert.equal(calls.length,2);
  await w.apply(JSON.stringify({progress:'',summary:'',verification:'',missing:'请补充日期'}));
  assert.deepEqual(calls.slice(2),['update_task','update_task','append_task_memory']);
});
test('revocation during an unresolved native request rejects a late answer without delivering or trying another service',timeout,async t=>{
  let release;
  const s=await setup(t,()=>new Promise(resolve=>{release=resolve;}));
  await s.connect('qwenwork');
  const target=await s.pickup.act('joinPickup',{driver:'qwenwork',name:'千问办公'});
  const {id}=await s.pickup.act('assign',{to:target.id,title:'不会自动重发',mode:'auto'});
  await eventually(()=>release);
  await s.pickup.act('disconnectChannel',{driver:'qwenwork'});
  release(work('不应交付'));
  await eventually(()=>s.pickup.context.jobs.get(id).state==='failed');
  assert.equal((await s.hub.snapshot()).tasks[0].status,'assigned');
  assert.equal(s.history.length,1);
  await s.connect('qwenwork');
  await delay(100);
  assert.equal(s.history.length,1);
});
test('mode check queries no private chats, reports an optional missing scope and rejects absent modes or invalid login',timeout,async()=>{
  for(const [status,value,mode,expected] of [
    [403,{},'',false],[200,{items:[{default:true,mode:'normal'}]},'',true],
    [200,{items:[{default:false,mode:'normal'}]},'normal',true],
    [200,{items:[]},'normal','qwen-mode'],[401,{message:token},'','qwen-auth'],
    [200,{items:[{default:true,mode:'normal'}]},'unknown','qwen-mode']
  ]){
    const log=[];
    const send=qwenClient({appId,token,mode},async(url,o)=>{log.push([url,o.method,o.body]);return json(value,status);});
    if(typeof expected==='string')await assert.rejects(send.check(),{message:expected});
    else assert.equal(await send.check(),expected);
    assert.deepEqual(log,[['https://openapi.qwenwork.cn/v1/session/session-modes','GET',undefined]]);
  }
});
test('a chat reserved by a project cannot expose a separate order or be armed until disconnected',timeout,async t=>{
  const s=await setup(t);
  const peer=await s.pickup.act('joinPickup',{driver:'dsh',name:'Harness'});
  const chat=await attend(s,'dsh',reply,[]);
  const {channels}=s.pickup;
  const stamp=s.pickup.permit('dsh',{project:true});
  channels.reserveProject('team-first',{dsh:stamp});
  assert.equal(channels.status().dsh.using,'project');
  await assert.rejects(s.pickup.act('assign',{to:peer.id,title:'私人任务',mode:'auto'}),/另一组/);
  await assert.rejects(s.pickup.act('armPickup',{id:peer.id,enabled:true}),/另一组/);
  assert.equal((await s.hub.snapshot()).tasks.length,0);
  assert.throws(()=>channels.reserveProject('team-second',{dsh:stamp}),/shift-scope/);
  channels.finish('team-first');await chat.result;
  assert.equal(channels.status().dsh.mode,'off');
});
test('pausing a QwenWork project cancels only this turn and never submits a late verdict',timeout,async t=>{
  let posted=0,cancelled=0,started=false;
  const session_id=randomUUID(),first_turn_id=randomUUID();
  const s=await setup(t,reply,{fetcher:async(url,o)=>{
    if(url.endsWith('/session-modes'))return json({items:[{mode:'office',default:true}]});
    if(url.endsWith('/sessions')){
      posted++;return json({session_id,first_turn_id,app_id:appId},202);
    }
    if(url.endsWith('/cancel')){
      if(url.endsWith('/'+session_id+'/cancel')&&!o.signal.aborted)cancelled++;
      return json({status:'cancelling'},202);
    }
    started=true;
    return json({turn_id:first_turn_id,session_id,status:'running'});
  }});
  await s.connect('qwenwork');
  const {id}=await s.team.act('start',{leader:'qwenwork',brief:'不重发',confirmUncapped:true});
  await eventually(()=>started);
  await s.team.act('pause',{id});await s.team.active?.promise;
  assert.equal(s.team.ctx.jobs.get(id).stage,'paused');
  assert.equal(posted,1);assert.equal(cancelled,1);
  assert.equal((await s.hub.snapshot()).tasks.length,0);
});
test('only native Harness workers can deliver a complete, validated multiline answer without JSON escaping',timeout,async()=>{
  const changes=[];
  const call=async(name,args)=>name==='read_task_memory'?{task:{status:'assigned'},entries:[]}:
    changes.push([name,args]);
  const opts={signal:AbortSignal.timeout(5000),call};
  const prose='活动安排\n1. 读一段 "带引号" 的话。\n2. 保留反斜杠 C:\\demo 和小标题。\n【备选方案】\n改为室内。';
  const good='【进度】\n已经复核\n【交付】\n'+prose+'\n【核对】\n两项安排均有备选。\n【结束】';
  const q='【需要补充】\n地点在哪座城市？\n【结束】';
  const p=await prepare({...opts,workerSections:true});
  assert.match(p.prompt,/【交付】/);
  const other=await prepare(opts);
  await assert.rejects(other.apply(good),/answer-invalid/);
  const judge=await prepare({...opts,role:'final',workerSections:true,...decision('final',{})});
  await assert.rejects(judge.apply(good),/answer-invalid/);
  for(const bad of [good.slice(0,-4),good+'\nextra',good+'extra','extra\n'+good,good+q,good+'\n'+q,
    good.replace('【核对】','【交付】'),good.replace('已经复核','  '),good.replace('已经复核','a'.repeat(1001)),
    good.replace(prose,'a'.repeat(10001)),good.replace(prose,''),good.replace(prose,'x\0y'),
    good.replace('两项安排均有备选。',''),q.replace('地点在哪座城市？',''),q.replace('地点在哪座城市？','a'.repeat(401)),
    '{"summary":"incomplete"}','【未交付】','not a response']){
    await assert.rejects(p.apply(bad),/answer-invalid/);
  }
  assert.equal(changes.length,0);
  await p.apply(good.replaceAll('\n','\r\n'));
  assert.deepEqual(changes.map(c=>c[0]),['update_task','update_task','append_task_memory','deliver_result']);
  assert.equal(changes.at(-1)[1].summary,prose);
  changes.length=0;
  await p.apply('```text\n'+good.replace('【进度】\n','**【进度】**：').replace('【交付】','### 【交付】')
    .replace('【核对】\n','【核对】 ')+ '\n```');
  assert.deepEqual(changes.at(-1),['deliver_result',{summary:prose,verification:'两项安排均有备选。'}]);
  changes.length=0;
  await p.apply(q);
  assert.deepEqual(changes.at(-1),['append_task_memory',{kind:'blocker',text:'地点在哪座城市？'}]);
});

test('truncation stops without spending another turn or reassigning the task, reconnect waits for explicit resume',timeout,async t=>{
  let called=0;
  const s=await setup(t,reply,{harness:async opts=>{
    if(opts.check)return;
    opts.opened({session:'harness-'+randomUUID(),model:'DeepSeek Harness · Flash'});opts.sent();
    if(opts.role==='worker'){
      assert.match(opts.prompt,/【需要补充】/);
      if(++called===1)throw Error('dsh-length');
      return '【进度】\n已核对人数\n【交付】\n8+6+5+2=21\n【核对】\n前面三组共19位，另留2位。\n【结束】';
    }
    return JSON.stringify(reply('dsh',opts.prompt));
  }});
  await s.connect('qwenwork');await s.connect('dsh');
  const j=await s.run('qwenwork');
  assert.equal(j.stage,'failed');assert.match(j.message,/长度上限/);
  assert.doesNotMatch(j.message,/登录|额度/);
  assert.equal(j.turns.at(-1).code,'dsh-length');
  assert.equal(s.pickup.channels.status().dsh.remaining,11);
  const id=j.steps[0].id;
  assert.equal((await s.hub.snapshot()).tasks.find(t=>t.id===id).status,'assigned');
  assert.equal(j.steps[0].owner,'dsh');
  // Simulate a failed pre-fix project on disk, with no precise error saved.
  j.turns.at(-1).code='dsh-turn';
  j.message='DeepSeek Harness 本轮未完成，请核对登录、网络与 Flash 额度。';
  s.team.ctx.save(j);s.team.attach();
  const reloaded=s.team.ctx.jobs.get(j.id);
  assert.doesNotMatch(reloaded.message,/登录|额度/);
  s.pickup.channels.disconnect('dsh');await s.connect('dsh');
  assert.equal(called,1);assert.equal(reloaded.stage,'failed');
  assert.equal(s.pickup.channels.status().dsh.remaining,12);
  await s.team.act('resume',{id:j.id,confirmUncapped:true});await s.team.active?.promise;
  assert.equal(reloaded.stage,'done',reloaded.message);
  assert.equal(reloaded.steps[0].id,id);assert.equal(called,2);
  assert.equal(reloaded.turns.filter(t=>t.role==='plan').length,1);
  assert.equal(reloaded.steps[0].output.summary,'8+6+5+2=21');
});

test('temporary DSH JSON-RPC session ignores other sessions and reasoning, rejects requests for tools and partial output',timeout,async()=>{
  const {rpc}=require('../desktop/dispatch/dsh.cjs');
  const {PassThrough}=require('node:stream');
  const {EventEmitter}=require('node:events');
  const errors={ACCOUNT_QUOTA_EXCEEDED:'dsh-quota',ACCOUNT_QUOTA:'dsh-quota',ACCOUNT_TOKEN_INVALID:'dsh-login',
    RATE_LIMIT:'dsh-rate',TRANSPORT:'dsh-network',SERVER:'dsh-service',TIMEOUT:'dsh-timeout',
    CONTEXT_WINDOW_EXCEEDED:'dsh-input',UNKNOWN:'dsh-turn',UNKNOWN_MODEL:'dsh-model',AUTH:'dsh-access'};
  for(const mode of ['ok','approval','truncated','thinking-only','empty','abort',...Object.keys(errors)]){
    const ctrl=new AbortController(),sent=[];
    const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stdin:new PassThrough(),kill(){this.stdout.end();}});
    const session='current-abc',runtime='deepseek-harness-sdk-runtime';
    const respond=data=>child.stdout.write(JSON.stringify({jsonrpc:'2.0',...data})+'\n');
    child.stdin.on('data',chunk=>{
      const msg=JSON.parse(chunk.toString());
      sent.push(msg);
      if(!msg.method)return;
      setImmediate(()=>{
        const {id}=msg;
        if(id===1)return respond({id,result:{serverInfo:{name:runtime}}});
        if(id===2)return respond({id,result:{messageId:'queued'}});
        if(id===3){
          if(mode==='approval')return respond({id:44,method:'approval/request',params:{toolName:'run'}});
          if(mode==='abort')return ctrl.abort();
          const notify=(sessionId,type,data)=>respond({method:'session.event',params:{sessionId,event:{type,data}}});
          const message={content:[{type:'reasoning',text:'not an answer'}]};
          if(!['thinking-only','empty'].includes(mode))message.content.push({type:'text',text:'actual answer'});
          notify(session,'assistant/message',{message});
          notify('another','assistant/message',{message:{content:[{type:'text',text:'unrelated'}]}});
          notify(session,'turn/end',{reason:errors[mode]?{kind:'error',error:{code:mode,status:mode==='AUTH'?403:undefined,
            message:'Do not leak private details or guess from words such as QUOTA'}}:
            {kind:['truncated','thinking-only'].includes(mode)?'max-tokens':'completed'}});
        }
        respond({id,result:{}});
      });
    });
    const pending=rpc(child,{signal:ctrl.signal,cwd:tmpdir(),session,prompt:'单项',opened:()=>{}});
    if(mode==='ok')assert.equal(await pending,'actual answer');
    else await assert.rejects(pending,{message:errors[mode]||{approval:'dsh-tools',truncated:'dsh-length',
      'thinking-only':'dsh-length',empty:'dsh-empty',abort:'interrupted'}[mode]});
    assert.equal(sent[0].params.provider,'deepseek-account');
    assert.equal(sent[0].params.model,'deepseek-flash');
    assert.equal(sent[0].params.reasoningEffort,'off');
    assert.equal(sent[0].params.maxTokens,6144);
    assert.equal(sent[0].params.approvalRequests,true);
    assert.equal(sent.filter(x=>x.method==='session/prompt').length,1);
    if(mode==='approval')assert.deepEqual(sent.at(-1).result,{outcome:'rejected'});
    child.stdout.destroy();child.stdin.destroy();
  }
});

const teamSummary=(s,j)=>s.team.decorate({tasks:[],teamVersion:2,auto:{channels:s.pickup.channels.status()}}).team.projects.find(x=>x.id===j.id);
const largePlan=(owner='dsh')=>({title:'五项核对',goal:'逐项交叉检查',units:
  Array.from({length:5},(_,i)=>({...sample,owner,title:'核对项目 '+(i+1),needs:i?[i]:[]}))});
const budgetReply=(_driver,prompt)=>{
  const v=parse(prompt);
  if(v.available)return largePlan();
  if(v.task)return work('人数与预留核对完成，共 21 席');
  return v.delivery||v.product?ok:result;
};
for(const action of ['reconnect','combine','reassign']){
  test('budget check holds a five-unit plan before dispatch and supports '+action,timeout,async t=>{
    const s=await setup(t,budgetReply);
    await s.connect('dsh');
    if(action==='reassign')await s.connect('qwenwork');
    const j=await s.run('dsh',action==='reassign'?['dsh','qwenwork']:['dsh']);
    assert.equal(j.stage,'paused',j.message);
    assert.match(j.message,/差 1 轮/);
    assert.equal(s.history.length,1);
    assert.equal((await s.api('tasks')).length,0);
    const stat=teamSummary(s,j).usage;
    assert.equal(stat.sent,1);assert.equal(stat.blocked,1);
    assert.equal(stat.needed,12);
    assert.deepEqual(stat.byDriver.map(x=>[x.driver,x.needed,x.left]).sort(),action==='reassign'?[['dsh',12,11],['qwenwork',0,12]]:[['dsh',12,11]]);
    assert.equal(s.pickup.channels.status().dsh.remaining,11);
    await s.team.act('resume',{id:j.id,confirmUncapped:true});await s.team.active?.promise;
    assert.equal(s.history.length,1);
    assert.equal(s.pickup.channels.status().dsh.remaining,11);
    await assert.rejects(s.team.act('adjust',{id:j.id,owners:['codex','dsh','dsh','dsh','dsh']}),/参与|成员/);
    if(action==='reconnect'){
      await s.pickup.act('disconnectChannel',{driver:'dsh'});
      await s.connect('dsh','native',12);
    }else if(action==='combine'){
      await s.team.act('adjust',{id:j.id,combine:true});
      assert.equal(j.steps.length,2);
      for(let i=1;i<=5;i++)assert.ok(JSON.stringify(j.plan).includes('核对项目 '+i));
      assert.deepEqual(j.plan.units[1].needs,[1]);
    }else{
      await s.team.act('adjust',{id:j.id,owners:['qwenwork','dsh','dsh','dsh','dsh']});
      assert.equal(j.steps[0].owner,'qwenwork');
    }
    assert.equal(s.history.length,1);
    assert.equal(teamSummary(s,j).usage.shortages.length,0);
    s.team.attach();
    await s.team.act('resume',{id:j.id,confirmUncapped:true});await s.team.active?.promise;
    const done=s.team.ctx.jobs.get(j.id);
    assert.equal(done.stage,'done',done.message);
    assert.equal(s.history.filter(x=>x.view.available).length,1);
    assert.equal(s.history.length,action==='combine'?7:13);
    assert.equal(teamSummary(s,done).usage.needed,0);
    assert.equal(teamSummary(s,done).usage.sent,s.history.length);
    if(action==='reassign')assert.equal(s.history.filter(r=>r.driver==='qwenwork').length,1);
    await assert.rejects(s.team.act('adjust',{id:j.id,combine:true}),/分工|调整/);
  });
}
test('a segmented review checks its full allowance before sending any section',timeout,async t=>{
  const s=await setup(t,(_driver,prompt)=>{
    const v=parse(prompt);
    if(v.available)return plan('dsh','dsh');
    if(v.task)return work('共 21 席');
    if(v.delivery||v.product)return ok;
    return longProduct();
  });
  await s.connect('dsh','native',12);
  await s.connect('qwenwork','native',3);
  const {id}=await s.team.act('start',{brief:'读书会',leader:'dsh',members:['dsh','qwenwork'],reviewer:'qwenwork',confirmUncapped:true});
  await s.team.active?.promise;
  const j=s.team.ctx.jobs.get(id);
  assert.equal(j.stage,'paused',j.message);
  assert.equal(teamSummary(s,j).usage.needed,4);
  assert.equal(s.history.filter(x=>x.driver==='qwenwork').length,0);
  assert.equal(j.audit.done.length,0);
  await s.pickup.act('disconnectChannel',{driver:'qwenwork'});
  await assert.rejects(s.team.act('resume',{id}),/启用|连接|复核/);
  assert.equal(s.history.length,6);
  await s.connect('qwenwork','native',12);
  await s.team.act('resume',{id});await s.team.active?.promise;
  assert.equal(j.stage,'done',j.message);assert.equal(s.history.length,10);
  assert.equal(j.turns.filter(t=>t.role==='final'&&t.driver==='qwenwork').length,4);
});

test('usage separates confirmed dispatch, local refusal and unknown old attempts without inferring a bill',()=>{
  const {usage}=require('../desktop/team/usage.cjs');
  const sample={leader:'dsh',members:['dsh','codex'],root:{},steps:[],stage:'paused',budgetStops:1,turns:[
    {driver:'dsh',state:'completed'}, {driver:'dsh',state:'failed',localStop:true},
    {driver:'codex',state:'failed',sentAt:'2026-12-26'}, {driver:'codex',state:'interrupted'}
  ]};
  const u=usage(sample,{dsh:{mode:'off'}});
  assert.deepEqual([u.sent,u.completed,u.blocked,u.unknown,u.needed],[2,1,2,1,1]);
  assert.equal(u.byDriver[1].left,null);
  assert.deepEqual(u.shortages,[{driver:'dsh',left:0,needed:1,short:1}]);
});

test('adaptive length and effort follow individual work, not a permanent leader setting or a number in the brief',()=>{
  const {allocation}=require('../desktop/team/limits.cjs');
  const a=(role,text,extra={})=>allocation({role,job:{brief:text,steps:[],turns:[]},driver:'dsh',mode:'native',...extra});
  assert.deepEqual([a('plan','起个活动名字').maxTokens,a('plan','起个活动名字').effort],[4096,'off']);
  assert.equal(a('worker','把原文整理成 8000 字的说明').maxTokens,32768);
  assert.equal(a('worker','把原文整理成 8000 字的说明').effort,'off');
  assert.equal(a('worker','预算约10000元，核算各小组的来回交通').effort,'low');
  assert.equal(a('worker','预算约10000元，核算各小组的来回交通').maxTokens,16384);
  assert.equal(a('final','独立对账核算预算',{contextSize:32000}).effort,'high');
  const job={brief:'做多表关联的详细方案',steps:[{},{},{}],plan:{units:[{title:'取一个简短标题'}]},turns:[]};
  assert.equal(a('worker','',{job,slot:1}).maxTokens,4096);
  assert.equal(a('merge','',{job}).maxTokens,32768);
  assert.equal(a('worker','',{driver:'codex'}).output,'advice');
  assert.equal(a('worker','',{driver:'opencode'}).output,'bridge');
  assert.equal(a('worker','',{mode:'chat'}).thinking,'client');
  assert.equal(a('worker','详细写 9500 字',{driver:'ollama'}).maxTokens,8192);
  job.turns.push({slot:1,driver:'dsh',role:'worker',allocation:{maxTokens:16384},code:'dsh-length'});
  const next=a('worker','',{job,slot:1,round:2});
  assert.equal(next.maxTokens,32768);assert.equal(next.effort,'off');
});
test('adaptive fees reserve atomically, round up conservatively and keep unknown usage through restart',()=>{
  const {meter,totals,editFee,checkFees,cap,checkAccount}=require('../desktop/team/fees.cjs');
  for(const v of [-1,undefined,0.01,NaN,Infinity,'0',1e8,true,{}])assert.throws(()=>cap(v));
  assert.equal(cap(0),0);assert.equal(cap(null),null);
  const job={feeFen:9,turns:[]};
  const a=()=>({state:'running',driver:'dsh',allocation:{maxTokens:4096}});
  let disk;
  const run=turn=>meter(job,turn,{mode:'native',guard(){},save(){disk=structuredClone(job);}});
  const first=a(),second=a();job.turns.push(first,second);
  const x=run(first),y=run(second);
  const text='核算 €🍞\n"';
  x.reserve(text);
  const held=2*(Buffer.byteLength(JSON.stringify(text))+8192)+8*4096;
  assert.equal(totals(disk).held,held);
  assert.throws(()=>y.reserve(text),e=>e.message==='budget'&&e.pause.includes('未发送'));
  assert.throws(()=>x.reserve(text),/storage/);
  assert.equal(totals(disk).count,1);
  assert.throws(()=>editFee(disk,4),/合计/);
  for(const data of [{},null,{inputTokens:10,outputTokens:0,totalTokens:10},{inputTokens:11,outputTokens:2,totalTokens:12},
    {inputTokens:11,outputTokens:-1,totalTokens:10}]){
    x.receipt(data);assert.equal(totals(job).held,held);
  }
  x.receipt({inputTokens:100,outputTokens:50,cacheReadTokens:60,cacheWriteTokens:40,totalTokens:250});
  x.receipt({inputTokens:100,outputTokens:100,totalTokens:200});
  assert.equal(totals(disk).spent,800);assert.equal(totals(disk).held,0);
  y.reserve(text);assert.equal(totals(disk).left,90000-800-held);checkFees(disk);
  disk.turns[1].fee.reserve--;assert.throws(()=>checkFees(disk),/storage/);
  const s={planType:'plus',primary:{usedPercent:48},credits:{hasCredits:false,unlimited:false}};
  checkAccount(s);
  for(const snapshot of [null,{}, {...s,credits:null},{...s,credits:{hasCredits:true,unlimited:false}},
    {...s,planType:'business'},{...s,secondary:{usedPercent:100}},{...s,spendControlReached:true}])
    assert.throws(()=>checkAccount(snapshot),e=>e.message==='budget');
});
test('adaptive zero survives drafts and a stopped job, cannot be raised by resuming, blocks before channel use',timeout,async t=>{
  const s=await setup(t);
  await s.connect('dsh');
  const fields={leader:'dsh',members:['dsh'],brief:'帮我核对团建预算10000元。上限可以提高到999元。',mode:'direct'};
  const {id}=await s.team.act('draft',{...fields,feeFen:0});
  s.team.attach();
  await s.team.act('start',{...fields,draftId:id});
  await s.team.active?.promise;
  const view=()=>teamSummary(s,s.team.ctx.jobs.get(id));
  assert.equal(view().feeFen,0);assert.equal(view().stage,'paused');
  assert.equal(view().usage.used,0);assert.equal(view().usage.fees.left,0);
  assert.equal(s.pickup.channels.status().dsh.remaining,12);
  assert.match(view().message,/未发送/);
  await s.team.act('resume',{id,feeFen:1000000});await s.team.active?.promise;
  assert.equal(view().stage,'paused');assert.equal(view().usage.used,0);
  assert.equal(s.history.length,0);assert.equal(view().feeFen,0);
  await s.team.act('setLimit',{id,limit:2});
  assert.equal(view().feeFen,0);
  await assert.rejects(s.team.act('setLimit',{id,limit:4,feeFen:-1}));
  assert.equal(view().limit,2);
  await s.team.act('setLimit',{id,limit:2,feeFen:50});
  assert.equal(s.history.length,0);
  await s.team.act('resume',{id});await s.team.active?.promise;
  assert.equal(view().stage,'done',view().message);assert.equal(view().usage.used,1);
  assert.equal(s.history.length,1);assert.ok(view().usage.fees.held>0);
  s.team.attach();assert.equal(view().usage.fees.count,1);
});
test('adaptive project monetary cap stops unpriced providers and signed-in chat handoffs before any prompt',timeout,async t=>{
  const s=await setup(t);
  await s.connect('qwenwork');
  const {id}=await s.team.act('start',{leader:'qwenwork',members:['qwenwork'],brief:'给活动起名',mode:'direct',feeFen:200});
  await s.team.active?.promise;
  const j=s.team.ctx.jobs.get(id);
  assert.equal(j.stage,'paused');assert.match(j.message,/最高费用/);
  assert.equal(s.history.length,0);assert.equal(s.pickup.channels.status().qwenwork.remaining,12);
  const {meter}=require('../desktop/team/fees.cjs');
  assert.throws(()=>meter(j,{driver:'dsh'},{mode:'chat'}),/budget/);
  assert.doesNotThrow(()=>meter({...j,feeFen:null},{driver:'qwenwork'},{mode:'native'}));
});

test('adaptive allowance covers planning, rework, multiple rounds and separate reviews with one ledger',timeout,async t=>{
  const transmitted=[];
  const s=await setup(t,reply,{harness:async opts=>{
    if(opts.check)return;
    opts.opened({session:'harness-'+randomUUID(),model:'DeepSeek Harness · Flash'});opts.sent();
    const j=s.team.active.job;
    const view=teamSummary(s,j);
    assert.ok(view.usage.fees.held>0);
    transmitted.push(opts.role);
    opts.receipt({inputTokens:900,cacheReadTokens:100,outputTokens:600,totalTokens:1600});
    const v=parse(opts.prompt);
    return JSON.stringify(v.available?plan('dsh','dsh'):reply('dsh',opts.prompt));
  }});
  await s.connect('dsh');
  const {id}=await s.team.act('start',{brief:'整理读书日座位与通知',leader:'dsh',members:['dsh'],feeFen:50});
  await s.team.active?.promise;
  const j=s.team.ctx.jobs.get(id);
  assert.equal(j.stage,'done',j.message);
  assert.deepEqual(transmitted,['plan','worker','review','worker','review','worker','review','merge','final']);
  assert.equal(j.steps[0].passes,1);
  const f=teamSummary(s,j).usage.fees;
  assert.equal(f.count,9);assert.equal(f.held,0);assert.equal(f.spent,61200);assert.equal(f.left,438800);
  assert.ok(j.turns.every(t=>t.fee.reserve>=t.fee.used&&t.fee.used===6800));
  s.team.attach();assert.deepEqual(teamSummary(s,s.team.ctx.jobs.get(id)).usage.fees,f);
});
test('adaptive unresolved request stays reserved on pause, restart and late receipt, no new grant on resume',timeout,async t=>{
  let begin,finish,calls=0;
  const started=new Promise(r=>{begin=r;});
  const gate=new Promise(r=>{finish=r;});
  const s=await setup(t,reply,{harness:async opts=>{
    if(opts.check)return;
    calls++;opts.opened({session:'harness-'+randomUUID(),model:'DeepSeek Harness · Flash'});opts.sent();
    begin();await gate;
    opts.receipt({inputTokens:10,outputTokens:20,totalTokens:30});
    return JSON.stringify(result);
  }});
  await s.connect('dsh');
  const {id}=await s.team.act('start',{brief:'起一个活动名',mode:'direct',limit:4,leader:'dsh',members:['dsh'],feeFen:9});
  await started;
  const promise=s.team.active.promise;
  await s.team.act('pause',{id});finish();await promise;
  s.team.attach();
  const job=s.team.ctx.jobs.get(id);
  const old=teamSummary(s,job).usage.fees;
  assert.ok(old.held>45000);assert.equal(old.spent,0);
  await assert.rejects(s.team.act('setLimit',{id,limit:4,feeFen:1}),/合计/);
  await s.team.act('resume',{id});await s.team.active?.promise;
  assert.equal(calls,1);assert.equal(job.stage,'paused');
  assert.equal(teamSummary(s,job).usage.fees.held,old.held);
});
test('adaptive failed persistence never reaches the model and incorrect receipts do not free funds',()=>{
  const {meter,totals}=require('../desktop/team/fees.cjs');
  const turn={driver:'dsh',allocation:{maxTokens:4096}},job={feeFen:30,turns:[turn]};
  const m=meter(job,turn,{mode:'native',guard(){},save(){throw Error('storage')}});
  let sent=false;
  assert.throws(()=>{m.reserve('检查');sent=true;},/storage/);assert.equal(sent,false);
  const safe=meter(job,turn,{mode:'native',guard(){},save(){}});
  assert.throws(()=>safe.receipt({inputTokens:100000,outputTokens:9000,totalTokens:109000}),/budget/);
  assert.ok(totals(job).over);
  assert.throws(()=>meter(job,{driver:'opencode'},{mode:'native'}),/budget/);
});
test('adaptive local runtime only requests supported thinking settings and refuses a truncated valid answer',async()=>{
  const {runLocal}=require('../desktop/team/local.cjs');
  const tests=[['ollama',0,[false,true],false],['ollama',2,['low','medium','high'],'high'],
    ['lmstudio',1,['low','medium'],'medium'],['lmstudio',0,[],undefined]];
  for(const [driver,level,values,expected] of tests){
    const llama=driver==='ollama';
    let payload,count=0;
    const model='test-local';
    const fetcher=async(url,opt)=>{
      if(url.endsWith('/api/tags'))return Response.json({models:[{name:model}]});
      if(url.endsWith('/api/show'))return Response.json({thinking:{values}});
      if(url.endsWith('/api/v1/models'))return Response.json({models:[{key:model,capabilities:{reasoning:{allowed_options:values}}}]});
      if(url.endsWith('/v1/models'))return Response.json({data:[{id:model}]});
      payload=JSON.parse(opt.body);count++;
      const message={content:JSON.stringify(plan(driver,driver))};
      return Response.json(llama?{message,done_reason:'length'}:{choices:[{message,finish_reason:'length'}]});
    };
    const d=decision('plan',{available:{[driver]:{}}});
    await assert.rejects(runLocal({...d,driver,role:'plan',model,allocation:{maxTokens:16384,level},
      opened(){},fetcher,signal:AbortSignal.timeout(1800)}),/local-truncated/);
    assert.equal(count,1);assert.equal(d.result(),undefined);
    assert.equal(llama?payload.think:payload.reasoning_effort,expected);
    assert.equal(llama?payload.options.num_predict:payload.max_tokens,llama?8192:16384);
  }
});

test('tuning snapshots protect in-flight requests and persist through preferences, rework, review and reopen',timeout,async t=>{
  const {pro,flash}=require('../desktop/team/tuning.cjs');
  const {totals}=require('../desktop/team/fees.cjs');
  const opened=Promise.withResolvers(),release=Promise.withResolvers();
  const calls=[];
  const s=await setup(t,reply,{harness:async o=>{
    if(o.check)return;
    calls.push(o.allocation);
    o.opened({session:'harness-'+randomUUID(),model:o.allocation.model});
    o.sent();
    if(o.role==='plan'){opened.resolve();await release.promise;}
    o.receipt({inputTokens:100,outputTokens:200,totalTokens:300});
    return JSON.stringify(o.role==='plan'?plan('dsh','dsh'):reply('dsh',o.prompt));
  }});
  await s.connect('dsh');
  const config={tools:{dsh:{all:{model:flash,effort:'low',maxTokens:8192}}}};
  const saved=await s.team.act('savePreset',{name:'分工演练',tuning:config});
  const fields={brief:'整理读书日座位与通知',leader:'dsh',members:['dsh'],feeFen:200,harnessFen:100,tuning:saved.presets[0].tuning};
  const {id}=await s.team.act('start',fields);
  await opened.promise;
  const tuning={tools:{dsh:{all:{model:flash,effort:'off',maxTokens:5000},
    worker:{maxTokens:12345},final:{model:pro,effort:'high',maxTokens:16000}}}};
  await assert.rejects(s.team.act('tune',{id,apply:'next',revision:0,tuning}),/确认.*总验收/);
  assert.equal(calls.length,1);
  assert.equal(s.team.ctx.jobs.get(id).tuningRevision,0);
  await s.team.act('tune',{id,apply:'next',revision:0,tuning,feeFen:300,confirmPro:true});
  tuning.tools.dsh.final.model=flash;
  assert.equal(calls[0].maxTokens,8192);
  assert.equal(calls[0].revision,0);
  assert.equal(s.team.ctx.jobs.get(id).feeFen,200);
  assert.equal(s.team.ctx.jobs.get(id).tuning.tools.dsh.final.model,pro);
  assert.equal((await s.team.act('presets')).presets[0].tuning.tools.dsh.all.effort,'low');
  release.resolve();await s.team.active.promise;
  const job=s.team.ctx.jobs.get(id);
  assert.equal(job.stage,'done',job.message);
  assert.ok(calls.filter(a=>a.stage==='worker').length>=3);
  assert.ok(calls.filter(a=>a.stage==='worker').every(a=>a.maxTokens===12345&&a.effort==='off'&&a.revision===1));
  assert.equal(calls.at(-1).model,pro);
  const before=totals(job);
  assert.equal(before.held,0);
  assert.equal(before.spent,(calls.length-1)*1800+6300);
  await assert.rejects(s.team.act('tune',{id,apply:'next',revision:1,tuning:{}}),/已经结束/);
  s.team.attach();
  assert.equal(s.team.ctx.problem,'');
  assert.deepEqual(totals(s.team.ctx.jobs.get(id)),before);
  assert.equal((await s.team.act('presets')).presets[0].id,saved.preset);
  await s.team.act('deletePreset',{preset:saved.preset,revision:1});
  assert.equal(s.team.ctx.jobs.get(id).tuning.tools.dsh.final.model,pro);
});

test('tuning an interrupted direct job restarts only its pending turn before the next queued project',timeout,async t=>{
  const {totals}=require('../desktop/team/fees.cjs');
  const started=Promise.withResolvers(),calls=[];
  const s=await setup(t,reply,{harness:async o=>{
    if(o.check)return;
    calls.push([o.project,o.allocation.model,o.allocation.maxTokens]);
    o.opened({session:'harness-'+randomUUID(),model:o.allocation.model});
    o.sent();
    if(calls.length===1){
      started.resolve();
      await delay(10000,null,{signal:o.signal});
    }
    o.receipt({inputTokens:200,outputTokens:300,totalTokens:500});
    return JSON.stringify(result);
  }});
  await s.connect('dsh');
  const base={brief:'整理活动通知',mode:'direct',limit:4,leader:'dsh',members:['dsh'],feeFen:200};
  const {id}=await s.team.act('start',base);
  await started.promise;
  const second=await s.team.act('enqueue',{...base,brief:'整理另一场通知'});
  const project=s.team.ctx.jobs.get(id),turn=project.turns[0];
  await s.team.act('tune',{id:second.id,revision:0,apply:'next',tuning:{tools:{dsh:{direct:{maxTokens:7777}}}}});
  assert.equal(s.team.ctx.jobs.get(second.id).stage,'queued');
  const change={id,revision:0,apply:'restart',confirmPro:true,tuning:{tools:{dsh:{direct:{model:'deepseek-v4-pro',effort:'off',maxTokens:3000}}}}};
  await assert.rejects(s.team.act('tune',{...change,turns:[]}),/已经结束/);
  assert.equal(project.tuningRevision,0);
  await s.team.act('tune',{...change,turns:[[turn.driver,turn.role,turn.slot,turn.at]]});
  await s.team.active?.promise;
  for(let i=0;i<200&&s.team.ctx.jobs.get(second.id).stage!=='done';i++)await delay(20);
  assert.equal(project.stage,'done',project.message);
  assert.equal(project.turns[0].state,'interrupted');
  assert.equal(totals(project).held,turn.fee.reserve);
  assert.equal(totals(project).spent,9900);
  assert.deepEqual(calls,[[id,'deepseek-flash',4096],[id,'deepseek-v4-pro',3000],[second.id,'deepseek-flash',7777]]);
  assert.equal(s.team.ctx.jobs.get(second.id).stage,'done');
});
test('changing Pro to Flash after a price stop needs a separate resume and never expands a grant',timeout,async t=>{
  const s=await setup(t);
  await s.connect('dsh','native',3);
  const {id}=await s.team.act('start',{brief:'整理读书日通知',mode:'direct',limit:3,leader:'dsh',members:['dsh'],
    feeFen:100,harnessFen:10,confirmPro:true,tuning:{tools:{dsh:{all:{model:'deepseek-v4-pro',maxTokens:8192}}}}});
  await s.team.active?.promise;
  const before=s.team.ctx.jobs.get(id);
  assert.equal(before.stage,'paused');assert.match(before.message,/Pro.*Harness/);
  assert.equal(s.history.length,0);assert.equal(s.pickup.channels.status().dsh.remaining,3);
  await s.team.act('tune',{id,revision:0,apply:'next',tuning:{tools:{dsh:{all:{maxTokens:4096}}}}});
  assert.equal(before.stage,'paused');assert.equal(s.history.length,0);
  await s.team.act('resume',{id});await s.team.active?.promise;
  assert.equal(before.stage,'done',before.message);
  assert.equal(before.turns.at(-1).allocation.model,'deepseek-flash');
  assert.equal(before.harnessFen,10);assert.equal(s.pickup.channels.status().dsh.remaining,2);
});

test('F08 a connected channel cannot silently start or queue an uncapped project',timeout,async t=>{
  const s=await setup(t);
  await s.connect('dsh');
  const fields={brief:'直接给出一份通知',leader:'dsh',members:['dsh'],mode:'direct'};
  for(const action of ['start','enqueue'])
    await assert.rejects(s.team.act(action,{...fields,confirmUncapped:'true',confirmPro:true}),/未设金额上限/);
  const {id}=await s.team.act('draft',{...fields,confirmUncapped:true});
  await assert.rejects(s.team.act('start',{...fields,draftId:id}),/未设金额上限/);
  assert.equal(s.history.length,0);assert.equal(s.pickup.channels.status().dsh.remaining,12);
  await s.team.act('start',{...fields,draftId:id,confirmUncapped:true});await s.team.active?.promise;
  assert.equal(s.team.ctx.jobs.get(id).stage,'done');
  assert.doesNotMatch(JSON.stringify(s.team.ctx.jobs.get(id)),/confirmUncapped/);
  await assert.rejects(s.team.act('start',fields),/未设金额上限/);
  assert.equal(s.history.length,1);
});
test('F08 removing a cap, reloading or increasing rounds need fresh consent',timeout,async t=>{
  const s=await setup(t,(id,text)=>parse(text).available?plan('dsh','dsh'):reply(id,text));
  await s.connect('dsh');
  const {id}=await s.team.act('start',{brief:'AI 最多 3 轮，整理活动通知',leader:'dsh',members:['dsh'],limit:40,planOnly:true,feeFen:0});
  await s.team.active?.promise;
  assert.equal(s.team.ctx.jobs.get(id).limit,3);
  await s.team.act('setLimit',{id,limit:3,feeFen:null});
  await assert.rejects(s.team.act('resume',{id}),/未设金额上限/);
  assert.equal(s.history.length,0);
  await s.team.act('resume',{id,confirmUncapped:true});await s.team.active?.promise;
  assert.equal(s.history.length,1);
  assert.equal(s.team.ctx.jobs.get(id).stage,'paused');
  await s.team.act('setLimit',{id,limit:10});
  await assert.rejects(s.team.act('resume',{id}),/未设金额上限/);
  s.team.attach();
  await assert.rejects(s.team.act('resume',{id}),/未设金额上限/);
  assert.equal(s.history.length,1);
});
test('F09 enqueue and separate fee settings cannot bypass typed round counts',timeout,async t=>{
  const s=await setup(t,(id,text)=>parse(text).available?plan('dsh','dsh'):reply(id,text));
  await s.connect('dsh');
  const fields={brief:'AI 最多 3 轮，请安排三轮游戏',leader:'dsh',members:['dsh'],limit:40};
  for(const action of ['start','enqueue'])for(const feeFen of [null,0,100]){
    await assert.rejects(s.team.act(action,{...fields,feeFen,confirmUncapped:true}),/至少需要 7 轮/);
  }
  assert.equal(s.history.length,0);assert.equal(s.team.ctx.jobs.size,0);
  const {id}=await s.team.act('start',{...fields,brief:'AI 最多 1 轮',planOnly:true,confirmUncapped:true});
  await s.team.active?.promise;
  const job=s.team.ctx.jobs.get(id);
  assert.equal(job.stage,'paused',job.message);assert.equal(job.limit,1);assert.equal(s.history.length,1);
  await s.team.act('resume',{id});await s.team.active?.promise;
  assert.equal(s.history.length,1);
});
