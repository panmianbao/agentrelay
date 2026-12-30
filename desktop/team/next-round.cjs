'use strict';
// A forecast of the next dispatch, never a claim about a provider's response.
// Keep "automatic" until execution, when the real context length is known.
const {selected}=require('./tuning.cjs');
function nextRound(j){
  if(!j.leader||['done','ended','exporting','cancelled'].includes(j.stage)||j.root?.phase==='verified')return;
  const live=j.turns.filter(t=>!t.end&&t.state==='running');
  function forecast(driver,role,tentative=false){
    const policy=selected(j,driver,role);
    return {driver,...policy,tentative,
      model:policy.model||(['ollama','lmstudio'].includes(driver)?j.models?.[driver]:undefined)};
  }
  if(j.mode==='direct')return live.length?undefined:forecast(j.leader,'merge');
  if(live.length){
    const t=live[0];
    if(t.role==='plan')return j.members.length===1?forecast(j.leader,'worker',true):{unassigned:true};
    if(t.role==='worker')return forecast(j.leader,'review',true);
    if(t.role==='merge')return forecast(j.reviewer||j.leader,'final',true);
    if(t.role==='final')return j.audit?.mode==='parts'&&j.audit.done.length<j.audit.count?forecast(j.reviewer||j.leader,'final',true):undefined;
  }
  if(!j.plan)return forecast(j.leader,'plan');
  const activeReview=live.find(t=>t.role==='review');
  const pending=j.steps.map((s,i)=>({s,i})).filter(({s,i})=>s.phase!=='verified'&&activeReview?.slot!==i+1);
  const review=pending.find(({s})=>s.phase==='delivered'||s.phase==='reviewing');
  if(review)return forecast(j.leader,'review',true);
  const ready=pending.find(({i})=>j.plan.units[i].needs.every(n=>j.steps[n-1].phase==='verified'||activeReview?.slot===n));
  if(ready)return forecast(ready.s.owner,'worker',!!activeReview||!!j.question);
  if(pending.length)return {unassigned:true};
  if(j.root.delivery&&!j.root.changed&&!j.shorten&&!['merging','rework'].includes(j.root.phase))
    return forecast(j.reviewer||j.leader,'final',true);
  return forecast(j.leader,'merge',true);
}
module.exports={nextRound};
