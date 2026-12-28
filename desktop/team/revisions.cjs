'use strict';
const {isDeepStrictEqual:same}=require('node:util');

function affected(units,slot) {
  const selected=new Set();
  // Dependencies can only refer backwards, so one pass includes all successors.
  for (const [i,u] of units.entries()) {
    if (!slot || slot===i+1 || u.needs.some(n=>selected.has(n))) selected.add(i+1);
  }
  if (!selected.size) throw Error('changed');
  return [...selected];
}

function changesFor(job,slot=0) {
  return (job.changes||[]).filter(x=>!slot||x.affects.includes(slot));
}

function instructions(job,slot) {
  const changes=changesFor(job,slot);
  return changes.length ? ['以下变更优先于原来的数据。只改本项，冲突以最后一条为准。\n'+
    changes.map(c=>c.author+'（记录 '+c.id+'） '+c.text).join('\n')] : [];
}

// Only run between batches, after every active worker has settled. Preserve the
// old task IDs, never erase prior deliveries and leave independent items intact.
async function sync({job:j,request,log,guard}) {
  if(!j.root.id)return false;
  const all=await request('teams/'+j.id+'/changes');
  const previous=j.changes||[];
  if(!Array.isArray(all)||all.length<previous.length||previous.some(({affects,...entry},i)=>!same(entry,all[i])))throw Error('changed');
  if(all.length===previous.length)return false;
  const updates=all.slice(previous.length).map(c=>({...c,affects:affected(j.plan.units,c.slot)}));
  const slots=[...new Set(updates.flatMap(c=>c.affects))].sort((a,b)=>a-b);
  const tasks=(await request('tasks')).filter(t=>t.team?.id===j.id);
  const latest=slot=>tasks.filter(t=>t.team.slot===slot).sort((a,b)=>b.team.generation-a.team.generation)[0];
  guard();
  const changes=updates.at(-1).id;
  const replacements=slots.map(slot=>{
    const s=j.steps[slot-1],old=latest(slot);
    if(s.id && old?.id!==s.id)throw Error('changed');
    const generation=old?old.team.generation+1:0;
    if(generation>99)throw Error('exhausted');
    return {slot,old,step:{owner:s.owner,phase:'queued',generation,round:0,passes:0,
      change:'要求有更新，重新核对第 '+slot+' 项。',previous:old?.id}};
  });
  if(j.product)(j.drafts??=[]).push({before:changes,product:j.product,review:j.root.review});
  j.changes=[...previous,...updates];
  j.revision=changes;
  for(const {slot,step} of replacements)j.steps[slot-1]=step;
  for(const key of ['product','audit','checks','saved','validation','mergeIssue'])delete j[key];
  for(const key of ['delivery','review','pending','output'])delete j.root[key];
  j.root.changed=true;
  j.root.phase='working';
  j.stage='working';
  j.message='已收到变更。重新处理第 '+slots.join('、')+' 项，再整合和验收。';
  log([...new Set(updates.map(x=>x.author))].join('、')+' 更新了要求。'+j.message);
  return true;
}
module.exports={affected,changesFor,instructions,sync};
