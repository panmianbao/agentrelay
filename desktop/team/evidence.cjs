'use strict';
const {isDeepStrictEqual:same}=require('node:util');

// Reviewers can check who returned what and when. Keep the ordered Hub event
// numbers rather than asking a model to reconstruct the process from a summary.
function trace(entries){
  const events=entries.filter(e=>e.kind==='status');
  const newest=events.findLast(e=>e.status==='delivered');
  return events.map(e=>{
    const row={event:e.id,at:e.ts,action:e.status,by:e.author};
    if(e.reason)row.reason=e.reason;
    if(e.status==='delivered'&&e!==newest){
      const text=String(e.result?.summary||'');
      row.earlierDelivery=text.length<=900?text:text.slice(0,280)+' … '+text.slice(-600);
    }
    if(e.status==='rework'){
      const after=entries.find(n=>n.id>e.id&&n.agent_id===e.agent_id);
      if(after?.kind==='note'&&after.text.startsWith('需要修改。'))row.review=after.text.slice(0,1600);
    }
    return row;
  });
}
function approval(job,index,h){
  const s=job.steps[index];
  if(s.phase!=='verified'||h.task.status!=='verified'||s.id!==h.task.id||
    h.task.team?.id!==job.id||h.task.team.slot!==index+1||!same(s.output,h.task.result))throw Error('changed');
  const history=trace(h.entries);
  const final=history.filter(e=>e.action==='delivered').length;
  if(history.at(-1)?.action!=='verified'||history[0]?.action!=='assigned'||
    history.filter(e=>e.action==='rework').length!==s.passes||final!==s.passes+1)throw Error('changed');
  return {slot:index+1,title:job.plan.units[index].title,by:s.owner,taskId:s.id,
    delivery:s.output,review:s.review,history};
}
async function receipts(job,read,request){
  const out=[];
  for(const [i,s] of job.steps.entries()){
    const h=await read(s,i+1);
    let pages=1;
    while(h.next_before){
      if(++pages>20)throw Error('exhausted');
      const old=await request('tasks/'+s.id+'/memory?limit=50&before='+h.next_before);
      if(old.task.id!==s.id||old.entries.at(-1)?.id>=h.next_before)throw Error('changed');
      h.entries.unshift(...old.entries);
      h.next_before=old.next_before;
    }
    out.push(approval(job,i,h));
  }
  return out;
}
module.exports={trace,approval,receipts};
