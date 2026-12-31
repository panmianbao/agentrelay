'use strict';
const {providers,available}=require('./roster.cjs');
const {validatePlan}=require('./decisions.cjs');
const {totals}=require('./fees.cjs');
const {selected}=require('./tuning.cjs');
// A turn is a request to an AI tool, not a currency amount. Estimates count
// only the unfinished steps, without speculating about future rework.
function usage(job,channels={}){
  const byDriver=job.members.map(driver=>{
    const entry=channels[driver];
    const left=Number.isInteger(entry?.remaining)?entry.remaining:entry?.mode==='off'?0:null;
    return {driver,left,needed:0,sent:0,completed:0,blocked:0,unknown:0};
  });
  const row=id=>byDriver.find(r=>r.driver===id);
  const more=(id,n=1)=>{const r=row(id);if(r)r.needed+=n;};
  const {leader,root,steps,plan,audit}=job,final=job.reviewer||leader;
  if(!['done','ended','cancelled'].includes(job.stage)&&root.phase!=='verified'){
    if(!plan)more(leader);
    for(const step of steps){
      if(step.phase==='verified')continue;
      if(!['delivered','reviewing'].includes(step.phase))more(step.owner);
      more(leader);
    }
    if(plan){
      const merge=!root.delivery||root.changed||job.shorten||(!job.reuseDelivery&&['merging','rework'].includes(root.phase));
      if(merge)more(leader);
      if(job.mode!=='direct')more(final,!merge&&audit?.mode==='parts'?Math.max(0,audit.count-audit.done.length)+1:1);
    }
  }
  for(const t of job.turns){
    const r=row(t.driver);
    if(!r)continue;
    if(t.state==='completed')r.completed++;
    if(t.sentAt||t.state==='completed'){
      r.sent++;
      if(t.state==='running'&&r.needed)r.needed--;
    }else if(t.state!=='running'){
      if(t.localStop)r.blocked++;
      else r.unknown++; // old, interrupted or indeterminate requests
    }
  }
  const sum=key=>byDriver.reduce((total,r)=>total+r[key],0);
  const shortages=byDriver.filter(r=>r.left!==null&&r.needed>r.left)
    .map(r=>({driver:r.driver,short:r.needed-r.left,left:r.left,needed:r.needed}));
  const editable=!!plan&&!root.id&&job.stage==='paused'&&job.budgetHold===true;
  const used=job.turns.filter(t=>!t.localStop).length;
  const left=job.limit==null?null:Math.max(0,job.limit-used);
  const short=left===null?0:Math.max(0,sum('needed')-left);
  return {byDriver,fees:totals(job),shortages,editable,used,left,short,canCombine:editable&&!!combinePlan(job),
    needed:sum('needed'),sent:sum('sent'),blocked:sum('blocked')+(job.budgetStops||0),
    completed:sum('completed'),unknown:sum('unknown'),planned:!!plan};
}
function checkBudget(job,channels){
  const {shortages,short,left,needed}=usage(job,channels);
  if(!shortages.length&&!short)return;
  const why=(short?'本项目至少还需 '+needed+' 轮，剩余 '+left+' 轮，差 '+short+' 轮。':'')+shortages.map(r=>providers[r.driver].name+' 至少还需 '+r.needed+' 轮，授权剩 '+r.left+' 轮，差 '+r.short+' 轮。').join(' ');
  job.budgetHold=true;
  job.budgetStops=(job.budgetStops||0)+1;
  const errors=job.checks?.errors||[];
  const gaps=errors.filter(s=>/缺少指定文件|缺少.*（\.|只收到/.test(s));
  const reason=gaps.length?gaps.map(x=>x.replace('可编辑 PowerPoint 演示文稿（.pptx）',' PPT').replace('网页（.html）',' HTML')).join('、'):errors.find(x=>x!=='没有可交付的文件');
  const issue=reason&&job.product&&!job.checks.ok?'上次交付待修正，'+reason.slice(0,230)+'。':'';
  throw Object.assign(Error('budget'),{pause:issue+why+'已暂停，没有自动追加授权。'});
}
// Compact adjacent units only when the *same* selected tool already has all
// the inputs. Keep each original brief and check. Never truncate to fit.
function combinePlan(job){
  const plan=job.plan,units=plan.units;
  if(job.assignment?.worker||job.mode==='direct'||units.length<=2||new Set(units.map(u=>u.owner)).size!==1)return null;
  const split=Math.ceil(units.length/2);
  const grouped=[units.slice(0,split),units.slice(split)].map((items,k)=>{
    const numbered=(u,i)=>'第 '+(i+1+(k?split:0))+' 项「'+u.title+'」';
    return {owner:items[0].owner,title:'第 '+(k+1)+' 组 · '+items.length+' 项工作',
      why:'由同一个成员按顺序执行，保留组内每项要求，合并检查。',
      brief:'请按原顺序逐项完成，依赖项使用前面已核对的结果。逐项列出交付与核对依据。\n'+
        items.map((u,i)=>numbered(u,i)+(u.needs.length?'，依赖原第 '+u.needs.join('、')+' 项':'')+'\n'+u.brief).join('\n'),
      acceptance:items.map((u,i)=>numbered(u,i)+' '+u.acceptance).join('\n'),
      needs:k&&items.some(u=>u.needs.some(n=>n<=split))?[1]:[]};
  });
  try{return validatePlan({...plan,units:grouped},available(job));}catch{return null;}
}
function adjust(job,fields,catalog){
  if(!job?.plan||job.stage!=='paused'||!job.budgetHold||job.root.id||
    job.steps.some(s=>s.round||s.id))throw Error('只可以在派发前调整分工。');
  let plan;
  if(fields.combine===true)plan=combinePlan(job);
  else if(fields.restore===true)plan=job.initialPlan;
  else{
    const owners=fields.owners;
    if(!Array.isArray(owners)||owners.length!==job.steps.length||
        owners.some((id,i)=>!job.members.includes(id)||id!==job.steps[i].owner&&
          !catalog.some(c=>c.id===id&&c.ready&&(!c.local||c.models.includes(selected(job,id,'worker').model||job.models[id])))))
      throw Error('只能改派给本项目已允许参与并且就绪的成员。');
    const units=job.plan.units.map((u,i)=>u.owner===owners[i]?u:{...u,owner:owners[i],why:'按你的选择，交给已允许的成员。'});
    plan={...job.plan,units};
  }
  if(!plan||job.mode==='direct')throw Error('无法在保留原要求的同时合并，请保留原分工或调整授权。');
  validatePlan(plan,available(job));
  require('../ui/work-intent.js').verifyPlan(plan,job.assignment);
  const steps=plan.units.map(u=>({owner:u.owner,phase:'queued',generation:0,round:0,passes:0}));
  if(job.strictTeam&&job.members.some(id=>id!==job.leader&&id!==job.reviewer&&!steps.some(s=>s.owner===id)))
    throw Error('这次要求所选工具都参与，请保留每位指定成员的工作。');
  try{require('./materials.cjs').reviewRoute({...job,plan,steps});}
  catch(e){throw Error(e.pause||e.message);}
  job.initialPlan??=job.plan;
  job.plan=plan;
  job.steps=steps;
  job.message='已调整为 '+job.steps.length+' 项分工。请核对用量后再继续。';
}
module.exports={usage,checkBudget,adjust};
