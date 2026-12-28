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
  const seen=new Map(),sessions=new Set();
  for(const t of job.turns||[]){
    if(t.role!=='worker'||!t.session||t.state!=='completed')continue;
    const key=t.driver+'|'+t.session;
    if(!seen.has(key))seen.set(key,seen.size+1);
    if(t.slot===index+1&&t.driver===s.owner)sessions.add(seen.get(key));
  }
  return {slot:index+1,title:job.plan.units[index].title,by:s.owner,taskId:s.id,
    workerRuns:{tool:s.owner,sessions:[...sessions]},delivery:s.output,review:s.review,history};
}
// A revision creates a new task. The original question stays on the old
// task and the answer can be replayed on the new task using the same ID.
// Use only paired events in the same project and slot. No journal dump.
function supplementReader(db){
  const find=db.prepare(`SELECT m.slot,m.generation,m.task_id,a.id AS assignment,a.ts AS assigned_at,t.to_agent,t.from_agent,e.id,e.ts,e.payload
    FROM team_tasks m JOIN tasks t ON t.id=m.task_id
    JOIN events a ON a.type='task.assigned' AND json_extract(a.payload,'$.id')=m.task_id
    JOIN events e ON json_extract(e.payload,'$.task_id')=m.task_id
    WHERE m.project_id=? AND m.slot>0 AND e.type='memory.added'
      AND json_extract(e.payload,'$.kind') IN ('blocker','note') ORDER BY e.id`);
  const saved=new WeakMap();
  return job=>{
    const replies=job.replies||[];
    if(replies.some(r=>r.slot&&r.saved&&!saved.has(r))){
      const lookup=new Map(replies.filter(r=>r.slot&&r.id).map(r=>[r.id,r]));
      const asked=new Map();
      for(const row of find.all(job.id)){
        const e=JSON.parse(row.payload);
        if(e.kind==='blocker'&&e.agent_id===row.to_agent){
          asked.set(row.task_id+'|'+e.text,{taskId:row.task_id,generation:row.generation,assignment:row.assignment,assignedAt:row.assigned_at,
            event:row.id,at:row.ts,by:e.author});
        }else if(e.kind==='note'&&e.agent_id===row.from_agent){
          const reply=lookup.get(e.request_id);
          if(!reply||reply.slot!==row.slot||e.text!==reply.answer||saved.has(reply))continue;
          const q=asked.get(row.task_id+'|'+reply.text);
          if(q)saved.set(reply,{...q,replyEvent:row.id,repliedAt:row.ts});
        }
      }
      for(const r of lookup.values())if(r.saved&&!saved.has(r))saved.set(r,null);
    }
    return replies.map(r=>({question:r.text,answer:r.answer,slot:r.slot,...(saved.get(r)?{source:saved.get(r)}:{})}));
  };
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
module.exports={trace,approval,receipts,supplementReader};
