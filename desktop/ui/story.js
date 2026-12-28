// Shared by the desktop and the local read-only browser board.
// Status is authoritative. A progress report is a member's estimate, never
// a state transition, and an old delivery is not the result of a new round.
'use strict';
globalThis.TaskStory=(()=>{
  const stages=['已派发','已接手','处理中','已交付','已确认'];
  const kinds={note:'补充说明',memo:'仅作备注',change:'变更要求',progress:'更新进度',blocker:'遇到困难',result:'补充结果'};
  const phases={
    assigned:1,accepted:2,in_progress:3,rework:3,delivered:4,verified:5,rejected:1,expired:1
  };
  const date=t=>t.memory?.latest?.ts>t.updated_at?t.memory.latest.ts:t.updated_at;
  function summary(t,who) {
    const from=who(t.from_agent), to=who(t.to_agent);
    const report=t.memory?.report, latest=t.memory?.latest;
    const current=latest && latest.ts>=t.updated_at ? latest:null;
    const stopped=['rejected','expired','superseded'].includes(t.status);
    const done=t.status==='verified', reviewing=t.status==='delivered';
    const blocked=report?.kind==='blocker';
    const pct=report?.kind==='progress' && Number.isInteger(report.percent)?report.percent:null;
    const lines={
      assigned:['等 '+to+' 接手',from+' 已经派发了任务',t.team?'由负责人自动安排，详情见「自动分工」。':'请 '+to+' 查收任务，确认能否接手。'],
      accepted:[to+' 已接手','已接手，还没有开始处理','等 '+to+' 开始处理。'],
      in_progress:[to+' 已开工，尚未交付',to+' 已开始处理，暂时没有新的进度','等 '+to+' 补充进度或提交结果。'],
      delivered:['等 '+from+' 确认结果',t.result?.summary || to+' 已交付',from+' 检查结果，通过或退回修改。'],
      verified:['已完成',t.result?.summary || from+' 已确认结果','结果已经确认，无需继续处理。'],
      rework:['等 '+to+' 修改',t.reason || from+' 请对方再改一次',to+' 根据反馈修改并重新交付。'],
      rejected:[to+' 未接手',t.reason || '对方拒绝了这项任务','任务已结束。如有需要，请换人或调整要求后重新派发。'],
      superseded:['已换新版本','要求更新，保留了原来的记录。','请在自动分工中查看新的任务。'],
      expired:['已超时','超过时限，仍未接手。','任务已结束。如需继续，请确认对方可以查收后重新派发。']
    };
    let [now,what,next]=lines[t.status] || ['状态待确认','还没有记录','刷新后查看最新情况。'];
    const suggestion=current?.next_step || report?.next_step;
    if (blocked) {
      now=report.author+' 遇到困难';
      what=report.text;
      next=suggestion || '请协助处理这个问题，再补充进度。';
    } else if (!done && !reviewing && !stopped) {
      if (t.status==='in_progress' && (current || report)) {
        const entry=current || report;
        what=entry.author+' · '+entry.text;
      }
      if (suggestion) next=suggestion;
    }
    const run=t.pickup;
    if(!done&&!reviewing&&!stopped&&run){
      if(run.state==='queued'){
        now='等 '+to+' 自动开始';next='已排队，无需再去聊天里查收。';
      }else if(run.state==='running'){
        now=run.session?to+' 正在处理':'正在连接 '+to;
        next='可以收至托盘，结果会自动回到这项任务。';
        if(blocked&&current?.kind==='note')what=current.author+' · '+current.text;
      }else if(run.state==='waiting'){
        now=to+' 在等补充资料';
        next=(suggestion?suggestion+' ':'')+'点「补充记录」写一条说明，保存后会自动继续。';
      }else if(run.state==='failed'){
        now=to+' 的自动处理已暂停';what=run.problem;next='查看任务详情后可以重试。';
      }else if(run.state==='stopped'){
        now='自动处理已停止';next='可以重新启动，或由接单方手动处理。';
      }
    }
    const labels=stages.slice();
    if(t.status==='rework') labels[2]='待修改';
    if(stopped) labels[0]=t.status==='superseded'?'旧版本':t.status==='expired'?'已超时':'未接手';
    const attention=blocked&&!['queued','running'].includes(run?.state)||['failed','waiting'].includes(run?.state);
    return {now, what, next, pct, stopped, done, blocked:attention, labels,
      stage:phases[t.status] || 0, date:date(t), report, latest};
  }
  function line(entry) {
    if(entry.kind!=='status') return entry.text;
    return ({
      assigned:'派发了任务',reassigned:'调整了接单人',accepted:'接手了任务',in_progress:'开始处理',
      rework:'提出修改意见',delivered:'提交了结果',verified:'确认结果，任务完成',
      superseded:'要求已更新，原记录已保留',rejected:'没有接手',expired:'超过时限，任务已结束'
    })[entry.status] || '更新了任务';
  }
  return Object.freeze({summary, line, kinds, date});
})();
