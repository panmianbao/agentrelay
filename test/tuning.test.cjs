'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {PassThrough}=require('node:stream');
const {createInterface}=require('node:readline');
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises');
const desktop=process.env.RELAY_APP||resolve(__dirname,'../desktop');
const {normalize,forProject,selected,pro,flash,editPreset,presets}=require(join(desktop,'team/tuning.cjs'));
const {allocation,guidance}=require(join(desktop,'team/limits.cjs'));
const {checkFees,totals,meter,inputBound}=require(join(desktop,'team/fees.cjs'));
const {runCodex}=require(join(desktop,'dispatch/codex.cjs'));
const {runOpenCode}=require(join(desktop,'dispatch/opencode.cjs'));
const {runLocal}=require(join(desktop,'team/local.cjs'));
const {configure}=require(join(desktop,'team/configure.cjs'));
const opts={driver:'dsh',role:'worker',mode:'native'};
const empty={preference:'auto',tools:{}};
const model=(rule,stage='all')=>normalize({tools:{dsh:{[stage]:rule}}});
async function folder(t){
  const dir=await fs.mkdtemp(join(tmpdir(),'agentrelay model rules '));
  t.after(()=>fs.rm(dir,{force:true,recursive:true,maxRetries:4}));
  return dir;
}
test('unchanged automatic profile, preference, field inheritance and explicit stage reset',()=>{
  const job={mode:'team',brief:'简单改写',turns:[]};
  assert.deepEqual(allocation({...opts,job}),allocation({...opts,job:{...job,tuning:empty}}));
  const base=allocation({...opts,job});
  assert.equal(base.model,flash);assert.equal(base.effort,'off');
  const quality=allocation({...opts,job:{...job,tuning:{preference:'quality'}}});
  assert.equal(quality.model,flash);assert.ok(quality.maxTokens>base.maxTokens);
  job.tuning=normalize({preference:'economy',tools:{dsh:{all:{model:pro,effort:'max',maxTokens:15777},
    worker:{effort:'low'},merge:{model:'auto',maxTokens:0,effort:'auto'},direct:{maxTokens:1024}}}});
  const calc=(role,mode='team')=>allocation({...opts,role,job:{...job,mode}});
  assert.deepEqual([calc('worker').model,calc('worker').effort,calc('worker').maxTokens],[pro,'low',15777]);
  assert.equal(calc('review').effort,'max');
  assert.equal(calc('merge').model,flash);assert.equal(calc('merge').manualLimit,false);
  assert.equal(calc('merge','direct').maxTokens,1024);
  assert.equal(calc('merge','direct').stage,'direct');
  const reset=model({model:'auto',effort:'auto',maxTokens:0});
  assert.deepEqual(reset,empty);
  assert.deepEqual(forProject(job.tuning,['codex']).tools,{});
  job.turns=[{role:'worker',driver:'dsh',slot:0,code:'dsh-length',allocation:{maxTokens:32768}}];
  assert.equal(calc('worker').maxTokens,15777);
  assert.equal(calc('worker').effort,'low');
  job.tuning=normalize({preference:'economy'});
  job.turns[0].allocation.maxTokens=14001;
  assert.equal(calc('worker').maxTokens,16384);
});
test('manual settings only accept intended fields, models and bounded integers',()=>{
  for(const bad of [null,[],false,{preference:'costly'},{model:'deepseek-flash'},{apiKey:'never'},
    {tools:{provider:{}}},{tools:{dsh:{final:{instructions:'retry'}}}},JSON.parse('{"tools":{"__proto__":{"oops":true}}}'),
    {tools:{opencode:{all:{model:'notfree'}}}},{tools:{qwenwork:{all:{model:'other'}}}},
    {tools:{codex:{review:{model:'--model x'}}}},{tools:{ollama:{all:{maxTokens:8193}}}},
    {tools:{lmstudio:{merge:{model:'model:cloud'}}}},{tools:{dsh:{unknown:{}}}}])assert.throws(()=>normalize(bad));
  for(const v of [-1,1,511,512.5,32769,'4096',true,NaN,Infinity,null,{}])assert.throws(()=>model({maxTokens:v}));
  for(const v of ['gpt','deepseek-pro','',{},false,12])assert.throws(()=>model({model:v}));
  for(const v of ['medium','on','none',null,4])assert.throws(()=>model({effort:v}));
  assert.doesNotThrow(()=>model({maxTokens:512,effort:'off'}));
  assert.doesNotThrow(()=>model({maxTokens:32768,effort:'max'}));
});
test('presets are snapshots with optimistic updates and no monetary or credential fields',()=>{
  const ctx={prefs:{leader:'dsh'},preferences(value){this.prefs=structuredClone(value);}};
  const tuning=model({model:pro,effort:'high',maxTokens:15777});
  const saved=editPreset(ctx,'savePreset',{name:'  活动实施  ',tuning,feeFen:100,grant:'not-for-storage',brief:'personal'});
  const id=saved.preset;
  tuning.tools.dsh.all.model=flash;
  const p=presets(ctx.prefs)[0];
  assert.equal(p.name,'活动实施');assert.equal(p.tuning.tools.dsh.all.model,pro);
  assert.deepEqual(Object.keys(p).sort(),['id','name','revision','tuning']);
  assert.throws(()=>editPreset(ctx,'savePreset',{name:'活动实施',tuning}),/同名/);
  assert.throws(()=>editPreset(ctx,'savePreset',{name:'x',tuning:{feeFen:30}}));
  assert.throws(()=>editPreset(ctx,'savePreset',{name:'  ',tuning}));
  assert.throws(()=>editPreset(ctx,'savePreset',{name:'x'.repeat(33),tuning}));
  editPreset(ctx,'savePreset',{name:'活动实施',preset:id,revision:1,tuning});
  assert.equal(presets(ctx.prefs)[0].revision,2);
  assert.throws(()=>editPreset(ctx,'deletePreset',{preset:id,revision:1}),/已被修改/);
  editPreset(ctx,'deletePreset',{preset:id,revision:2});
  assert.deepEqual(presets(ctx.prefs),[]);assert.equal(ctx.prefs.leader,'dsh');
});
test('Flash plus Pro settle to one ledger with both ceilings and immutable historic prices',()=>{
  const job={turns:[],feeFen:100,harnessFen:50};
  const create=(model,maxTokens=8192)=>{
    const t={driver:'dsh',allocation:{model,maxTokens}};
    job.turns.push(t);
    return meter(job,t,{mode:'native',guard(){},save(){}});
  };
  const a=create(flash);a.reserve('甲');
  const b=create(pro);b.reserve('乙');
  const expect=inputBound('甲')*2+8192*8+inputBound('乙')*9+8192*27;
  assert.equal(totals(job).held,expect);
  assert.equal(totals(job).left,1000000-expect);
  assert.equal(totals(job).harnessLeft,500000-expect);
  assert.throws(()=>create(pro).reserve('丙'),e=>e.message==='budget'&&/Harness 单独/.test(e.pause));
  const data={inputTokens:120,cacheReadTokens:10,outputTokens:100,totalTokens:230};
  a.receipt(data);b.receipt(data);b.receipt(data);
  assert.equal(totals(job).spent,130*(2+9)+100*(8+27));
  const copy=structuredClone(job);
  checkFees(copy);
  delete copy.turns[0].allocation.model;checkFees(copy); // Pre-1.1 Flash history.
  copy.turns[1].allocation.model=flash;
  assert.throws(()=>checkFees(copy),/storage/);
  job.feeFen=1;job.harnessFen=100;
  assert.throws(()=>create(pro).reserve('丁'),e=>/项目还可用/.test(e.pause));
  job.feeFen=null;job.harnessFen=0;
  assert.throws(()=>create(flash).reserve('戊'),/budget/);
});
test('chat and cloud clients get guidance only, silent price or model switches are refused',async()=>{
  const j={tuning:normalize({tools:{qwenwork:{all:{effort:'high',maxTokens:1234}}}})};
  const a=allocation({driver:'qwenwork',mode:'native',job:j});
  assert.equal(a.output,'advice');assert.equal(a.thinking,'advice');assert.match(guidance(a),/1234.*仔细/);
  const team={pickup:{channels:{get:()=>({mode:'chat'})}},ctx:{}};
  const list=await configure(team,team.ctx,null,'modelOptions',{driver:'dsh'});
  assert.equal(list.advice,true);assert.equal(list.items.length,0);
  assert.throws(()=>meter({turns:[],harnessFen:100},{driver:'dsh'},{mode:'chat'}),/budget/);
  assert.equal(selected({tuning:empty},'codex','review').source,'auto');
});
test('local profiles apply the chosen model and supported reasoning without making a fallback request',async()=>{
  const sent=[],allocation={maxTokens:7251,effort:'off',manualEffort:true,manualModel:true,level:0};
  const fetcher=async(url,init)=>{
    if(url.endsWith('/api/tags'))return Response.json({models:[{name:'test-a'},{name:'test-b'}]});
    if(url.endsWith('/api/show'))return Response.json({thinking:{values:[true,false]}});
    sent.push(JSON.parse(init.body));return Response.json({done_reason:'length'});
  };
  const run=(model,effort)=>runLocal({driver:'ollama',model,role:'worker',signal:AbortSignal.timeout(2500),fetcher,
    opened(){},call:async()=>({}),allocation:{...allocation,effort}});
  await assert.rejects(run('test-c','off'),/model-choice/);
  await assert.rejects(run('test-b','high'),/model-choice/);
  assert.equal(sent.length,0);
  await assert.rejects(run('test-b','off'),/local-truncated/);
  assert.equal(sent[0].think,false);assert.equal(sent[0].model,'test-b');
  assert.equal(sent[0].options.num_predict,7251);
});

test('Codex lists only available models and verifies the actual thread model and effort before sending',async t=>{
  const dir=await folder(t),methods=[],model='gpt-fixture';
  let served=model,sent=0;
  const launch=()=>{
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),exitCode:0});
    const io=createInterface({input:child.stdin});
    const reply=r=>child.stdout.write(JSON.stringify(r)+'\n');
    io.on('line',line=>{
      const msg=JSON.parse(line);methods.push(msg);
      if(msg.id==null)return;
      const result=msg.method==='account/read'?{account:{type:'chatgpt'}}:
        msg.method==='model/list'?{data:[{model,displayName:'Test',isDefault:true,supportedReasoningEfforts:[
          {reasoningEffort:'high'},{reasoningEffort:'unknown'}]},{model:'gpt-hidden',hidden:true}]}:
        msg.method==='thread/start'?{thread:{ephemeral:true,id:'test-thread'},modelProvider:'openai',isolatedDynamicTools:true,model:served}:
        msg.method==='turn/start'?{turn:{id:'example'}}:{};
      reply({id:msg.id,result});
      if(msg.method==='turn/start')setImmediate(()=>reply({method:'turn/completed',params:{threadId:'test-thread',turn:{id:'example',status:'completed'}}}));
    });return child;
  };
  const run=(effort='high',extra={})=>runCodex({folder:dir,signal:AbortSignal.timeout(4000),launch,task:{id:'fixture'},
    opened(){},sent(){sent++;},executable:join(dir,'codex.exe'),effort,
    allocation:{manualModel:true,model,manualEffort:true,effort,output:'advice',maxTokens:4567},...extra});
  assert.deepEqual(await run('high',{catalogOnly:true}),[{id:model,name:'Test',default:true,efforts:['high']}]);
  assert.ok(!methods.some(m=>m.method==='thread/start'));
  served='gpt-alternate';
  await assert.rejects(run(),/model-choice/);
  served=model;
  await assert.rejects(run('low'),/model-choice/);
  assert.equal(sent,0);
  await run();
  const thread=methods.findLast(m=>m.method==='thread/start').params;
  assert.equal(thread.model,model);assert.equal(thread.allowProviderModelFallback,false);
  assert.match(thread.developerInstructions,/4567/);
  assert.equal(methods.findLast(m=>m.method==='turn/start').params.effort,'high');assert.equal(sent,1);
});
test('OpenCode plugin gates manual variant, tools, maximum and zero prices before submitting',async t=>{
  const dir=await folder(t);
  // Import a test copy with just the two private functions exposed. Never
  // imitate a running OpenCode installation or start any user application.
  const bridge=process.env.TEST_RELAY_ROOT?join(process.env.TEST_RELAY_ROOT,'desktop'):desktop;
  const src=await fs.readFile(join(bridge,'dispatch/bridge.mjs'),'utf8');
  const {choices,handle}=await import('data:text/javascript;base64,'+Buffer.from(src+'\nexport {choices,handle};').toString('base64'));
  const base={cost:{input:0,output:0},capabilities:{toolcall:true},limit:{output:8314},variants:{low:{},high:{disabled:true},other:{}}};
  const models={'one-free':base,'notfree':base,'paid-free':{...base,cost:{input:0,output:1}},
    'cache-free':{...base,cost:{input:0,output:0,cache:{write:2}}},'no-tools-free':{...base,capabilities:{}}};
  const prompts=[];
  const client={provider:{list:async()=>({data:{all:[{id:'opencode',models}]}})},
    mcp:{status:async()=>({data:{relayworker:{status:'connected'}}})},
    session:{create:async({body})=>({data:{title:body.title,id:'test-id',directory:dir}}),
      prompt:async req=>{prompts.push(req.body);return {data:{}};}}};
  assert.deepEqual(await choices(client,{}),[{id:'one-free',name:'one-free',default:false,efforts:['low'],max:8314}]);
  await fs.writeFile(join(dir,'protected'),'v1');
  async function invoke(args){
    await handle(client,dir,{modelID:'one-free',variant:'low',tools:['read_project'],until:Date.now()+9000,
      exactLimit:true,maxOutputTokens:8314,task:'task-test',prompt:'test',...args});
    const result=JSON.parse(await fs.readFile(join(dir,'result.json'),'utf8'));
    await fs.unlink(join(dir,'result.json'));return result.code;
  }
  assert.equal(await invoke({variant:'high'}),'model-choice');
  assert.equal(await invoke({maxOutputTokens:8315}),'model-choice');
  assert.equal(await invoke({modelID:'paid-free'}),'free-missing');
  assert.equal(prompts.length,0);
  assert.equal(await invoke({}),'ok');
  assert.deepEqual(prompts[0].model,{providerID:'opencode',modelID:'one-free'});assert.equal(prompts[0].variant,'low');
  await assert.rejects(runOpenCode({runtime:{root:dir},home:dir,allocation:{manualModel:true,model:'one-free'},
    signal:AbortSignal.timeout(2500),prepare:async()=>{}}),/model-choice/);
});
test('a stale dialog never interrupts a different or larger concurrent batch',async()=>{
  const job={mode:'team',members:['dsh','codex'],root:{},stage:'working',events:[],turns:[
    {driver:'codex',role:'worker',slot:1,at:'A'}, {driver:'dsh',role:'worker',slot:2,at:'B'}]};
  const team={ctx:{},active:{job},pause(){assert.fail('unexpected abort');},save(){}};
  const input={apply:'restart',revision:0,tuning:empty,turns:[['codex','worker',1,'A']]};
  await assert.rejects(configure(team,team.ctx,job,'tune',input),/并行/);
  const newRules=model({model:pro},'final');
  const result=await configure(team,team.ctx,job,'tune',{...input,apply:'next',tuning:newRules});
  assert.equal(result.revision,1);assert.equal(job.events.length,1);assert.match(job.events[0].text,/2 轮/);
  await assert.rejects(configure(team,team.ctx,job,'tune',{...input,apply:'next'}),/已变化/);
  await assert.rejects(configure(team,team.ctx,job,'tune',{...input,apply:'next',revision:1,tuning:{tools:{ollama:{}}}}),/已选择/);
  job.root.phase='verified';
  await assert.rejects(configure(team,team.ctx,job,'tune',{...input,apply:'next',revision:1}),/已经结束/);
});
