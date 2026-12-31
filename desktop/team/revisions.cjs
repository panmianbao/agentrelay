'use strict';
const {isDeepStrictEqual:same}=require('node:util');
const questions=require('./questions.cjs');

// Keep the original plan and Hub task titles immutable. Only a newly
// accepted change may update the label used on the board and for new files.
function refreshTitle(j){
  delete j.currentTitle;
  if(!j.plan?.title||!j.changes?.length)return;
  const list=require('../ui/preflight.js');
  const parts=require('./money-rules.cjs').entries(j).map(e=>e.text);
  const initial=list.facts([j.brief]);
  const current=list.facts(parts);
  const old=initial.people,count=current.people;
  let title=j.plan.title;
  if(!list.travel(j.brief)){
    const event=j.criteria?.event;
    if(event?.date)for(const date of event.previousDates||[])title=title.replaceAll(date,event.date);
    if(event?.time)for(const time of event.previousTimes||[])title=title.replaceAll(time,event.time);
  }else if(initial.days&&current.days&&current.days!==initial.days){
    title=title.replace(/(?<![第每前后\d一二两三四五六七八九十])(\d+|[一二两三四五六七八九十]+)\s*(天|日游)(?:\s*(\d+|[一二两三四五六七八九十]+)\s*([晚夜]))?/gu,
      (full,days,unit,nights,u)=>list.number(days)===initial.days?current.days+unit+
        (nights&&current.nights!=null?current.nights+u:''):full);
    const calendar=require('./trip-dates.cjs');
    const first=calendar.windows([j.brief]).trip?.dates,last=calendar.windows(parts).trip?.dates;
    if(first&&last){
      const end=first.at(-1).date;
      title=title.replaceAll(end,last.at(-1).date);
      if(first[0].date!==end)title=title.replaceAll(first[0].date,last[0].date);
    }
  }
  if(list.travel(j.brief)&&count&&old&&old!==count)title=title.replace(/(?<![每各组间限第\d一二两三四五六七八九十])([单双一二两三四五六七八九十\d]{1,5})\s*(个?人)(?=(?:的|同|出|结伴|度假|旅行|旅游|自驾|自由|游|行|攻略|美食|拍照|摄影|城市|上海|北京|打卡|高铁|往返|亲子|周末|路线|团建|漫游|定制|计划|[一二三四五六七八九十\d]+[天日]|[·｜，、\s]|$))/gu,
    (v,n,unit)=>{
      const before=n==='双'?2:n==='单'?1:list.number(n);
      if(before!==old)return v;
      return (/^\d+$/.test(n)||count>10?count:'零一二三四五六七八九十'[count])+unit;
    });
  if(title!==j.plan.title)j.currentTitle=title.slice(0,256);
}

function affected(units,slot) {
  const selected=new Set();
  // Dependencies can only refer backwards, so one pass includes all successors.
  for (const [i,u] of units.entries()) {
    if (!slot || slot===i+1 || u.needs.some(n=>selected.has(n))) selected.add(i+1);
  }
  if (!selected.size&&(units.length||slot)) throw Error('changed');
  return [...selected];
}

function changesFor(job,slot=0) {
  return (job.changes||[]).filter(x=>!slot||x.affects.includes(slot));
}

// The planner's first acceptance text can contain a computed answer. Never
// make an obsolete answer a requirement for the next worker or reviewer.
// Keep the original plan immutable and the scope of each hand-off unchanged.
function currentPlan(job) {
  const plan=job.plan;
  if(!plan||!job.changes?.length)return plan;
  return {...plan,title:job.currentTitle||plan.title,goal:'依据最新要求和已通过的各项结果整合。按更新后的交付条件验收。',
    units:plan.units.map((u,i)=>{
      const changes=changesFor(job,i+1);
      if(!changes.length)return u;
      const update=changes.map(c=>c.author+'（记录 '+c.id+'） '+c.text).join('\n');
      const reference=update.length<=2100?update:'详见任务说明中的变更，最近一条记录为 '+changes.at(-1).id+'。';
      return {...u,why:'要求已更新，保留原来的分工和依赖关系。',
        brief:'当前任务只负责「'+u.title+'」。按下列变更处理本项。相互冲突时，后面的变更取代前面的要求。\n'+update+
          '\n\n原始分工资料（变更前拟定，仅沿用未被修改的部分）\n'+u.brief,
        acceptance:'以更新后的要求和本轮已验收的前序成果为准。只交付本项负责的部分，核对受影响的数据和内容。\n'+reference};
    })};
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
  refreshTitle(j);
  questions.revise(j,slots);
  for(const {slot,step} of replacements)j.steps[slot-1]=step;
  for(const key of ['product','audit','checks','saved','shorten','reuseDelivery'])delete j[key];
  for(const key of ['delivery','review','pending','output'])delete j.root[key];
  j.root.changed=true;
  j.root.phase='working';
  j.stage='working';
  j.message=j.mode==='direct'?'已收到变更，将按新要求重新制作。':'已收到变更。重新处理第 '+slots.join('、')+' 项，再整合和验收。';
  log([...new Set(updates.map(x=>x.author))].join('、')+' 更新了要求。'+j.message);
  return true;
}
module.exports={affected,changesFor,currentPlan,refreshTitle,sync};
