'use strict';
const {selected,flash:flashModel,free}=require('./tuning.cjs');
// Local policy. No routing call, fee or permission is inferred from a message.
// Size of the answer and difficulty of the checks are independent axes.
const sizes=[4096,8192,16384,32768];
const labels=['简短','常规','较长','长篇'];
function allocation({role='worker',driver,mode,task,job,slot=0,round=1,contextSize=0}){
  const unit=slot?job?.plan?.units?.[slot-1]:null;
  const text=[unit?.title,unit?.brief,unit?.acceptance,task?.title,task?.description,task?.deliverable,
    !unit&&job?.brief,...(job?.changes||[]).filter(c=>!slot||!c.slot||c.affects?.includes(slot)).map(c=>c.text)]
    .filter(s=>typeof s==='string').filter((s,i,a)=>a.indexOf(s)===i).join('\n');
  const length=Math.max(text.length,contextSize);
  const count=job?.steps?.length||0;
  const artifacts=Math.max(job?.criteria?.names?.length||0,job?.criteria?.types?.length||0);
  const focused=/核算|计算|核对金额|算式|可行性|预算|对账|代码|推导|验证|排期|约束|公式|单元测试|依赖关系|优化算法|budget|calculate|implement|debug|verify|reconcile/i.test(text);
  const difficult=/多目标|动态规划|排程优化|交叉验证|递归|算法复杂度|证明|逐项对账|多重约束|并发控制|多表关联|optimization|proof|concurrency/i.test(text);
  const long=/详细|完整方案|长文|长篇|逐条|逐项|明细|完整代码|多份|落地方案|手册|实施方案|详细步骤|comprehensive|in.depth|full report/i.test(text);
  const requested=Math.max(0,...Array.from(text.matchAll(/(\d{1,6})(万?)\s*(?:字|词|words?)/gi),m=>Number(m[1])*(m[2]?10000:1)));
  const retry=round>1||!!(slot?job?.steps?.[slot-1]?.passes:job?.root?.passes);
  const previous=job?.turns?.findLast(t=>t.driver===driver&&t.role===role&&t.slot===slot&&!t.localStop);
  const truncated=['dsh-length','local-truncated'].includes(previous?.code);
  const review=role==='final'||role==='review',merge=role==='merge',plan=role==='plan';
  const many=(merge||role==='final')&&(count>=3||artifacts>=2);
  const reasons=[({plan:'拆分需求',worker:'处理分工',review:'核对交付',merge:job?.mode==='direct'?'直接交付':'整合成果',final:'总验收'})[role]];
  let size=0,level=0;
  if(long||requested>=1200||length>=1800||focused||retry||many||merge&&count>=2)size=1;
  if(length>=10000||many||requested>=3500||long&&length>3500)size=2;
  if(length>=42000||requested>=8000||merge&&artifacts>=4)size=3;
  // Inspecting a long report normally needs a short verdict, not another copy.
  if(review||plan)size=Math.min(size,length>18000?2:1);
  if(many)reasons.push('多项成果');
  if(length>=10000)reasons.push('资料较多');
  else if(long||requested>=1200)reasons.push('需要展开');
  if(focused||difficult)reasons.push('需要推算或核对');
  if(retry)reasons.push('有修改要求');
  if(focused||review||retry||many||plan&&length>=1800)level=1;
  if(difficult||review&&focused&&(many||length>10000||retry)||retry&&focused&&length>=5000)level=2;
  let retrySize=0;
  if(truncated){
    // A new attempt must be requested explicitly by the user. Favour the
    // answer over reasoning if the last attempt ran out of output space.
    const next=sizes.findIndex(n=>n>(previous.allocation?.maxTokens||0));
    retrySize=next===-1?sizes.length-1:next;
    size=Math.max(size,retrySize);
    level=0;reasons.push('上次未写完');
  }
  const flash=driver==='dsh'&&mode==='native';
  const local=driver==='ollama'||driver==='lmstudio';
  const bridge=driver==='opencode';
  const user=selected(job,driver,role);
  if(user.preference==='economy'){
    size=Math.max(retrySize,size-1);level=Math.max(0,level-1);reasons.push('节省用量');
  }else if(user.preference==='quality'){
    size=Math.min(3,size+1);level=truncated?0:Math.min(2,level+1);reasons.push('质量优先');
  }
  if(user.effort)level=['off','none','minimal'].includes(user.effort)?0:['low','on','medium'].includes(user.effort)?1:2;
  const effort=user.effort||(flash?['off','low','high'][level]:driver==='codex'?['low','medium','high'][level]:'client');
  if(flash&&level)size=Math.max(size,level===2?3:2);
  if(user.source!=='auto')reasons.push(user.source==='stage'?'阶段设置':'工具设置');
  const maxTokens=user.maxTokens||(driver==='ollama'?Math.min(sizes[size],8192):sizes[size]);
  const model=user.model||(flash?flashModel:bridge?free:local?job?.models?.[driver]:undefined);
  const advice=driver==='qwenwork'||driver==='dsh'&&!flash;
  return {maxTokens,effort,level,size:labels[sizes.indexOf(maxTokens)]||'自定',reason:reasons.filter(Boolean).join(' · '),
    stage:user.stage,source:user.source,model,manualModel:!!user.model,manualEffort:!!user.effort,manualLimit:!!user.maxTokens,
    revision:job?.tuningRevision||0,preference:user.preference,
    output:flash||local?'parameter':bridge?'bridge':'advice',
    thinking:effort==='client'?'client':advice?'advice':bridge?'bridge':'parameter'};
}
// The instruction is a preference only. Provider parameters, when available,
// are sent separately. Never loosen schema checks or shorten requested files.
function guidance(a){
  if(!a)return '';
  return (a.output==='advice'?'本轮建议在 '+a.maxTokens+' 个 token 内完成，优先写齐必要内容。':'')+
    (a.thinking==='client'?'按要求核对关键条件，避免无关展开。':
      a.thinking==='advice'?(['none','off','low'].includes(a.effort)?'请简洁直接回答。':
        a.effort==='medium'?'请核对关键条件后回答。':'请仔细复核约束、数字和遗漏后给出结论。'):'');
}
module.exports={allocation,guidance,sizes};
