'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('node:net');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const fs=require('node:fs/promises');
const {setTimeout:delay}=require('node:timers/promises');
const {Workspace}=require('../desktop/service.cjs');
const {Pickup}=require('../desktop/dispatch/queue.cjs');
const {Team}=require('../desktop/team/engine.cjs');
const {decision,validatePlan}=require('../desktop/team/decisions.cjs');
const {addFile,validateFiles,exportProduct}=require('../desktop/team/product.cjs');
const {runLocal,models}=require('../desktop/team/local.cjs');
const {settings,catalogue}=require('../desktop/team/roster.cjs');
const {directory}=require('../desktop/team/store.cjs');

const runtime={root:process.env.TEST_RELAY_ROOT||resolve(__dirname,'..'),exe:process.env.TEST_RELAY_RUNTIME||process.execPath};
const testOptions={timeout:20000};
const plan=(a='opencode',b='codex',needs=[])=>({title:'读书日',goal:'公开版简报',units:[
  {title:'核算人数',owner:a,brief:'第一轮三人',why:'擅长核对',acceptance:'核对人数',needs:[]},
  {title:'写邀请函',owner:b,brief:'去图书馆',why:'擅长文案',acceptance:'说明目的地',needs}
]});
const pass={verdict:'pass',report:'对照原始名单确认结果正确。',changes:''};
const reject={verdict:'rework',report:'追加记录尚未计入总数。',changes:'追加两人，重新核算。'};
const product={summary:'本次活动共五人',document:'五人去图书馆。',verification:'逐项核对名单'};
async function regular(r){
  const {role,call}=r;
  if(role==='worker'){
    const {task}=await call('read_task_memory');
    if(task.status==='assigned')await call('update_task',{action:'accept'});
    if(task.status!=='in_progress')await call('update_task',{action:'start'});
    await call('append_task_memory',{kind:'progress',text:'整理资料中'});
    return call('deliver_result',{summary:task.title==='核算人数'?(task.reason?'五人':'三人'):'去图书馆',verification:'核对过了'});
  }
  await call('read_project');
  if(role==='plan')return call('submit_plan',plan());
  if(role==='merge')return call('submit_product',product);
  return call('review_delivery',pass);
}
async function setup(t,simulate=regular,detect=async()=>({codex:true,opencode:true})){
  const profile=await fs.mkdtemp(join(tmpdir(),'AgentRelay 总负责人 '));
  const hub=new Workspace(runtime);
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const config={dir:join(profile,'data'),port:probe.address().port};
  probe.close();await once(probe,'close');
  const runs=[],flags=[];
  const driver=async r=>{
    runs.push({role:r.role,driver:r.driver,round:r.round,id:r.task.id});
    r.opened({session:'session-'+runs.length,model:r.driver+'-test'});
    try{return await simulate(r);}catch(e){if(e.code==='ERR_ASSERTION')flags.push(e);throw e;}
  };
  const drivers={codex:driver,opencode:driver};
  const pickup=new Pickup({hub,profile,runtime,drivers});
  const team=new Team({hub,pickup,detect,drivers,timeout:8000});
  t.after(async()=>{
    await team.close();await pickup.close();await hub.close();
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
    if(flags.length)throw flags[0];
  });
  assert.equal((await hub.open(config)).phase,'ready');
  const run=async(fields={},action='start')=>{
    const {id}=await team.act(action,{brief:'做一份读书节报告',...fields});
    await team.active?.promise;
    if(flags.length)throw flags[0];
    return team.ctx.jobs.get(id);
  };
  return {hub,pickup,team,profile,config,run,runs,api:hub.connection()};
}
test('a lead splits, independent workers overlap, both review levels can reject and correct before export',testOptions,async t=>{
  let busy=0,peak=0;
  const s=await setup(t,async r=>{
    if(r.role==='worker'){
      busy++;peak=Math.max(peak,busy);await delay(80);busy--;return regular(r);
    }
    if(r.role==='review'||r.role==='final'){
      const item=await r.call('read_project');
      if(r.role==='final'){
        const first=item.approved[0];
        assert.match(first.taskId,/^task-/);
        assert.deepEqual(first.history.filter(e=>e.action!=='in_progress').map(e=>e.action),
          ['assigned','accepted','delivered','rework','delivered','verified']);
        assert.equal(first.history.find(e=>e.action==='rework').reason,reject.changes);
        assert.equal(first.history.find(e=>e.action==='delivered').earlierDelivery,'三人');
      }
      const redo=r.role==='review'?item.delivery.summary==='三人':r.round===1;
      return r.call('review_delivery',redo?reject:pass);
    }
    if(r.role==='merge'){
      const view=await r.call('read_project');
      assert.equal(view.approved[0].delivery.summary,'五人');
      if(r.round===2)assert.equal(view.revision.changes,reject.changes);
      await r.call('write_product',{name:'说明/通知.txt',text:'第'+r.round+'版'});
      return r.call('submit_product',product);
    }
    return regular(r);
  });
  const observer=new Team({hub:s.hub,pickup:s.pickup});
  t.after(()=>observer.close());
  const j=await s.run();
  assert.equal(j.stage,'done',j.message);
  assert.equal(j.steps[0].passes,1);assert.equal(j.root.passes,1);
  assert.equal(peak,2);
  assert.deepEqual(s.runs.filter(x=>x.role==='worker').map(x=>x.driver),['opencode','codex','opencode']);
  assert.equal(new Set(j.turns.map(x=>x.session)).size,j.turns.length);
  const board=await s.hub.snapshot(0);
  assert.equal(observer.decorate(board).team.projects[0].id,j.id);
  assert.equal(board.tasks.length,3);assert.ok(board.tasks.every(a=>a.team.id===j.id&&a.status==='verified'));
  assert.equal(board.events.filter(e=>e.type==='task.rework').length,2);
  assert.equal(s.pickup.context.jobs.size,0);
  assert.equal(await fs.readFile(join(s.team.folder(j.id),'说明/通知.txt'),'utf8'),'第2版');
  const history=await s.api('tasks/'+j.steps[0].id+'/memory?limit=50');
  assert.deepEqual(history.entries.filter(e=>e.status==='delivered').map(e=>e.result.summary),['三人','五人']);
  assert.equal(s.team.decorate(board).team.projects[0].result.document,product.document);
  const child=board.tasks.find(a=>a.team.slot===1);
  const payload={from:child.from_agent,to:child.to_agent,team:child.team,title:child.title,
    deliverable:child.deliverable,description:child.description};
  assert.equal((await s.api('tasks',payload)).id,child.id);
  await assert.rejects(s.api('tasks',{...payload,title:'替换旧任务'}));
  await assert.rejects(s.api('tasks',{...payload,team:{...child.team,generation:1}}));
  await assert.rejects(s.api('tasks',{...payload,team:{...child.team,slot:3}}));
  assert.equal((await s.api('tasks')).length,3);
});
test('OpenCode can lead without Codex, dependencies receive only accepted work and preferences survive restart',testOptions,async t=>{
  const s=await setup(t,async r=>{
    assert.equal(r.driver,'opencode');
    if(r.role==='plan'){
      const info=await r.call('read_project');
      assert.deepEqual(Object.keys(info.available),['opencode']);
      return r.call('submit_plan',plan('opencode','opencode',[1]));
    }
    if(r.role==='worker'){
      const h=await r.call('read_task_memory');
      if(h.task.team.slot===2)assert.match(h.task.description,/已验收的前序成果 1.*\n三人/);
    }
    return regular(r);
  },async()=>({opencode:true}));
  const j=await s.run();
  assert.equal(j.stage,'done',j.message);
  assert.equal(j.leader,'opencode');
  assert.deepEqual(s.runs.map(x=>x.role),['plan','worker','review','worker','review','merge','final']);
  s.team.attach();assert.equal((await s.team.refresh()).prefs.leader,'opencode');
  assert.equal(s.team.ctx.jobs.get(j.id).stage,'done');
  assert.equal(await fs.readFile(join(s.team.folder(j.id),'工作成果.md'),'utf8'),product.document);
  await assert.rejects(s.run({leader:'codex'}),/负责人/);
  await assert.rejects(s.team.act('resume',{id:j.id}),/无需继续/);
});
test('quota before acceptance reassigns an existing task once, without implicit providers or paid retries',testOptions,async t=>{
  const s=await setup(t,async r=>{
    if(r.driver==='opencode')throw Error('quota');
    return regular(r);
  });
  const j=await s.run();
  assert.equal(j.stage,'done',j.message);assert.equal(j.steps[0].owner,'codex');
  const events=(await s.hub.snapshot(0)).events;
  assert.equal(events.filter(x=>x.type==='task.reassigned').length,1);
  assert.equal(events.filter(x=>x.type==='task.assigned').length,3);
  assert.equal(s.runs.filter(x=>x.driver==='opencode').length,1);
});
test('a request for facts pauses and resumes in place, retaining other completed deliveries',testOptions,async t=>{
  const s=await setup(t,async r=>{
    if(r.role==='worker'&&r.driver==='opencode'){
      const view=await r.call('read_task_memory');
      if(r.round===1){
        await r.call('update_task',{action:'accept'});await r.call('update_task',{action:'start'});
        return r.call('append_task_memory',{kind:'blocker',text:'还缺哪一组？'});
      }
      assert.ok(view.entries.some(e=>e.text==='加第二组'));
    }
    return regular(r);
  });
  const j=await s.run();assert.equal(j.stage,'waiting',j.message);
  await assert.rejects(s.run({id:j.id},'resume'),/补充/);
  const result=await s.run({id:j.id,answer:'加第二组'},'resume');
  assert.equal(result.stage,'done',result.message);
  assert.equal(s.runs.filter(x=>x.role==='worker'&&x.driver==='codex').length,1);
  assert.equal((await s.api('tasks')).length,3);
});
test('a stale review cannot approve an unseen change, resuming re-reads the delivery',testOptions,async t=>{
  let inserted=false;
  const s=await setup(t,async r=>{
    if(r.role==='review'&&!inserted){
      inserted=true;await r.call('read_project');
      await s.hub.act('memory',{id:r.task.id,text:'增加条件',kind:'note'});
      return r.call('review_delivery',pass);
    }
    return regular(r);
  });
  const j=await s.run();assert.equal(j.stage,'failed');assert.match(j.message,/新记录/);
  assert.equal((await s.api('tasks')).filter(x=>x.status==='verified').length,0);
  assert.equal((await s.run({id:j.id},'resume')).stage,'done');
  assert.equal(s.runs.filter(x=>x.role==='worker').length,2);
});
test('pause invalidates late tool calls, blocks a duplicate start, and restoration is opt-in',testOptions,async t=>{
  let first=true,started;
  const active=new Promise(resolve=>{started=resolve;});
  const s=await setup(t,async r=>{
    if(first){first=false;started();await once(r.signal,'abort');await assert.rejects(r.call('read_project'));return;}
    return regular(r);
  });
  const {id}=await s.team.act('start',{brief:'试验'});
  await active;await assert.rejects(s.team.act('start',{brief:'重入'}),/运行/);
  const saved=join(directory(s.profile,s.config.dir),id+'.json');
  const snapshot=await fs.readFile(saved,'utf8');
  await s.team.act('pause',{id});await s.team.active?.promise;
  assert.equal(s.team.ctx.jobs.get(id).stage,'paused');
  await fs.writeFile(saved,snapshot);
  s.team.attach();await delay(100);
  assert.equal(s.runs.length,1);assert.equal(s.team.ctx.jobs.get(id).stage,'paused');
  assert.equal((await s.run({id},'resume')).stage,'done');
});
test('rework loops stop for permission, never export unverified material',testOptions,async t=>{
  const s=await setup(t,async r=>{
    if(r.role==='review'){await r.call('read_project');return r.call('review_delivery',reject);}
    return regular(r);
  });
  const j=await s.run();assert.equal(j.stage,'paused',j.message);
  assert.equal(j.steps[0].passes,2);assert.throws(()=>s.team.folder(j.id),/验收/);
  await assert.rejects(fs.stat(s.team.output),{code:'ENOENT'});
});
test('a project can request a missing fact while planning, before any assignment',testOptions,async t=>{
  const s=await setup(t,async r=>{
    if(r.role==='plan'){
      const d=await r.call('read_project');
      if(!d.supplements.length)return r.call('ask_owner',{question:'活动日期是哪天？'});
      assert.equal(d.supplements[0].answer,'明天');
    }
    return regular(r);
  });
  const j=await s.run();assert.equal(j.stage,'waiting');assert.equal((await s.api('tasks')).length,0);
  assert.equal((await s.run({id:j.id,answer:'明天'},'resume')).stage,'done');
});
test('unavailable owners, cycles, unreviewed files and injected choices are rejected',async()=>{
  const roster={opencode:{},codex:{}};
  assert.throws(()=>validatePlan(plan('ollama'),roster));
  for(const needs of [[2],[1,1],[0],[3],[-1]])assert.throws(()=>validatePlan(plan('opencode','codex',needs),roster));
  const d=decision('review',{});
  await assert.rejects(d.call('review_delivery',pass),/先用/);
  await d.call('read_project');await assert.rejects(d.call('write_product',{}));
  await assert.rejects(d.call('review_delivery',{...pass,allowPaid:true}));
  await assert.rejects(d.call('review_delivery',{...reject,changes:''}));
  await d.call('review_delivery',pass);
  await assert.rejects(d.call('review_delivery',reject));
  const c=catalogue({codex:true,ollama:['m']});
  assert.equal(settings(c,{leader:'lmstudio'}).leader,'');
  assert.deepEqual(settings(c,{leader:'ollama'}).members,['ollama']);
  assert.throws(()=>settings(c,{leader:'codex',members:['qwenwork']},true));
});
test('file export enforces containment, rejects changes and never executes or overwrites user code',async t=>{
  const files=[],out=await fs.mkdtemp(join(tmpdir(),'relay-export-'));
  t.after(()=>fs.rm(out,{recursive:true,force:true}));
  for(const p of ['../a.md','evil.bat','/a.md','a\\e.js','D:/a.txt','.git/x.md','q/nul.md','X.exe','CONIN$.txt','x:y.py','x./t.txt'])
    assert.throws(()=>addFile(files,p,'a'));
  assert.throws(()=>addFile(files,'x.json','{'));
  assert.throws(()=>addFile(files,'x.cjs','function ('));
  assert.throws(()=>addFile(files,'x.html','<fragment>'));
  addFile(files,'x.cjs','throw Error()');
  assert.throws(()=>addFile(files,'X.cjs','ok'));
  assert.throws(()=>validateFiles([{...files[0],text:'tampered'}]));
  const j={id:'team-'+'a'.repeat(32),plan:{title:'作品'},product:{files}};
  const saved=exportProduct(out,j);assert.equal(exportProduct(out,j),saved);
  await fs.writeFile(join(saved,'x.cjs'),'手动更新');
  assert.throws(()=>exportProduct(out,j),/未覆盖/);
  assert.equal(await fs.readFile(join(saved,'x.cjs'),'utf8'),'手动更新');
});
test('both local adapters use detected, non-cloud names and structured decisions on loopback',async()=>{
  for(const driver of ['ollama','lmstudio']){
    const ollama=driver==='ollama';
    const fetcher=async(url,opt)=>{
      assert.equal(opt.redirect,'error');
      assert.ok(url.startsWith('http://127.0.0.1:'+(ollama?'11434':'1234')+'/'));
      if(!opt.method)return Response.json(ollama?{models:[{name:'qwen'},{name:'remote',remote_host:'external'},{name:'test:cloud'},{name:'embed'}]}:
        {data:[{id:'qwen'},{id:'embed'},{id:'test:cloud'}]});
      const b=JSON.parse(opt.body);
      assert.equal(b.model,'qwen');
      assert.equal((ollama?b.format:b.response_format.json_schema.schema).type,'object');
      const message={content:JSON.stringify(plan(driver,driver))};
      return Response.json(ollama?{message}:{choices:[{message}]});
    };
    assert.deepEqual(await models(driver,fetcher),['qwen']);
    const d=decision('plan',{available:{[driver]:{}}});
    await runLocal({...d,driver,role:'plan',model:'qwen',fetcher,signal:AbortSignal.timeout(1000),opened:()=>{}});
    assert.deepEqual(d.result(),plan(driver,driver));
  }
});
for(const local of ['ollama','lmstudio']){
  test(local+' can own a whole project with no online clients using a simulated local HTTP server',testOptions,async t=>{
    const detect=async()=>({[local]:['model-1']});
    const s=await setup(t,()=>{throw Error('unexpected online client');},detect);
    const ollama=local==='ollama',calls=[];
    s.team.drivers[local]=r=>runLocal({...r,fetcher:async(url,options)=>{
      if(!options.method)return Response.json(ollama?{models:[{name:'model-1'}]}:{data:[{id:'model-1'}]});
      const b=JSON.parse(options.body);
      assert.equal(b.model,'model-1');assert.equal(b.stream,false);
      calls.push(r.role);
      const data={plan:plan(local,local),worker:{progress:'完成核算',summary:'共五人',verification:'逐笔复核',missing:''},
        merge:{...product,files:[{name:'result.csv',text:'人数\\n5'}]},review:pass,final:pass}[r.role];
      const message={content:JSON.stringify(data)};
      return Response.json(ollama?{message}:{choices:[{message}]});
    }});
    const j=await s.run();assert.equal(j.stage,'done',j.message);assert.equal(s.runs.length,0);
    assert.deepEqual(calls,['plan','worker','review','worker','review','merge','final']);
    assert.equal(j.product.files[0].name,'result.csv');
  });
}
test('diagnostic errors and interrupted conversations do not leak provider output or trigger unrelated calls',testOptions,async t=>{
  const s=await setup(t,async r=>{throw Error('secret in provider response');});
  const j=await s.run();assert.equal(j.stage,'failed');assert.doesNotMatch(j.message,/secret/);
  assert.equal((await s.api('tasks')).length,0);
  const snapshot=await s.hub.snapshot(0);
  assert.equal(JSON.stringify(s.team.decorate(snapshot).team).includes('secret'),false);
  assert.equal(s.runs.length,1);
});

for(const timing of ['child','merge','final','memo','independent','global']){
  test('project requirements are checked across every slot at '+timing,testOptions,async t=>{
    const seen=[], marker='更正：加三位志愿者，请调整为 24 席，之前的数据已作废。';
    let old, changed=false, root, reviewed=false;
    const inject=async id=>{
      changed=true;
      const note={id,kind:timing==='memo'?'memo':timing==='child'?'note':'change',text:marker,request_id:'user-change'};
      const event=await s.hub.act('memory',note);
      const retry=await s.hub.act('memory',note);
      assert.equal(event.id,retry.id);
      assert.equal(event.kind,timing==='memo'?'memo':'change');
    };
    const s=await setup(t,async r=>{
      if(r.role==='worker'){
        const {task}=await r.call('read_task_memory');
        seen.push([task.team.slot,task.id,task.description]);
        if(task.team.slot===1)old??=task.id;
        if(timing==='child'&&task.team.slot===2&&!changed)await inject(old);
        await r.call('update_task',{action:'accept'});
        await r.call('update_task',{action:'start'});
        const next=task.description.includes(marker);
        return r.call('deliver_result',{summary:next?'共 24 席':'共 21 席',verification:'核算席位'});
      }
      const v=await r.call('read_project');
      if(r.role==='plan')return r.call('submit_plan',plan('codex','codex',timing==='independent'?[]:[1]));
      if(r.role==='review')return r.call('review_delivery',pass);
      root=r.task.id;
      if(!changed && (timing===r.role || (r.role==='final'&&['independent','global','memo'].includes(timing))))
        await inject(timing==='global'||timing==='memo'?root:old);
      const seats=v.changes.length?24:21;
      if(r.role==='merge'){
        assert.equal(v.approved[0].delivery.summary,'共 '+seats+' 席');
        return r.call('submit_product',{...product,summary:'共 '+seats+' 席',document:'共 '+seats+' 席'});
      }
      if(v.changes.length){
        reviewed=true;
        assert.equal(v.changes[0].text,marker);
        assert.equal(v.product.document,'共 24 席');
      }
      return r.call('review_delivery',pass);
    },async()=>({codex:true}));
    const j=await s.run({brief:'请按原先的 21 席写入场通知。'});
    assert.equal(j.stage,'done',j.message);
    assert.ok(changed);
    const memo=timing==='memo';
    assert.equal(j.product.document,memo?'共 21 席':'共 24 席');
    assert.equal(reviewed,!memo);
    assert.equal(seen.length,memo?2:timing==='independent'?3:4);
    assert.equal((await s.api('tasks/'+old+'/memory')).task.result.summary,'共 21 席');
    if(!memo){
      assert.notEqual(old,j.steps[0].id);
      assert.deepEqual(j.changes[0].affects,timing==='independent'?[1]:[1,2]);
      assert.ok(seen.at(-1)[2].includes(marker));
    }
    const events=(await s.hub.snapshot(0)).events;
    assert.equal(events.filter(e=>e.type==='task.verified'&&e.payload.id===root).length,1);
    assert.equal(events.find(e=>e.type==='task.verified'&&e.payload.id===root).payload.result.summary,j.product.summary);
    await assert.rejects(s.hub.act('memory',{id:root,kind:'change',text:'改为 30 席'}),/已经结束|已结束/);
  });
}
