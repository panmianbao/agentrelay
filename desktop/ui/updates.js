'use strict';
const WorkspaceUpdates=(()=>{
  const fullPage=page=>['tasks','history','events','files'].includes(page);
  const start=()=>({tasks:[],agents:[],events:[],claims:[],decisions:[]});
  function state(live,full,project){
    const valid=live.feed?.full===full;
    return {full,project,after:valid?live.feed.cursor:0,key:valid?live.feed.key:'',
      stamp:valid&&project===live.feed.project?live.feed.stamp:undefined};
  }
  function apply(live,delta,request){
    if(delta.unchanged)return live;
    const current=delta.reset?start():live;
    const tasks=new Map(current.tasks.map(t=>[t.id,t]));
    for(const task of delta.tasks){tasks.delete(task.id);tasks.set(task.id,task);}
    for(const h of delta.handoffs||[]){
      const item=tasks.get(h.id);
      if(item&&item.to_agent===h.to&&item.from_agent===h.from&&item.created_at===h.created&&
        !['verified','delivered','rejected','expired'].includes(item.status))
        tasks.set(item.id,{...item,pickup:h.pickup});
    }
    const next={...current,...delta,feed:{cursor:delta.cursor,key:delta.key,stamp:delta.stamp,
      full:request.full||!!delta.legacy,project:request.project}};
    const all=[...tasks.values()];
    next.tasks=next.feed.full?all:all.slice(-40);
    next.events=next.feed.full?current.events.concat(delta.events):[];
    delete next.handoffs;
    return next;
  }
  return {fullPage,state,apply};
})();
if(typeof module!=='undefined')module.exports=WorkspaceUpdates;
