'use strict';
// Run the real team pipeline in a disposable local workspace. The participants
// below are scripts. This entry point accepts no prompt, account or workspace.
const fs=require('node:fs/promises');
const {join,resolve,dirname,basename}=require('node:path');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {Workspace}=require('../service.cjs');
const {Team}=require('./engine.cjs');
const {exportProduct,inspectExport}=require('./product.cjs');
const {localParent}=require('./destinations.cjs');

const brief='周六 15:00 在二楼阅览室办读书会，三组分别有 8、6、5 位读者，另留 2 席。请核算座位，准备入场通知和明细表。';
const plan={title:'周六读书会',goal:'给出准确的座位安排和入场通知',units:[
  {title:'核算座位',owner:'opencode',brief:'统计三组读者，加上预留位。',why:'先单独核对人数。',acceptance:'算式包含 2 个预留位。',needs:[]},
  {title:'写入场通知',owner:'codex',brief:'写明时间、地点和核算通过的座位数。',why:'等数字确认后再写通知。',acceptance:'时间、地点和总座位与要求一致。',needs:[1]}
]};
const wrong='8 + 6 + 5 = 19，准备 19 席。';
const right='8 + 6 + 5 + 2 = 21，准备 21 席。';
const correction='少算了 2 个预留位。请区分读者人数和总座位，补上预留位再提交。';
const notice='周六 15:00，二楼阅览室。三组共 19 位读者，另有 2 个预留位，共准备 21 席。请提前 10 分钟入场。';
const csv='类别,数量\r\n第一组,8\r\n第二组,6\r\n第三组,5\r\n预留,2\r\n总座位,21\r\n';
const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>读书会 · 入场通知</title><style>body{margin:0;padding:6vw;background:#eff7f5;color:#193843;font:17px/1.9 system-ui,sans-serif}'+
  'main{margin:4vh auto;padding:6%;max-width:640px;background:white;border-top:6px solid #087c70}b{color:#087c70}h1{line-height:1.35}'+
  'section{border-top:1px solid #c4dcd8;padding:16px 0}small{color:#526773}@media print{body{padding:0;background:white}}</style></head>'+
  '<body><main><b>社区读书会　/　周六</b><h1>读书会入场通知</h1><p>'+notice+'</p>'+
  '<section>第一组 8 席　第二组 6 席　第三组 5 席　预留 2 席<br><b>总座位 21 席</b></section>'+
  '<small>AgentRelay 离线体验样例</small></main></body></html>';
async function scripted({role,round,call,opened,sent,signal}){
  signal.throwIfAborted();
  opened({model:'离线模拟',session:'sample-'+randomUUID()});
  sent();
  if(role==='worker'){
    const {task}=await call('read_task_memory');
    if(task.status==='assigned')await call('update_task',{action:'accept'});
    if(task.status!=='in_progress')await call('update_task',{action:'start'});
    const seats=task.team.slot===1;
    if(seats&&round>1&&task.reason!==correction)throw Error('sample-rework');
    if(!seats&&!task.description.includes('21'))throw Error('sample-dependency');
    await call('append_task_memory',{kind:'progress',text:seats?round===1?'统计读者人数':'补算预留位':'采用已通过的数字'});
    return call('deliver_result',{summary:seats?round===1?wrong:right:notice,
      verification:seats&&round===1?'只加了三组人数。':'核对时间、地点和预留位。'});
  }
  const input=await call('read_project');
  if(role==='plan')return call('submit_plan',plan);
  if(role==='merge'){
    await call('write_product',{name:'notice.html',text:html});
    await call('write_product',{name:'seats.csv',text:csv});
    return call('submit_product',{summary:'周六读书会共准备 21 席。',document:notice,verification:'19 位读者加上 2 个预留位，共 21 席。'});
  }
  if(input.delivery?.summary===wrong)
    return call('review_delivery',{verdict:'rework',report:'人数和座位数混在了一起。',changes:correction});
  return call('review_delivery',{verdict:'pass',report:'预留位已经计入，共 21 席。',changes:''});
}

async function experience(runtime,signal){
  signal?.throwIfAborted();
  const parent=resolve(tmpdir()),dir=await fs.mkdtemp(join(parent,'relay-example-'));
  const hub=new Workspace(runtime);
  let team;
  const stop=()=>{if(team?.active)team.pause(team.active,'演示已结束。');};
  try{
    if((await hub.open({dir:join(dir,'workspace')},{temporary:true})).phase!=='ready'||!hub.child)
      throw Error('无法启动独立的演示服务。');
    signal?.throwIfAborted();
    const drivers={codex:scripted,opencode:scripted};
    const pickup={profile:dir,runtime,drivers,active:new Map(),reserved:new Set(),wake(){}};
    team=new Team({hub,pickup,drivers,detect:async()=>({codex:true,opencode:true})});
    signal?.addEventListener('abort',stop,{once:true});
    const {id}=await team.act('start',{brief,leader:'codex',members:['codex','opencode'],reviewer:'codex',
      requirements:{names:'notice.html，seats.csv',columns:'类别，数量',numbers:'总座位=8+6+5+2'}});
    const active=team.active;
    if(signal?.aborted)stop();
    await active?.promise;
    signal?.throwIfAborted();
    const j=team.ctx.jobs.get(id);
    if(j.stage!=='done'||!j.checks.ok||j.steps[0].passes!==1||!inspectExport(team.output,j).ok)
      throw Error('演示未通过文件核对。'+j.message);
    const {events}=await hub.snapshot(0);
    const [a,b]=j.steps;
    const find=(type,id,summary)=>events.find(e=>e.type==='task.'+type&&e.payload.id===id&&
      (!summary||e.payload.result?.summary===summary));
    const sequence=[find('assigned',a.id),find('delivered',a.id,wrong),find('rework',a.id),
      find('delivered',a.id,right),find('verified',a.id),find('assigned',b.id),find('delivered',b.id,notice),
      find('verified',b.id),find('verified',j.root.id)];
    if(sequence.some((e,i)=>!e||i&&e.id<=sequence[i-1].id))throw Error('没有找到完整的演示记录。');
    const files=j.product.files;
    if(files.length!==2||files.find(f=>f.name==='notice.html')?.text!==html||files.find(f=>f.name==='seats.csv')?.text!==csv)
      throw Error('交付内容与演示记录不一致。');
    const data={brief,plan:plan.units.map(u=>u.title),events:events.length,trace:sequence.map(e=>e.id),wrong,
      correction:sequence[2].payload.reason,right,notice:j.product.document,rows:csv.trim().split(/\r?\n/).map(row=>row.split(',')),
      files:files.map(f=>({name:f.name,sha256:f.sha256})),checked:j.checks.items.length};
    return {data,save(parent){
      const job={id,copyId:randomUUID().replaceAll('-','').slice(0,12),plan:j.plan,product:{files}};
      return exportProduct(localParent(parent),job);
    }};
  }finally{
    signal?.removeEventListener('abort',stop);
    await team?.close();
    await hub.close();
    if(dirname(dir)===parent&&basename(dir).startsWith('relay-example-'))
      await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
  }
}
module.exports={experience};
