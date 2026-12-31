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
test('1.6.7 · 后项执行人读取到原始要求，交接不靠前项摘要',testOptions,async t=>{
  let second;
  const s=await setup(t,async r=>{
    if(r.role==='worker'){
      const h=await r.call('read_task_memory');
      if(h.task.team.slot===2)second=h;
    }
    return regular(r);
  });
  const j=await s.run({brief:'原始要求：活动名称为星河读书会，主色为蓝色。做一份报告。'});
  assert.equal(j.stage,'done',j.message);
  assert.match(second.projectRequirement,/原始要求：活动名称为星河读书会，主色为蓝色。/);
  assert.equal(second.projectRequirement,second.projectRequirement.trim());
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
  const snapshot=structuredClone(s.team.ctx.jobs.get(id));
  await s.team.act('pause',{id});await s.team.active?.promise;
  assert.equal(s.team.ctx.jobs.get(id).stage,'paused');
  s.team.ctx.save(snapshot);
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

test('a live backup and a new profile recover every project, revision, verified file and task without credentials',testOptions,async t=>{
  const {createBackup,preview,restore,status,delta}=require('../desktop/team/backup.cjs');
  const {load}=require('../desktop/team/store.cjs');
  const s=await setup(t,async r=>{
    if(r.role==='review'){
      const view=await r.call('read_project');
      return r.call('review_delivery',view.delivery.summary==='三人'?reject:pass);
    }
    return regular(r);
  });
  const j=await s.run();
  assert.equal(j.stage,'done',j.message);
  const token=s.hub.token;
  const source=await s.hub.snapshot(0),before=status(s.config.dir);
  assert.equal(before.projects,1);assert.equal(before.tasks,3);assert.equal(before.files,1);assert.equal(before.rework,1);
  assert.equal(before.events,source.events.length);
  const identity=s.team.ctx.workspace;
  const archive=await createBackup(s.config.dir,s.profile);
  assert.equal(archive.workspace,identity);
  assert.deepEqual((await fs.readdir(archive.dir)).sort(),['AgentRelay.json','relay.db']);
  for(const f of ['AgentRelay.json','relay.db'])assert.ok(!(await fs.readFile(join(archive.dir,f))).includes(token));
  const approved=await preview(archive.dir);
  assert.deepEqual(approved.counts,before);
  assert.match(delta({...before,tasks:0},before),/\+3/);
  const newProfile=join(s.profile,'fresh-profile');
  await fs.mkdir(newProfile);
  await assert.rejects(restore(archive.dir,newProfile,{...approved,workspace:'invalid'}),/备份/);
  assert.deepEqual(await fs.readdir(newProfile),[]);
  const fresh=await restore(archive.dir,newProfile,approved);
  assert.notEqual(fresh.dir,archive.dir);
  await assert.rejects(fs.access(join(fresh.dir,'token.txt')));
  const restored=new Workspace(runtime);
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;probe.close();await once(probe,'close');
  const viewer=new Pickup({hub:restored,profile:newProfile,runtime});
  const team=new Team({hub:restored,pickup:viewer});
  try{
    assert.equal((await restored.open({dir:fresh.dir,port})).phase,'ready');
    assert.notEqual(restored.token,token);
    assert.equal(team.ctx.workspace,identity);
    assert.equal(team.ctx.jobs.size,1);assert.equal(team.ctx.jobs.get(j.id).steps[0].passes,1);
    assert.equal(team.active,null);assert.equal(viewer.active.size,0);
    assert.deepEqual((await restored.snapshot(0)).events,source.events);
    assert.deepEqual((await restored.snapshot(0)).tasks,source.tasks);
    assert.deepEqual(status(fresh.dir),before);
    assert.notEqual(team.folder(j.id),s.team.folder(j.id));
    assert.equal(await fs.readFile(join(team.folder(j.id),'工作成果.md'),'utf8'),product.document);
  }finally{await team.close();await viewer.close();await restored.close();}
  await fs.appendFile(join(archive.dir,'relay.db'),'unexpected');
  await assert.rejects(preview(archive.dir),/备份/);
  assert.deepEqual(status(s.config.dir),before);
  const parent=join(newProfile,'moved');await fs.mkdir(parent);
  await fs.copyFile(join(fresh.dir,'relay.db'),join(parent,'relay.db'));
  const moved=load(newProfile,parent);
  try{
    assert.equal(moved.workspace,identity);
    assert.equal(moved.jobs.size,1);
    assert.equal(moved.jobs.get(j.id).product.files[0].text,product.document);
  }finally{moved.close();}
});
test('legacy recovery requires matching root and creation time, keeps old files and can locate an earlier profile',testOptions,async t=>{
  const {DatabaseSync}=require('node:sqlite');
  const {load}=require('../desktop/team/store.cjs');
  const s=await setup(t);
  const j=await s.run();
  assert.equal(j.stage,'done');
  await s.hub.close();
  const folder=directory(s.profile,s.config.dir);
  await fs.mkdir(folder,{recursive:true});
  const file=join(folder,j.id+'.json');
  const archive=JSON.stringify(j);
  await fs.writeFile(file,archive);
  const db=new DatabaseSync(join(s.config.dir,'relay.db'));
  db.exec('DELETE FROM project_records');
  db.close();
  const other=join(s.profile,'empty');
  const data=load(other,s.config.dir);
  try{
    assert.match(data.problem,/找回旧项目/);
    const wrong={...j,root:{...j.root,created:'2000-01-01'}};
    await fs.writeFile(file,JSON.stringify(wrong));
    assert.equal(data.find(folder).length,0);
    assert.throws(()=>data.recover([wrong]));
    await fs.writeFile(file,archive);
    assert.equal(data.recover(data.find(folder)),1);
    assert.equal(data.jobs.get(j.id).product.document,j.product.document);
    assert.equal(data.recover(data.find(folder)),0);
    assert.equal(await fs.readFile(file,'utf8'),archive);
  }finally{data.close();}
  const copy=join(s.profile,'move');await fs.mkdir(copy);
  await fs.copyFile(join(s.config.dir,'relay.db'),join(copy,'relay.db'));
  const old=new DatabaseSync(join(copy,'relay.db'));old.exec('DELETE FROM project_records');old.close();
  const moved=load(s.profile,copy);
  try{assert.equal(moved.jobs.get(j.id).stage,'done');}finally{moved.close();}
});

test('an incorrect CSV total or sum cannot hide behind a correct HTML page or a separate explanation',()=>{
  const {checkProduct}=require('../desktop/team/acceptance.cjs');
  const job={brief:'通知和表格',requirements:{names:'notice.html,seats.csv',columns:'类别,数量',numbers:'总座位=8+6+5+2+3'}};
  const review=(total,volunteers=3)=>{
    const files=[];
    addFile(files,'notice.html','<html><body>总座位：8+6+5+2+3=24席。</body></html>');
    addFile(files,'seats.csv','类别,数量\n读者,19\n志愿者,'+volunteers+'\n预留,2\n总座位,'+total);
    return checkProduct(job,{files,summary:'24 席'});
  };
  assert.equal(review(24).ok,true);
  assert.match(review(21).errors.join(' '),/seats.csv.*21/);
  assert.match(review(24,2).errors.join(' '),/分项合计.*23/);
  assert.equal(review('未知').ok,false);
  const files=[];
  addFile(files,'notice.html','<html><body>看通知</body></html>');
  addFile(files,'seats.csv','类别,数量\n甲,1');
  addFile(files,'说明.md','总座位 24 席');
  assert.equal(checkProduct(job,{files}).ok,false);
});
test('a falsely approving reviewer cannot substitute Markdown for a requested web page',testOptions,async t=>{
  let bad=true;
  const s=await setup(t,async r=>{
    if(r.role!=='merge')return regular(r);
    const v=await r.call('read_project');
    assert.deepEqual(v.criteria.names,['notice.html']);
    assert.equal(v.criteria.numbers[0].value,21);
    if(!bad)await r.call('write_product',{name:'notice.html',text:'<html><body>答复，共 21 席。</body></html>'});
    return r.call('submit_product',{...product,document:bad?'周日只有 19 个座位。':'总座位 21 席。'});
  });
  const j=await s.run({brief:'读书会有 8、6、5 人，另留 2 个座位。核算总数并交付离线网页 notice.html，列出周日入场时间、地点和总座位数。'});
  assert.equal(j.stage,'paused',j.message);
  assert.equal(j.root.passes,2);
  assert.equal(j.checks.ok,false);
  assert.match(j.message,/notice.html/);assert.match(j.message,/21/);
  assert.equal(s.runs.filter(x=>x.role==='final').length,0);
  assert.throws(()=>s.team.folder(j.id));
  assert.equal((await s.api('tasks/'+j.root.id+'/memory')).task.status,'rework');
  bad=false;
  await s.run({id:j.id},'resume');
  assert.equal(j.stage,'done',j.message);
  assert.equal(j.saved.count,1);
  assert.equal(s.runs.filter(x=>x.role==='final').length,1);
});
test('contract catches wrong names, wrong numbers hidden by other fields and missing columns',()=>{
  const {contract,checkProduct,equation,table}=require('../desktop/team/acceptance.cjs');
  const job={brief:'19 人，预留 2 个座位。交付离线网页 notice.html 和 seats.csv。字段：姓名、人数。'};
  assert.deepEqual(contract(job).names,['notice.html','seats.csv']);
  assert.deepEqual(contract({brief:'基于 input.csv 写 report.html'}).names,['report.html']);
  assert.deepEqual(contract({brief:'交付文件：通知.html、表单.csv'}).names,['通知.html','表单.csv']);
  assert.equal(equation('9*5-20/2+3'),38);
  assert.throws(()=>equation('2+Date.now()'));
  assert.throws(()=>equation('1/0'));
  assert.deepEqual(table('人员,名单\r\n"甲,乙","张""三"\n',','),[['人员','名单'],['甲,乙','张"三']]);
  const inspect=(body,csv='姓名,人数\n甲,19',file='notice.html')=>{
    const files=[];addFile(files,file,'<html><body>'+body+'</body></html>');addFile(files,'seats.csv',csv);
    return checkProduct(job,{files,document:'入场通知',summary:'请阅读网页'});
  };
  assert.equal(inspect('周日 19 人，预留 2 席，共 21 席。').ok,true);
  assert.match(inspect('共 21 席','姓名,班级\n甲,19').errors.join(' '),/缺列 人数/);
  assert.match(inspect('19 个座位<!-- 共 21 席 --><script>21</script>').errors.join(' '),/应为 总座位 = 21/);
  assert.match(inspect('共 21 席',undefined,'wrong.html').errors.join(' '),/notice.html/);
  assert.match(inspect('共 21 席<img src="https://example.invalid/a">').errors.join(' '),/离线/);
  assert.equal(inspect('共 19 席。共 21 席').ok,false);
  job.changes=[{text:'更正：加三位志愿者，请调整为 24 席，之前的数据已作废。'}];
  assert.equal(inspect('总共 21 席。').ok,false);
  assert.equal(inspect('总共 24 席。').ok,true);
});
test('an alternate authorized member can review and a changed file can be saved as a new verified copy without any AI',testOptions,async t=>{
  const s=await setup(t);
  await assert.rejects(s.run({leader:'codex',members:['codex'],reviewer:'opencode'}),/总验收人/);
  const j=await s.run({leader:'codex',members:['codex','opencode'],reviewer:'opencode'});
  assert.equal(j.stage,'done',j.message);
  assert.equal(s.runs.at(-1).driver,'opencode');
  const original=s.team.folder(j.id),count=s.runs.length;
  const f=join(original,'工作成果.md');
  await fs.writeFile(f,'用户亲自修改的文件');
  assert.throws(()=>s.team.folder(j.id),/重新保存/);
  await s.team.act('saveCopy',{id:j.id});
  const next=s.team.folder(j.id);
  assert.notEqual(original,next);
  assert.equal(await fs.readFile(f,'utf8'),'用户亲自修改的文件');
  assert.equal(await fs.readFile(join(next,'工作成果.md'),'utf8'),product.document);
  assert.equal(s.runs.length,count);
});
test('a blocked output path cannot mark a project done and a retry only writes verified files',testOptions,async t=>{
  const s=await setup(t);
  const blocker=join(s.profile,'regular-file');
  await fs.writeFile(blocker,'keep');
  s.team.output=blocker;
  const j=await s.run();
  assert.equal(j.stage,'failed');assert.equal(j.root.phase,'verified');assert.equal(j.saved,undefined);
  const calls=s.runs.length;
  s.team.output=join(s.profile,'fixed');
  await s.team.act('saveCopy',{id:j.id});
  assert.equal(j.stage,'done');assert.equal(s.runs.length,calls);
  assert.equal(await fs.readFile(blocker,'utf8'),'keep');
  assert.equal(await fs.readFile(join(s.team.folder(j.id),'工作成果.md'),'utf8'),product.document);
});

test('revised hand-offs and the activity view retire obsolete criteria without disclosing unrelated work',()=>{
  const {affected,currentPlan}=require('../desktop/team/revisions.cjs');
  const {check}=require('../desktop/team/store.cjs');
  const p=plan('codex','codex',[1]);
  p.goal='最终按 21 席验收';
  p.units[1].acceptance='必须 21 席，不加志愿者';
  p.units.push({...p.units[0],title:'另一项工作',brief:'其他成员的私有资料'});
  const project={id:'team-'+'a'.repeat(32),version:1,brief:'需要一个通知',plan:p,leader:'codex',members:['codex'],
    models:{},steps:p.units.map(()=>({generation:1,owner:'codex'})),events:[],replies:[],turns:[],
    root:{generation:0,owner:'codex'},revision:23,
    changes:[{author:'甲',text:'改为 22 席',slot:1,id:18,affects:affected(p.units,1)},
      {author:'乙',text:'再加 2 人，最终改为 24 席',slot:1,id:23,affects:affected(p.units,1)}]};
  const next=currentPlan(check(project));
  assert.match(next.units[1].acceptance,/22 席[\s\S]+24 席$/);
  assert.doesNotMatch(next.goal+JSON.stringify(next.units.slice(0,2)),/21 席|其他成员的私有资料/);
  assert.equal(next.units[2],p.units[2]);
  assert.match(p.units[1].acceptance,/21 席/);
  assert.deepEqual(currentPlan(check(JSON.parse(JSON.stringify(project)))),next);
  project.changes[1].affects=[1,2,3];
  assert.throws(()=>check(project),/storage/);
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
        if(task.description.includes(marker)){
          assert.ok(task.deliverable.includes(marker));
          assert.doesNotMatch(task.deliverable,/21 席/);
        }
        if(task.team.slot===1)old??=task.id;
        if(timing==='child'&&task.team.slot===2&&!changed)await inject(old);
        await r.call('update_task',{action:'accept'});
        await r.call('update_task',{action:'start'});
        const next=task.description.includes(marker);
        return r.call('deliver_result',{summary:next?'共 24 席':'共 21 席',verification:'核算席位'});
      }
      const v=await r.call('read_project');
      if(r.role==='plan'){
        const p=plan('codex','codex',timing==='independent'?[]:[1]);
        p.goal='只交 21 席的通知。';
        for(const u of p.units)u.acceptance='核对 21 席，不列志愿者。';
        return r.call('submit_plan',p);
      }
      if(v.changes.length){
        if(v.scope)assert.ok(v.scope.acceptance.includes(marker));
        if(v.plan){
          assert.doesNotMatch(v.plan.goal,/21 席/);
          for(const [i,u] of v.plan.units.entries()){
            const affected=timing!=='independent'||i===0;
            assert.equal(u.acceptance.includes(marker),affected);
            assert.equal(u.acceptance.includes('21 席'),!affected);
          }
        }
      }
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
      const display=require('../desktop/team/store.cjs').summary(j);
      assert.ok(display.steps[0].acceptance.includes(marker));
      assert.ok(j.plan.units[0].acceptance.includes('21 席'));
      assert.equal((await s.api('tasks/'+old+'/memory')).task.deliverable,j.plan.units[0].acceptance);
      assert.equal((await s.api('tasks/'+j.steps[0].id+'/memory')).task.deliverable,display.steps[0].acceptance);
    }
    const events=(await s.hub.snapshot(0)).events;
    assert.equal(events.filter(e=>e.type==='task.verified'&&e.payload.id===root).length,1);
    assert.equal(events.find(e=>e.type==='task.verified'&&e.payload.id===root).payload.result.summary,j.product.summary);
    await assert.rejects(s.hub.act('memory',{id:root,kind:'change',text:'改为 30 席'}),/已经结束|已结束/);
  });
}

for(const mode of ['at once','partial','same question','several facts per worker']){
  test('concurrent missing inputs are grouped and resumed only when ready: '+mode,testOptions,async t=>{
    const prompts=['请问到场人数是多少？',mode==='same question'?'到场人数是多少?':'在哪里开会？'];
    const s=await setup(t,async r=>{
      if(r.role==='worker'){
        const {task,entries}=await r.call('read_task_memory');
        if(r.round===1){
          await r.call('update_task',{action:'accept'});
          await r.call('update_task',{action:'start'});
          if(mode==='several facts per worker'&&task.team.slot===1)
            await r.call('append_task_memory',{kind:'blocker',text:'开会日期？'});
          return r.call('append_task_memory',{kind:'blocker',text:prompts[task.team.slot-1]});
        }
        const answers=entries.filter(e=>e.kind==='note').map(e=>e.text);
        assert.deepEqual(answers.sort(),(task.team.slot===1?(mode==='several facts per worker'?['周日','五人']:['五人']):
          mode==='same question'?['五人']:['阅览室']).sort());
      }
      return regular(r);
    });
    let j=await s.run();
    assert.equal(j.stage,'waiting');
    const read=()=>s.team.decorate({tasks:[],teamVersion:2}).team.projects[0].questions;
    const queries=read();
    assert.equal(queries.length,mode==='same question'?1:mode==='several facts per worker'?3:2);
    if(mode==='same question')assert.deepEqual(queries[0].slots,[1,2]);
    const counts=()=>['opencode','codex'].map(d=>s.runs.filter(x=>x.role==='worker'&&x.driver===d).length);
    assert.deepEqual(counts(),[1,1]);
    const all=Object.fromEntries(queries.map(q=>[q.id,q.text.includes('人数')?'五人':q.text.includes('日期')?'周日':'阅览室']));
    await assert.rejects(s.run({id:j.id,answers:{'not-a-question':'一次错误提交'}},'resume'),/问题|补充/);
    if(mode==='partial'||mode==='several facts per worker'){
      const key=queries.find(q=>q.text.includes('人数')).id;
      j=await s.run({id:j.id,answers:{[key]:all[key]}},'resume');
      assert.equal(j.stage,'waiting');
      assert.deepEqual(counts(),[mode==='partial'?2:1,1]);
      delete all[key];
      assert.equal(read().some(q=>q.id===key),false);
      s.team.attach();
      assert.equal(read().length,Object.keys(all).length);
    }
    j=await s.run({id:j.id,answers:all},'resume');
    assert.equal(j.stage,'done',j.message);
    assert.deepEqual(counts(),[2,2]);
    assert.equal(read().length,0);
    assert.equal(j.turns.length,9);
  });
}
test('waiting tasks do not prevent the next independent assignment from being reviewed',testOptions,async t=>{
  const s=await setup(t,async r=>{
    if(r.role==='plan'){
      await r.call('read_project');
      const p=plan('codex','codex');
      p.units.push({...p.units[1],title:'依赖第一步',needs:[1]});
      return r.call('submit_plan',p);
    }
    if(r.role==='worker'){
      const {task}=await r.call('read_task_memory');
      if(task.team.slot===1&&r.round===1){
        await r.call('update_task',{action:'accept'}); await r.call('update_task',{action:'start'});
        return r.call('append_task_memory',{kind:'blocker',text:'人数？'});
      }
    }
    return regular(r);
  },async()=>({codex:true}));
  const j=await s.run();
  assert.equal(j.stage,'waiting');
  assert.deepEqual(j.steps.map(step=>step.phase),['waiting','verified','queued']);
  assert.equal((await s.run({id:j.id,answer:'五人'},'resume')).stage,'done');
  assert.equal(j.steps[1].round,1);
});

test('inspect each file and save to a chosen folder after restart, without trusting IPC paths or leaking them into backups',testOptions,async t=>{
  const s=await setup(t);
  const j=await s.run(),calls=s.runs.length,original=s.team.folder(j.id);
  const custom=join(s.profile,'私人目录-不应进入备份-80');
  await fs.mkdir(custom);
  const before=await s.team.act('checkFiles',{id:j.id});
  assert.equal(before.folder,original);
  assert.deepEqual(before.files,[{name:'工作成果.md',status:'intact'}]);
  assert.equal(before.ok,true);
  const file=join(original,'工作成果.md');
  await fs.rename(file,file+'.moved');
  const moved=await s.team.act('checkFiles',{id:j.id});
  assert.equal(moved.ok,false);
  assert.equal(moved.files[0].status,'missing');
  await fs.writeFile(file,'保留自己的批注');
  assert.equal((await s.team.act('checkFiles',{id:j.id})).files[0].status,'changed');
  await assert.rejects(s.team.act('saveAs',{id:j.id,parent:custom}),/未知/);
  assert.deepEqual(await fs.readdir(custom),[]);
  await s.team.saveAs(j.id,custom);
  const next=s.team.folder(j.id);
  assert.equal(require('node:path').dirname(next),custom);
  assert.equal(await fs.readFile(file,'utf8'),'保留自己的批注');
  assert.equal(await fs.readFile(join(next,'工作成果.md'),'utf8'),product.document);
  s.team.attach();
  assert.equal(s.team.folder(j.id),next);
  assert.equal(s.team.decorate({teamVersion:2}).team.projects[0].location,next);
  assert.equal((await s.team.act('checkFiles',{id:j.id})).ok,true);
  assert.equal(s.runs.length,calls);
  const {createBackup,preview,restore}=require('../desktop/team/backup.cjs');
  const archive=await createBackup(s.config.dir,s.profile);
  assert.equal((await fs.readFile(join(archive.dir,'relay.db'))).includes(Buffer.from('私人目录-不应进入备份-80')),false);
  const copy=await restore(archive.dir,s.profile,await preview(archive.dir));
  const {verifyExport}=require('../desktop/team/product.cjs');
  assert.notEqual(verifyExport(join(copy.dir,'成果'),j),next);
});
test('a verified project with a blocked output can recover elsewhere and refuses a redirected folder',testOptions,async t=>{
  const s=await setup(t);
  const blocker=join(s.profile,'此处无法写入');
  await fs.writeFile(blocker,'保留');
  s.team.output=blocker;
  const j=await s.run(),calls=s.runs.length;
  assert.equal(j.stage,'failed');
  assert.equal((await s.team.act('checkFiles',{id:j.id})).ok,false);
  const destination=join(s.profile,'新目录');
  await fs.mkdir(destination);
  await s.team.saveAs(j.id,destination);
  assert.equal(j.stage,'done');
  const current=s.team.folder(j.id);
  await fs.rename(current,current+'-moved');
  try{await fs.symlink(current+'-moved',current,process.platform==='win32'?'junction':'dir');}
  catch(e){
    if(e.code!=='EPERM')throw e;
    t.diagnostic('This sandbox blocks junctions. Test the other unsafe case, a regular file replacing the folder.');
    await fs.writeFile(current,'不是成果目录',{flag:'wx'});
  }
  assert.equal((await s.team.act('checkFiles',{id:j.id})).files[0].status,'unsafe');
  assert.throws(()=>s.team.folder(j.id),/重新保存/);
  assert.equal(await fs.readFile(blocker,'utf8'),'保留');
  assert.equal(s.runs.length,calls);
});

test('a required independent reviewer cannot silently become the leader on reconnect or resume',testOptions,async t=>{
  const detected={codex:true,opencode:true};
  const s=await setup(t,async r=>{
    if(r.role==='final')throw Error('quota');
    return regular(r);
  },async()=>({...detected}));
  const j=await s.run({leader:'codex',members:['codex','opencode'],reviewer:'opencode'});
  assert.equal(j.stage,'failed');
  assert.equal(j.reviewer,'opencode');
  const turns=s.runs.length;
  const status=(await s.team.refresh()).catalog.find(c=>c.id==='opencode');
  assert.equal(status.lastIssue,'quota');
  assert.ok(status.lastSuccess);
  detected.opencode=false;
  const {prefs}=await s.team.refresh();
  assert.equal(prefs.pendingReviewer,'opencode');
  assert.equal(prefs.reviewer,'');
  await assert.rejects(s.team.act('start',{brief:'继续做一份报告'}),/复核/);
  await assert.rejects(s.team.act('resume',{id:j.id}),/复核/);
  assert.equal(s.runs.length,turns);
  assert.equal(j.reviewer,'opencode');
  const explicit=await s.team.act('preferences',{leader:'codex',members:['codex'],reviewer:'codex'});
  assert.equal(explicit.reviewer,'codex');
});
test('availability separates installation, registration and an active connection including expiry and exhausted grants',()=>{
  const known={codex:true,opencode:false,lmstudio:[],ollama:['local'],
    channels:{qwenwork:{mode:'off',reason:'qwen-auth'},dsh:{mode:'native',remaining:0,ready:false,installed:'installed'}}};
  const rows=Object.fromEntries(catalogue(known,{agents:[{harness:'OpenCode'},{harness:'agentrelay-worker'}]}).map(c=>[c.id,c]));
  assert.equal(rows.codex.detected,true);
  assert.equal(rows.codex.connected,false);
  assert.equal(rows.codex.ready,true);
  assert.equal(rows.opencode.registered,true);
  assert.equal(rows.opencode.connected,false);
  assert.equal(rows.opencode.ready,false);
  assert.match(rows.opencode.next,/登记/);
  assert.equal(rows.dsh.ready,false);
  assert.match(rows.dsh.next,/用完/);
  assert.match(rows.qwenwork.next,/过期/);
  assert.equal(rows.ollama.connected,true);
  assert.equal(rows.ollama.mayCharge,false);
  assert.equal(rows.lmstudio.detected,false);
  assert.equal(rows.qwenwork.mayCharge,true);
  assert.match(catalogue({channels:{dsh:{mode:'off',reason:'shift-offline'}}}).find(c=>c.id==='dsh').next,/接班/);
});
test('summary counts a project, real tools and assignments independently of the number of roles',testOptions,async t=>{
  const s=await setup(t);
  await s.run();
  const {projects}=s.team.decorate({teamVersion:2}).team;
  assert.equal(projects.length,1);
  assert.equal(projects[0].steps.length,2);
  assert.deepEqual(projects[0].tools.map(x=>x.driver).sort(),['codex','opencode']);
  assert.deepEqual(projects[0].tools.find(x=>x.driver==='codex').roles.sort(),['final','merge','plan','review','worker']);
});

test('offline automatic teamwork runs in a separate temporary Hub, proves the rework and saves only a verified example',testOptions,async t=>{
  const {experience}=require('../desktop/team/experience.cjs');
  const s=await setup(t);
  const start=await s.hub.snapshot(0);
  const before=await fs.readdir(s.profile);
  const {data,save}=await experience(runtime);
  assert.deepEqual(await fs.readdir(s.profile),before);
  const end=await s.hub.snapshot(0);
  assert.deepEqual(end.events,start.events);
  assert.equal(s.runs.length,0);
  assert.equal(s.team.ctx.jobs.size,0);
  assert.equal(data.trace.length,9);
  assert.ok(data.trace.every((n,i)=>n>0&&n<=data.events&&(!i||n>data.trace[i-1])));
  assert.match(data.wrong,/19 席/);
  assert.match(data.correction,/少算了 2/);
  assert.match(data.right,/21/);
  assert.deepEqual(data.rows.at(-1),['总座位','21']);
  assert.equal(/token\.txt|relay\.db|session|[a-z]:\\\\/i.test(JSON.stringify(data)),false);
  const one=save(s.profile),two=save(s.profile);
  assert.notEqual(one,two);
  const content=await fs.readFile(join(one,'notice.html'),'utf8');
  assert.ok(content.includes(data.notice));
  assert.doesNotMatch(content,/<script|https?:|<iframe/i);
  assert.equal(await fs.readFile(join(two,'seats.csv'),'utf8'),data.rows.map(row=>row.join(',')).join('\r\n')+'\r\n');
  for(const f of data.files)assert.equal(require('node:crypto').createHash('sha256').update(await fs.readFile(join(two,f.name))).digest('hex'),f.sha256);
  await assert.rejects(experience(runtime,AbortSignal.abort()),/abort/i);
});

test('review keeps the original question and answer events after a change, without forwarding private notes or session IDs',testOptions,async t=>{
  let asked=false,revised=false,original,received;
  const s=await setup(t,async r=>{
    if(r.role==='worker'&&!asked){
      const {task}=await r.call('read_task_memory');
      if(task.team.slot===1){
        original=task.id;asked=true;
        await r.call('update_task',{action:'accept'});
        await r.call('update_task',{action:'start'});
        return r.call('append_task_memory',{kind:'blocker',text:'预留几份？'});
      }
    }
    if(r.role==='plan'){await r.call('read_project');return r.call('submit_plan',plan('codex','codex'));}
    if(r.role==='final'){
      const v=await r.call('read_project');
      if(!revised){
        await s.hub.act('memory',{id:original,kind:'change',text:'再补充一名读者。',request_id:'change-origin'});
        revised=true;
      }else received=v;
      return r.call('review_delivery',pass);
    }
    return regular(r);
  },async()=>({codex:true}));
  const j=await s.run();
  assert.equal(j.stage,'waiting');
  await s.hub.act('memory',{id:original,kind:'memo',text:'不外发的个人批注',request_id:'private-origin'});
  await s.run({id:j.id,answer:'预留三份。'},'resume');
  assert.equal(j.stage,'done',j.message);
  const entries=(await s.api('tasks/'+original+'/memory')).entries;
  const b=entries.find(e=>e.kind==='blocker'),a=entries.find(e=>e.text==='预留三份。');
  assert.notEqual(original,j.steps[0].id);
  assert.deepEqual(received.supplements[0].source,{taskId:original,generation:0,assignment:entries[0].id,assignedAt:entries[0].ts,
    event:b.id,at:b.ts,by:b.author,replyEvent:a.id,repliedAt:a.ts});
  assert.doesNotMatch(JSON.stringify(received),/不外发的个人批注|session-/);
  assert.equal(received.approved[0].workerRuns.tool,'codex');
  assert.equal(received.approved[1].workerRuns.tool,'codex');
  assert.notEqual(received.approved[0].workerRuns.sessions[0],received.approved[1].workerRuns.sessions[0]);
  s.team.attach();
  assert.deepEqual(s.team.decorate({teamVersion:2}).team.projects[0].supplements,received.supplements);
});

test('everyday direct mode sends one request, keeps a real delivery, checks files and resumes after restart',testOptions,async t=>{
  const s=await setup(t,async r=>{
    assert.equal(r.driver,'codex');
    assert.equal(r.role,'merge');
    const data=await r.call('read_project');
    assert.equal(data.mode,'direct');
    assert.deepEqual(data.plan.units,[]);
    await r.call('write_product',{name:'欢迎词.txt',text:'欢迎来图书馆。'});
    return r.call('submit_product',product);
  });
  const j=await s.run({mode:'direct',leader:'codex',members:['codex'],limit:1,requirements:{names:'欢迎词.txt'}});
  assert.equal(j.stage,'done',j.message);assert.equal(j.steps.length,0);
  assert.equal(s.runs.length,1);assert.equal(j.root.review.local,true);
  assert.equal((await s.api('tasks')).length,1);
  assert.equal((await s.api('tasks'))[0].status,'verified');
  assert.ok(s.team.inspect(j).ok);
  s.team.attach();
  const view=s.team.decorate(await s.hub.snapshot()).team.projects[0];
  assert.equal(view.mode,'direct');assert.equal(view.result.summary,product.summary);
  assert.equal(view.usage.sent,1);assert.equal(view.usage.needed,0);
  await assert.rejects(s.team.act('start',{mode:'direct',brief:'只有一人',leader:'codex',reviewer:'opencode',members:['codex','opencode']}),/直接做|复核/);
});
test('everyday draft, queue cancellation and sequential start do not let a duplicate click launch a call',testOptions,async t=>{
  let unblock;const hold=new Promise(r=>{unblock=r;});
  const order=[];const s=await setup(t,async r=>{
    const info=await r.call('read_project');order.push(info.requirement);
    if(info.requirement==='first')await hold;
    return r.call('submit_product',product);
  });
  const args={mode:'direct',leader:'codex',members:['codex'],limit:2};
  const draft=await s.team.act('draft',{...args,brief:'first'});
  s.team.attach();assert.equal(s.team.ctx.jobs.get(draft.id).stage,'draft');
  assert.equal(s.runs.length,0);
  await s.team.act('start',{...args,brief:'first',draftId:draft.id});
  const a=s.team.active.promise;
  const second=await s.team.act('enqueue',{...args,brief:'second'});
  const last=await s.team.act('enqueue',{...args,brief:'cancel'});
  assert.equal(s.team.ctx.jobs.get(second.id).stage,'queued');
  await s.team.act('cancel',{id:last.id});
  await assert.rejects(s.team.act('resume',{id:last.id}));
  unblock();await a;
  for(let i=0;i<140&&s.team.ctx.jobs.get(second.id).stage!=='done';i++)await delay(35);
  assert.deepEqual(order,['first','second']);assert.equal(s.team.ctx.jobs.get(last.id).stage,'cancelled');
  assert.equal(s.team.ctx.jobs.get(second.id).stage,'done');
  assert.equal([...s.team.ctx.jobs.values()].filter(j=>j.stage==='draft').length,0);
  assert.equal(s.team.active,null);
  await s.team.act('archive',{id:second.id,value:true});
  assert.ok(s.team.ctx.jobs.get(second.id).archived);
  await s.team.act('archive',{id:second.id,value:false});
  assert.ok(!s.team.ctx.jobs.get(second.id).archived);
});
test('everyday queued work loses auto-start on restart, and project limits are not extended implicitly',testOptions,async t=>{
  const s=await setup(t);
  for(const limit of [1,5,6]){
    await assert.rejects(s.run({limit}),/完整协作至少需要 7 轮/);
    await assert.rejects(s.run({limit},'enqueue'),/至少需要 7 轮/);
  }
  assert.equal(s.runs.length,0);
  const j=await s.run({limit:5,planOnly:true});
  assert.equal(j.stage,'paused');assert.equal(s.runs.length,1);assert.match(j.message,/项目.*轮/);
  await s.run({id:j.id},'resume');assert.equal(s.runs.length,1);
  await s.team.act('setLimit',{id:j.id,limit:8});
  await s.run({id:j.id},'resume');assert.equal(j.stage,'done');assert.equal(s.runs.length,7);
  const {id}=await s.team.act('draft',{brief:'写一份通知',leader:'codex'});
  const item=s.team.ctx.jobs.get(id);
  item.stage='queued';s.team.save(s.team.ctx,item);
  s.team.attach();await delay(100);
  assert.equal(s.team.ctx.jobs.get(id).stage,'paused');
  assert.equal(s.runs.length,7);
});
test('unsupported deliveries stay editable in drafts, while starting or queuing never sends a request',testOptions,async t=>{
  const s=await setup(t);
  const fields={brief:'提交方案.doc和预算.xls。',mode:'direct',leader:'codex',members:['codex']};
  const {id}=await s.team.act('draft',fields);
  assert.deepEqual(s.team.ctx.jobs.get(id).criteria.unsupported,['Word','Excel']);
  for(const action of ['start','enqueue'])await assert.rejects(s.run({...fields,draftId:id},action),/Word、Excel/);
  assert.equal(s.runs.length,0);
  assert.equal(s.team.ctx.jobs.get(id).stage,'draft');
});
test('a one-round plan extends only by the confirmed shortfall once and keeps the approved work',testOptions,async t=>{
  const s=await setup(t);
  const job=await s.run({limit:1,planOnly:true}),id=job.id,updated=job.updated;
  assert.equal(job.stage,'paused');assert.equal(s.runs.length,1);
  for(const extend of [{from:1,to:8,updated},{from:1,to:7,updated:'stale'},{from:2,to:7,updated}]){
    await assert.rejects(s.team.act('resume',{id,extend}),/变化/);
    assert.equal(job.limit,1);assert.equal(s.runs.length,1);
  }
  await s.run({id,extend:{from:1,to:7,updated}},'resume');
  assert.equal(job.stage,'done',job.message);assert.equal(job.limit,7);
  assert.equal(s.runs.length,7);assert.equal(s.runs.filter(t=>t.role==='plan').length,1);
  assert.equal(job.feeFen,null);assert.equal(job.harnessFen,null);
});
test('answers are validated before a one-round extension is applied and sent exactly once',testOptions,async t=>{
  const s=await setup(t,async r=>{
    const d=await r.call('read_project');
    if(!d.supplements.length)return r.call('ask_owner',{question:'请确认活动集合地点。'});
    assert.equal(d.supplements.length,1);
    assert.equal(d.supplements[0].answer,'北门');
    return r.call('submit_product',product);
  });
  const j=await s.run({mode:'direct',leader:'codex',members:['codex'],limit:1});
  assert.equal(j.stage,'waiting',j.message);
  const args={id:j.id,extend:{from:1,to:2,updated:j.updated}};
  const answer=j.questions?.[0]?.id||j.question?.id;
  assert.ok(answer);
  await assert.rejects(s.team.act('resume',{...args,answers:{[answer]:'  '}}));
  assert.equal(j.limit,1);assert.equal(j.replies.length,0);
  await s.run({...args,answers:{[answer]:'北门'}},'resume');
  assert.equal(j.stage,'done',j.message);assert.equal(j.replies.length,1);
  assert.equal(j.limit,2);assert.equal(s.runs.length,2);
});
test('everyday direct output with wrong columns stops at its limit and never passes local checks',testOptions,async t=>{
  const s=await setup(t,async r=>{
    await r.call('read_project');
    await r.call('write_product',{name:'表.csv',text:'wrong\n2'});
    return r.call('submit_product',product);
  });
  const j=await s.run({leader:'codex',members:['codex'],mode:'direct',limit:1,requirements:{names:'表.csv',columns:'人数'}});
  assert.equal(j.stage,'paused',j.message);assert.ok(!j.checks.ok);assert.equal(j.turns.length,1);
  assert.notEqual((await s.api('tasks'))[0].status,'verified');
});

test('selected sources pin an exact CSV version, row and column set. Private fields never enter another tool or the Hub',testOptions,async t=>{
  const got=[],s=await setup(t,async r=>{
    const data=await r.call(r.role==='worker'?'read_task_memory':'read_project');
    got.push({role:r.role,driver:r.driver,view:JSON.stringify(data)});
    return regular(r);
  });
  const first=join(s.profile,'名单.csv'),second=join(s.profile,'第二版','名单.csv');
  await fs.mkdir(join(s.profile,'第二版'));
  await fs.writeFile(first,'组别,人数,电话\n旧版,117,私人联系');
  await fs.writeFile(second,'组别,人数,电话\n"甲,班",7,不可共享\n乙班,9,不发送\n丙班,6,保密');
  const a=s.team.openMaterial(first),b=s.team.openMaterial(second);
  assert.equal(a.name,b.name);assert.notEqual(a.hash,b.hash);
  assert.doesNotMatch(JSON.stringify(b),/不可共享|不发送|Users/);
  const cut=await s.team.act('preview',{handle:b.handle,columns:[0,1],first:1,last:2});
  assert.match(cut.text,/甲,班/);assert.doesNotMatch(cut.text,/电话|旧版|不可共享|不发送|丙班/);
  await fs.writeFile(second,'组别,人数\n换了,99');
  const fields={sources:[{token:cut.token,allow:['codex']}],leader:'codex',members:['codex','opencode']};
  const j=await s.run(fields);
  assert.equal(j.stage,'done',j.message);
  assert.ok(got.some(g=>g.driver==='codex'&&g.role==='worker'&&g.view.includes('甲,班')));
  assert.ok(got.every(g=>!g.view.includes('不可共享')&&!g.view.includes('换了')));
  assert.ok(got.filter(g=>g.driver==='opencode').every(g=>!g.view.includes('甲,班')));
  assert.doesNotMatch(JSON.stringify(await s.hub.snapshot()),/甲,班|不发送|不可共享/);
  assert.doesNotMatch(JSON.stringify(j),/不发送|不可共享|换了|旧版|\\Users\\/);
  assert.equal(j.sources[0].hash,b.hash);
  await assert.rejects(s.team.act('preview',{handle:first,columns:[0],first:1,last:1}));
  await assert.rejects(s.team.act('start',{...fields,brief:'检查名单',reviewer:'opencode'}),/复核|重新/);
  await s.team.act('withdraw',{id:j.id,ref:j.sources[0].ref});
  assert.ok(j.sources[0].revoked);assert.ok(!j.sources[0].text);
  s.team.attach();
  assert.ok(!s.team.ctx.jobs.get(j.id).sources[0].text);
});
test('selected sources support plain text lines, explicit pin reuse and removal from outstanding drafts',testOptions,async t=>{
  const s=await setup(t);
  const file=join(s.profile,'说明.md');await fs.writeFile(file,'不能发\n周日上午\n不能传');
  const b=s.team.openMaterial(file);
  const cut=await s.team.act('preview',{handle:b.handle,first:2,last:2});
  assert.equal(cut.text,'周日上午');
  await assert.rejects(s.team.act('preview',{handle:b.handle,first:0,last:2}));
  assert.throws(()=>s.team.openMaterial(join(s.profile,'data','relay.db')));
  const bad=join(s.profile,'坏.txt');await fs.writeFile(bad,Buffer.from([0,255,1]));
  assert.throws(()=>s.team.openMaterial(bad));
  const j=await s.run();
  const pin=await s.team.act('pin',{id:j.id,text:'日期按周日 10 点，地点留待确认'});
  assert.equal((await s.team.act('pins'))[0].id,pin.id);
  const ref=await s.team.act('choosePin',{id:j.id,pin:pin.id});
  const args={brief:'新活动',leader:'codex',members:['codex'],sources:[{token:ref.token,allow:['codex']}]};
  const {id}=await s.team.act('draft',args);
  const draft=s.team.ctx.jobs.get(id);
  assert.match(draft.sources[0].text,/周日/);
  await s.team.act('unpin',{id:j.id,pin:pin.id});
  assert.equal((await s.team.act('pins')).length,0);
  assert.ok(draft.sources[0].revoked&&!draft.sources[0].text);
  await assert.rejects(s.team.act('start',args),/撤回|重新/);
  assert.ok(!(await s.run()).sources?.length);
});
test('selected sources prevent a restricted handoff and never silently replace a required participant',testOptions,async t=>{
  const s=await setup(t,async r=>{
    if(r.role==='plan'){await r.call('read_project');return r.call('submit_plan',plan('codex','opencode',[1]));}
    return regular(r);
  });
  const file=join(s.profile,'说明.txt');await fs.writeFile(file,'只给负责人处理');
  const handle=s.team.openMaterial(file).handle;
  const {token}=await s.team.act('preview',{handle,first:1,last:1});
  const j=await s.run({leader:'codex',members:['codex','opencode'],sources:[{token,allow:['codex']}]});
  assert.equal(j.stage,'paused');assert.match(j.message,/资料/);assert.equal(s.runs.length,1);
  const z=await setup(t,async r=>{if(r.driver==='opencode')throw Error('quota');return regular(r);});
  const blocked=await z.run({strictTeam:true,leader:'codex',members:['codex','opencode']});
  assert.notEqual(blocked.stage,'done');assert.equal(blocked.steps[0].owner,'opencode');
});

test('workspace feed only sends the opened document and joins cursor updates without duplicate history',testOptions,async t=>{
  const {WorkFeed}=require('../desktop/team/board.cjs');
  const ui=require('../desktop/ui/updates.js');
  const s=await setup(t);
  const feed=new WorkFeed(s.hub,s.pickup,s.team);
  const j=await s.run({leader:'codex',members:['codex'],mode:'direct'});
  let view={};
  async function sync(full=false,project=''){
    const req=ui.state(view,full,project);
    const data=await feed.read(req);
    view=ui.apply(view,data,req);
    return data;
  }
  const first=await sync();
  assert.ok(view.team.projects[0].compact);
  assert.doesNotMatch(JSON.stringify(view.team),/五人去图书馆/);
  assert.equal(view.events.length,0);assert.ok(first.reset);
  assert.deepEqual(await sync(),{unchanged:true});
  await sync(false,j.id);
  assert.equal(view.team.projects[0].result.document,product.document);
  assert.equal(view.team.projects[0].mode,'direct');
  await sync(true);
  const count=view.events.length;
  const actor=view.agents[0].id;
  await s.api('tasks/'+j.root.id+'/memory',{agent:actor,kind:'note',text:'后来加了一条备注'});
  const up=await sync(true);
  assert.equal(up.tasks.length,1);assert.equal(view.events.length,count+1);
  assert.equal(view.tasks[0].memory.latest.text,'后来加了一条备注');
  assert.deepEqual(await sync(true),{unchanged:true});
  assert.equal(new Set(view.events.map(e=>e.id)).size,count+1);
  await sync(false);
  assert.equal(view.events.length,0);
  await s.hub.open(s.config);
  view={};await sync(true);
  const all=await s.hub.snapshot(0);
  assert.deepEqual(view.events,all.events);assert.equal(view.tasks.length,all.tasks.length);
  assert.equal(view.team.projects[0].stage,'done');
});

test('restoring a workspace keeps only selected material, pins, archives and offline drafts without granting new consent',testOptions,async t=>{
  const {createBackup,preview,restore,status,delta}=require('../desktop/team/backup.cjs');
  const s=await setup(t,async r=>{
    const proj=await r.call('read_project');
    assert.equal(proj.materials[0].text,'只保存这行');
    return r.call('submit_product',product);
  });
  const offline=await s.team.act('draft',{brief:'离线时先记下来',unassigned:true,mode:'direct'});
  const f=join(s.profile,'备忘.md');
  await fs.writeFile(f,'不要分享这行\n只保存这行');
  const {handle}=s.team.openMaterial(f);
  const {token}=await s.team.act('preview',{handle,first:2,last:2});
  const j=await s.run({leader:'codex',members:['codex'],mode:'direct',sources:[{token,allow:['codex']}]});
  assert.equal(j.stage,'done',j.message);
  const pin=await s.team.act('pin',{id:j.id,text:'以后只用两句'});
  await s.team.act('archive',{id:j.id,value:true});
  const snapshot=await createBackup(s.config.dir,s.profile);
  const approved=await preview(snapshot.dir);
  assert.equal(approved.counts.drafts,1);assert.equal(approved.counts.archived,1);
  assert.equal(approved.counts.sources,1);assert.equal(approved.counts.pins,1);
  assert.match(delta(null,approved.counts),/资料片段/);
  const next=await restore(snapshot.dir,s.profile,approved);
  assert.deepEqual(status(next.dir),status(s.config.dir));
  await s.hub.open({dir:next.dir,port:s.config.port});
  const draft=s.team.ctx.jobs.get(offline.id),restored=s.team.ctx.jobs.get(j.id);
  assert.equal(draft.stage,'draft');assert.equal(draft.leader,'');
  assert.equal((await s.team.act('pins'))[0].id,pin.id);
  assert.ok(restored.archived&&s.team.inspect(restored).ok);
  assert.doesNotMatch(JSON.stringify(restored),/不要分享这行/);
  assert.equal(restored.sources[0].text,'只保存这行');
  await s.team.act('cancel',{id:offline.id});
  await assert.rejects(s.team.act('resume',{id:offline.id}));
  assert.equal(s.runs.length,1);
});
test('an automatic queue never launches the OpenCode desktop or silently replaces an offline tool',testOptions,async t=>{
  let allowed;
  const s=await setup(t,async r=>{
    allowed=r.allowLaunch;
    throw Error('opencode-offline');
  });
  const {id}=await s.team.act('enqueue',{brief:'写一个标题',leader:'opencode',members:['opencode'],mode:'direct'});
  const j=s.team.ctx.jobs.get(id);
  for(let i=0;i<120&&j.stage!=='paused';i++)await delay(30);
  assert.equal(j.stage,'paused',j.message);
  assert.match(j.message,/弹出/);assert.equal(allowed,false);assert.equal(s.runs.length,1);
  assert.ok(j.turns[0].localStop);
});

test('total seat aliases use one target, distinguish group rows, and reconcile the actual counts',()=>{
  const {checkProduct,contract,explicit}=require('../desktop/team/acceptance.cjs');
  const job={brief:'共需 21 席。交付 notice.html 和 seats.csv。',changes:[{text:'志愿者单列。核对数字：总座数=8+6+5+2+3。'}]};
  assert.deepEqual(contract(job).numbers.map(n=>[n.label,n.value]),[['总座数',24]]);
  assert.throws(()=>explicit({numbers:'总座数=24\n座位总数=21'}),/不同的数字/);
  const inspect=(name,parts='读者,19\n备用席,2\n志愿者,3',total=24,body='总席位数为 24',doc='| 一组 | 8 人 | 8 席 |\n| 备用席 | — | 2 席 |\n| **总座数** | | **24 席** |')=>{
    const files=[];
    addFile(files,'notice.html','<html><body>每人 1 席。请留出 2 个备用席。<table><tr><th>一组</th><td>8 人</td><td>8 席</td></tr><tr><th>备用席</th><td>—</td><td>2 席</td></tr><tr><td>志愿者</td><td>3 人</td><td>3 席</td></tr></table><p>'+body+'</p></body></html>');
    addFile(files,'seats.csv','类别,座位数\n'+parts+'\n'+name+','+total);
    return checkProduct(job,{files,summary:'总座数 24 席',document:doc});
  };
  for(const name of ['总座数','总座位数','总席位数','总席数','合计','座位合计','席位总数']){
    assert.equal(inspect(name).ok,true,name);
    assert.match(inspect(name,'读者,19\n备用,2').errors.join(' '),/分项合计.*21/);
    assert.match(inspect(name,undefined,21).errors.join(' '),/seats.csv.*21/);
  }
  assert.equal(inspect('总座数','读者,19 席\n备用,２席\n志愿者,3').ok,true);
  assert.equal(inspect('总座数','读者,19\n备用,2\n志愿者,待补').ok,false);
  assert.match(inspect('总座数',undefined,24,'总座位数为 21').errors.join(' '),/notice.html.*21/);
  assert.equal(inspect('总座数',undefined,24,undefined,'共 19 个座位。总座数 24 席。').ok,false);
  job.requirements={numbers:'座位数=21'};
  assert.equal(inspect('总座数').ok,true);
});

test('required members survive drafts and a disconnect stops resume before any new call',testOptions,async t=>{
  let online=true;
  const s=await setup(t,regular,async()=>({codex:true,opencode:online,opened:online}));
  const fields={leader:'codex',strictTeam:true,members:['codex','opencode'],limit:1};
  for(const action of ['draft','start','enqueue'])
    await assert.rejects(s.run({...fields,members:['codex']},action),/至少选择两款/);
  const draft=await s.run(fields,'draft');
  assert.equal(draft.strictTeam,true);
  assert.equal(s.runs.length,0);
  await assert.rejects(s.run({...fields,draftId:draft.id}),/至少需要 7 轮/);
  const j=await s.run({...fields,draftId:draft.id,planOnly:true});
  assert.equal(j.stage,'paused',j.message);
  assert.equal(j.id,draft.id);
  const used=s.runs.length;
  await s.team.act('setLimit',{id:j.id,limit:20});
  online=false;
  await assert.rejects(s.run({id:j.id},'resume'),/指定成员.*OpenCode/);
  assert.equal(s.runs.length,used);
  assert.deepEqual(j.members,['codex','opencode']);
  online=true;
  await s.run({id:j.id},'resume');
  assert.equal(j.stage,'done',j.message);
  assert.ok(s.runs.some(r=>r.driver==='opencode'&&r.role==='worker'));
});

test('waiting projects can end, persist costs and private replies, then reopen only on request',testOptions,async t=>{
  const {persist}=require('../desktop/team/departure.cjs');
  const {overview}=require('../desktop/team/board.cjs');
  const {usage}=require('../desktop/team/usage.cjs');
  const s=await setup(t,async r=>{
    if(r.role==='merge'&&r.round===1){
      await r.call('read_project');return r.call('ask_owner',{question:'在哪里集合？'});
    }
    return regular(r);
  });
  const j=await s.run({mode:'direct',leader:'codex',members:['codex'],limit:5});
  assert.equal(j.stage,'waiting');assert.equal(overview(j).attention,'answer');
  const id=j.id,before=s.runs.length,question=j.question.id;
  await assert.rejects(s.team.act('end',{id,updated:'old'}),/刷新/);
  await persist(s.team,{replies:[{id,question,value:'在北门'}],draft:{unassigned:true,brief:'没有发出的需求'}});
  assert.equal(j.replies.length,0);
  assert.doesNotMatch(JSON.stringify(overview(j)),/在北门/);
  assert.deepEqual(await s.team.act('search',{query:'北门',deep:true}),[]);
  await s.team.act('end',{id,updated:j.updated});
  assert.equal(j.stage,'ended');assert.equal(overview(j).attention,'');
  assert.equal(usage(j).needed,0);
  await s.team.act('archive',{id,value:true});
  await s.team.close();
  const restored=new Team({hub:s.hub,pickup:s.pickup,profile:s.profile,drivers:s.team.drivers,detect:s.team.detect});
  t.after(()=>restored.close());
  const old=restored.ctx.jobs.get(id);
  assert.equal(old.stage,'ended');assert.equal(old.archived,true);assert.equal(old.unsent[0].value,'在北门');
  assert.equal(usage(old).used,usage(j).used);
  await assert.rejects(restored.act('resume',{id,answer:'提前执行'}),/无需继续/);
  assert.ok([...restored.ctx.jobs.values()].some(r=>r.stage==='draft'&&r.brief==='没有发出的需求'));
  await restored.act('reopen',{id,updated:old.updated});
  assert.equal(old.archived,false);assert.equal(old.stage,'waiting');assert.equal(s.runs.length,before);
  await restored.act('resume',{id,answer:'在北门'});await restored.active?.promise;
  assert.equal(old.stage,'done',old.message);assert.equal(old.unsent.length,0);
  assert.deepEqual(await restored.act('search',{query:'北门'}),[]);
  assert.deepEqual(await restored.act('search',{query:'北门',deep:true}),[{id,hits:['历史回答']}]);
});

test('follow-up material reaches the blocked unit and reviewers but preserves the other verified unit',testOptions,async t=>{
  let attached;
  const s=await setup(t,async r=>{
    if(r.role==='worker'){
      const {task,materials}=await r.call('read_task_memory');
      if(task.team.slot===1&&r.round===1){
        await r.call('update_task',{action:'accept'});await r.call('update_task',{action:'start'});
        return r.call('append_task_memory',{kind:'blocker',text:'需要实际名单'});
      }
      if(task.team.slot===1)attached=materials;
    }
    return regular(r);
  });
  const j=await s.run({leader:'codex',members:['codex','opencode']});
  assert.equal(j.stage,'waiting');assert.equal(j.steps[1].phase,'verified');
  const id=j.id,file=join(s.profile,'名单.csv');
  await fs.writeFile(file,'名字,备注\n小王,私人备注\n小李,不选这行');
  const {token}=await s.team.act('preview',{handle:s.team.openMaterial(file).handle,first:1,last:1,columns:[0]});
  const input={id,updated:j.updated,question:j.question.id,source:{token,allow:['codex','opencode']}};
  const n=s.runs.length;
  await assert.rejects(s.team.act('replyFile',{...input,question:'stale'}),/已变化/);
  await assert.rejects(s.team.act('replyFile',{...input,source:{token,allow:['codex']}}),/所有成员/);
  await s.team.act('replyFile',input);
  assert.equal(s.runs.length,n);assert.equal(j.stage,'waiting');
  assert.equal(j.sources[0].responseTo,input.question);
  const {selected}=require('../desktop/team/materials.cjs');
  assert.deepEqual(selected(j,'opencode',false,2),{});
  assert.match(selected(j,'codex').materials[0].text,/小王/);
  assert.doesNotMatch(JSON.stringify(j),/私人备注|不选这行/);
  await s.run({id,answer:'已附名单'},'resume');
  assert.equal(j.stage,'done',j.message);assert.match(attached[0].text,/小王/);
  assert.equal(j.steps[1].round,1);assert.equal(j.steps[0].round,2);
  assert.deepEqual(await s.team.act('search',{query:'小王',deep:true}),[]);
  await assert.rejects(s.team.act('replyFile',input),/已变化/);
});

test('new versions carry a manifest through drafts, never implicitly resend an old file',testOptions,async t=>{
  const s=await setup(t),file=join(s.profile,'原始名单.txt');
  const options={mode:'direct',leader:'codex',reviewer:'codex',members:['codex']};
  await fs.writeFile(file,'旧版片段\n不选');
  const {token}=await s.team.act('preview',{handle:s.team.openMaterial(file).handle,first:1,last:1});
  const j=await s.run({...options,sources:[{token,allow:['codex']}]});
  const {ref,hash}=j.sources[0],edition={parent:j.id,items:[{ref,status:'pending'}]};
  const draft=await s.run({...options,edition},'draft');
  assert.equal(draft.edition.number,2);assert.equal(draft.sources.length,0);
  assert.doesNotMatch(JSON.stringify(draft),/旧版片段/);
  const next={...options,draftId:draft.id,edition};
  await assert.rejects(s.run(next),/待确认/);
  await assert.rejects(s.run(next,'enqueue'),/待确认/);
  await assert.rejects(s.run({...options,draftId:draft.id}),/待确认/);
  assert.equal(s.runs.length,1);
  const prior=await s.team.act('prior',{id:j.id,hash,ref});
  assert.equal(prior.text,'旧版片段');
  const sources=[{token:prior.token,allow:['codex'],priorRef:ref}];
  const reusable=await s.run({...next,sources},'draft');
  const result=await s.team.act('loadDraft',{id:reusable.id});
  const second=await s.run({...next,sources:result.sources});
  assert.equal(second.stage,'done',second.message);assert.equal(second.edition.items[0].status,'reuse');
  assert.equal(second.sources[0].text,'旧版片段');assert.notEqual(second.sources[0].ref,ref);
  const skipped=await s.run({...options,edition:{parent:j.id,items:[{ref,status:'skip'}]}});
  assert.equal(skipped.edition.number,3);assert.equal(skipped.sources.length,0);
  await s.team.act('withdraw',{id:j.id,ref});
  await assert.rejects(s.team.act('prior',{id:j.id,ref,hash}),/撤回/);
  await assert.rejects(s.run({...options,edition,sources}),/撤回/);
});

test('local search includes archives and pin withdrawals and never returns paragraphs or sends requests',testOptions,async t=>{
  const s=await setup(t,async r=>{
    await r.call('read_project');
    await r.call('write_product',{name:'Merit.csv',text:'栏目,数值\n北门,8'});
    return r.call('submit_product',{...product,document:'明早见面，另见附件。'});
  });
  const j=await s.run({mode:'direct',leader:'codex',members:['codex']});
  assert.equal(j.stage,'done',j.message);
  const {id}=j;
  const pin=await s.team.act('pin',{id,text:'入口在图书馆南侧'});
  const search=(query,deep=false)=>s.team.act('search',{query,deep});
  await s.team.act('archive',{id,value:true});
  for(const [word,hit] of [['报告','标题'],['MERIT','文件名'],['图书馆','已确认约定'],['五人','结果摘要']])
    assert.deepEqual(await search(word),[{id,hits:[hit]}]);
  assert.deepEqual(await search('北门'),[]);
  assert.deepEqual(await search('北门',true),[{id,hits:['成果正文']}]);
  assert.deepEqual(await search('明早',true),[{id,hits:['成果正文']}]);
  await s.team.act('unpin',{id,pin:pin.id});
  assert.deepEqual(await search('图书馆'),[]);assert.deepEqual(await s.team.act('pins'),[]);
  assert.equal(s.runs.length,1);
});

test('require every selected tool pauses before assignment, while optional work records absences',testOptions,async t=>{
  const {participation}=require('../desktop/team/workspace.cjs');
  const s=await setup(t,async r=>{
    if(r.role!=='plan')return regular(r);
    await r.call('read_project');return r.call('submit_plan',plan('codex','codex'));
  });
  const fields={leader:'codex',members:['codex','opencode']};
  const strict=await s.run({...fields,strictTeam:true});
  assert.equal(strict.stage,'paused');assert.equal(strict.root.id,undefined);
  assert.match(strict.message,/遗漏/);assert.equal(s.runs.length,1);
  await s.team.act('adjust',{id:strict.id,owners:['opencode','codex']});
  await s.run({id:strict.id},'resume');
  assert.equal(strict.stage,'done');assert.match(participation(strict)[1].roles.join(),/核算人数/);
  const flex=await s.run(fields);
  assert.equal(flex.stage,'done');assert.match(participation(flex)[1].reason,/没有分配/);
});

test('privacy removes only confirmed local project records, refreshes replay and leaves exports and older backups unchanged',testOptions,async t=>{
  const {createBackup,preview,restore}=require('../desktop/team/backup.cjs');
  const {WorkFeed}=require('../desktop/team/board.cjs');
  const ui=require('../desktop/ui/updates.js');
  const s=await setup(t);
  const feed=new WorkFeed(s.hub,s.pickup,s.team);
  const file=join(s.profile,'名单.txt');
  await fs.writeFile(file,'private-list-ZA331');
  const {handle}=s.team.openMaterial(file);
  const part=await s.team.act('preview',{handle,first:1,last:1});
  const fields={brief:'private-title-ZA331',leader:'codex',members:['codex','opencode'],sources:[{token:part.token,allow:['codex','opencode']}]};
  const j=await s.run(fields);
  assert.equal(j.stage,'done',j.message);
  const exported=s.team.folder(j.id),publicJob=await s.run({brief:'不相关的另一项'});
  const info=()=>({id:j.id,updated:j.updated});
  const first=await s.team.act('previewRemoval',info());
  assert.equal(first.tasks,3);assert.ok(first.events>=10);assert.equal(first.materials,1);
  await s.team.act('pin',{id:j.id,text:'private-note-ZA331'});
  await assert.rejects(s.team.act('removeProject',{...info(),nonce:first.nonce,confirm:true,keep:true}));
  const backup=await createBackup(s.config.dir,s.profile);
  const snap=await feed.read({full:true,project:j.id});
  const before=ui.apply({},snap,{full:true,project:j.id});
  assert.ok(before.tasks.some(t=>t.team?.id===j.id));
  const args={...info(),nonce:(await s.team.act('previewRemoval',info())).nonce,confirm:true,keep:true};
  const n=s.runs.length;
  const done=await s.team.act('removeProject',args);
  assert.ok(done.kept);
  await assert.rejects(s.team.act('removeProject',args));
  assert.equal(s.team.ctx.jobs.has(j.id),false);
  assert.equal((await s.team.act('search',{query:'ZA331',deep:true})).length,0);
  assert.ok(s.team.ctx.jobs.has(publicJob.id));
  assert.equal(s.runs.length,n);assert.equal(await fs.readFile(file,'utf8'),'private-list-ZA331');
  assert.ok((await fs.readdir(exported)).length);
  await assert.rejects(s.team.act('preview',{handle,first:1,last:1}));
  await assert.rejects(s.team.act('draft',fields));
  const delta=await feed.read(ui.state(before,true,j.id));
  assert.ok(delta.reset);assert.doesNotMatch(JSON.stringify(delta),/ZA331/);
  assert.ok(delta.tasks.every(t=>t.team?.id!==j.id));
  const fresh=await createBackup(s.config.dir,s.profile);
  assert.equal(fresh.counts.digests,1);assert.equal(fresh.counts.unlinked,0);
  assert.ok(!(await fs.readFile(join(fresh.dir,'relay.db'))).includes(Buffer.from('ZA331')));
  assert.equal((await preview(backup.dir)).counts.projects,2);
  const restored=await restore(fresh.dir,s.profile,await preview(fresh.dir));
  await s.hub.open({dir:restored.dir,port:s.config.port});
  assert.equal(s.team.ctx.jobs.size,1);
  assert.equal(s.team.ctx.find(s.profile).length,0);
  const [row]=await s.team.act('historySummaries');
  assert.equal(row.turns,7);assert.ok(!JSON.stringify(row).includes(j.id));
  assert.deepEqual(await s.team.act('removeSummary',{key:row.key,confirm:true}),[]);
});
test('a cancelled draft stays local until explicitly cleared and cannot be sent by an old token',testOptions,async t=>{
  const s=await setup(t);
  const f=join(s.profile,'示例.txt');await fs.writeFile(f,'sensitive-row-BB209');
  const {handle}=s.team.openMaterial(f);
  const {token}=await s.team.act('preview',{handle,first:1,last:1});
  const inputs={brief:'sensitive-brief-BB209',leader:'codex',members:['codex'],mode:'direct',sources:[{token,allow:['codex']}]};
  const j=await s.run(inputs,'draft');
  const args=()=>({id:j.id,updated:j.updated});
  await assert.rejects(s.team.act('previewRemoval',args()));
  const fromDraft=(await s.team.act('loadDraft',args())).sources[0];
  await s.team.act('cancel',args());
  assert.equal(j.sources[0].text,'sensitive-row-BB209');
  await assert.rejects(s.team.act('loadDraft',args()));
  const req={...args(),nonce:(await s.team.act('previewRemoval',args())).nonce,keep:false};
  await assert.rejects(s.team.act('removeProject',req));
  assert.ok(s.team.ctx.jobs.has(j.id));
  await s.team.act('removeProject',{...req,nonce:(await s.team.act('previewRemoval',args())).nonce,confirm:true});
  assert.equal(s.team.ctx.jobs.size,0);
  assert.equal((await s.team.act('historySummaries')).length,0);
  await assert.rejects(s.team.act('start',{...inputs,sources:[fromDraft]}));
  assert.equal(s.runs.length,0);
});


test('budget clarification waits locally before planning, survives reload and only answers the matching question',testOptions,async t=>{
  const s=await setup(t);
  const j=await s.run({brief:'旅行预算增加1000元。'});
  assert.equal(j.stage,'waiting',j.message);assert.equal(s.runs.length,0);
  assert.equal(j.questions.length,1);assert.match(j.question.text,/请确认总预算.*全队/);
  const q=j.question.id;s.team.attach();
  await assert.rejects(s.team.act('resume',{id:j.id,answers:{unknown:'5000'}}),/更新/);
  assert.equal(s.runs.length,0);
  const result=await s.run({id:j.id,answers:{[q]:'6000元'}},'resume');
  assert.equal(result.stage,'done',result.message);assert.equal(result.replies.length,1);
  assert.equal(require('../desktop/team/money-rules.cjs').rules(result).total.value,600000);
});

test('1.6.5 · 发出复核前收到变更会撤回旧请求，不占轮次；备注不拦截',testOptions,async t=>{
  let edit=false,sent=0,held=0;
  const s=await setup(t,async r=>{
    if(r.role!=='final')return regular(r);
    const root=s.team.ctx.jobs.get(r.project).root.id;
    if(!edit){
      edit=true;
      const what={id:root,kind:'change',text:'取消额外说明，保留原来的简报。',request_id:'dispatch-guard'};
      const saved=await s.hub.act('memory',what),again=await s.hub.act('memory',what);
      assert.equal(saved.id,again.id);
      assert.throws(()=>r.beforeSend(),e=>e.message==='changed'&&e.unsent);
      held++;
    }else{
      await s.hub.act('memory',{id:root,kind:'memo',text:'只记一条备注。'});
    }
    r.beforeSend();r.sent();sent++;
    return regular(r);
  });
  const j=await s.run({limit:24});
  assert.equal(j.stage,'done',j.message);
  assert.equal(held,1);
  assert.equal(sent,1);
  const stopped=j.turns.filter(x=>x.superseded);
  assert.equal(stopped.length,1);assert.ok(stopped[0].localStop);
  assert.ok(!stopped[0].sentAt&&!stopped[0].fee);
  assert.equal(j.changes.length,1);
  assert.equal(j.drafts.length,1);
  assert.equal(s.team.ctx.latestChange(j.id),j.changes[0].id);
  assert.equal(require('../desktop/team/usage.cjs').usage(j).used,j.turns.length-1);
});
