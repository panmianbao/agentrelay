'use strict';
const {proStages,caption,pro}=require('../ui/model-scope.js');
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
module.exports={required,authorize,guard};
