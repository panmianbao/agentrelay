'use strict';
// Same role selection for settings, preview and the last check before
// dispatch. A stage reset to "auto" overrides the common model.
const ModelScope=(()=>{
  const pro='deepseek-v4-pro';
  const names={plan:'拆分需求',worker:'执行',review:'检查分工',merge:'整合',final:'总验收',direct:'直接做'};
  function stages(opts,id){
    if(opts.mode==='pickup')return ['all','worker'];
    if(opts.mode==='direct')return ['all','direct'];
    return ['all',...(opts.leader===id?['plan','worker','review','merge']:['worker']),
      ...((opts.reviewer||opts.leader)===id?['final']:[])];
  }
  function remaining(opts,id){
    if(!opts?.members?.includes(id)||opts.contentPassed||opts.root?.phase==='verified'||['done','cancelled','ended'].includes(opts.stage))return [];
    if(opts.mode==='pickup')return ['worker'];
    if(opts.planOnly)return id===opts.leader?['plan']:[];
    if(opts.mode==='direct')return id===opts.leader?['direct']:[];
    const planned=!!(opts.plan||opts.steps?.length);
    return stages(opts,id).filter(r=>{
      if(r==='all')return false;
      if(!planned)return true;
      if(r==='plan')return false;
      if(r==='worker')return opts.steps.some(s=>s.owner===id&&s.phase!=='verified');
      if(r==='review')return opts.steps.some(s=>s.phase!=='verified');
      return true;
    });
  }
  // Only channels that can debit a balance without an enforceable cap.
  // Project Codex must pass its subscription-only check even when uncapped.
  function unbounded(opts,id){
    return opts.feeFen==null&&(id==='qwenwork'||id==='dsh'&&opts.harnessFen==null);
  }
  function uncapped(opts){
    return (opts.members||[]).filter(id=>unbounded(opts,id)&&remaining(opts,id).length);
  }
  function proStages(opts,prefs=opts?.tuning){
    const rules=prefs?.tools?.dsh;
    if(!rules)return [];
    return remaining(opts,'dsh').filter(stage=>(rules[stage]?.model??rules.all?.model)===pro);
  }
  const caption=roles=>roles.map(k=>names[k]).join('、');
  const key=(opts,prefs)=>JSON.stringify([opts.mode,opts.leader,opts.reviewer,opts.members,proStages(opts,prefs)]);
  return {pro,stages,remaining,unbounded,uncapped,proStages,caption,key};
})();
if(typeof module!=='undefined')module.exports=ModelScope;
