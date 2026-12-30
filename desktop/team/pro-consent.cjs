'use strict';
const {proStages,caption,pro,uncapped,unbounded}=require('../ui/model-scope.js');
// Scope explicit consent to the actual job and role, in memory only.
// Restoring a draft, preset or previous session cannot restore consent.
const grants=new WeakMap();
function required(job){
  const allowed=grants.get(job);
  return proStages(job).filter(r=>!allowed?.has(r));
}
function authorize(job,accepted,{reset=false,tuning=job.tuning}={}){
  const roles=proStages(job,tuning);
  if(roles.length&&!accepted&&(reset||required(job).length))
    throw Error('请先确认允许在'+caption(roles)+'使用 V4 Pro，或改用 Flash。');
  if(reset||accepted)grants.set(job,new Set(accepted?roles:[]));
}
function guard(job,allocation){
  if(allocation.model===pro&&!grants.get(job)?.has(allocation.stage))
    throw Object.assign(Error('model-choice'),{pause:'此阶段尚未确认 V4 Pro 费用。未发出本轮请求，请确认模型后继续。'});
}
// Permission to connect a channel does not authorize an uncapped project.
// A grant belongs to this live job, named tools and the agreed round count.
const permissions=new WeakMap();
function covered(job,id,limit){
  const grant=permissions.get(job);
  return !!grant&&grant.limit>=limit&&grant.tools.has(id);
}
function pending(job,limit=job.limit??120){
  return uncapped(job).filter(id=>!covered(job,id,limit));
}
function confirm(job,fields,{reset=false}={}){
  const limit=fields.extend?.to??job.limit??120;
  const tools=uncapped(job);
  if((reset?tools:pending(job,limit)).length&&fields.confirmUncapped!==true)
    throw Error('项目未设金额上限。请先设置 AI 费用上限，或明确确认本项目可能扣费。');
  authorize(job,fields.confirmPro===true,{reset});
  if(reset)permissions.delete(job);
  if(fields.confirmUncapped===true)permissions.set(job,{tools:new Set(tools),limit});
}
function guardCost(job,id){
  if(unbounded(job,id)&&!covered(job,id,job.limit??120))
    throw Object.assign(Error('budget'),{pause:'本项目未确认不设金额上限。请先设置 AI 费用上限或确认可能扣费。本轮未发送。'});
}
function revoke(job){permissions.delete(job);}
module.exports={required,authorize,guard,pending,confirm,guardCost,revoke};
