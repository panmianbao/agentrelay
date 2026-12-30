'use strict';
const {rounds,roundWarning}=require('../ui/requests.js');
const {request}=require('./carry.cjs');

// Only an explicit adjustment in the limit dialog (or confirmed extension)
// replaces earlier text limits. Later user instructions can tighten it again.
// Never count a model answer or a supplied spreadsheet as a limit.
function pending(job,answers=[]){
  const seen=job.roundsReviewed;
  const changes=job.changes||[],replies=job.replies||[];
  const valid=seen&&Number.isSafeInteger(seen.changes)&&Number.isSafeInteger(seen.replies)&&
    seen.changes>=0&&seen.replies>=0&&seen.changes<=changes.length&&seen.replies<=replies.length;
  return rounds([valid?'':request(job),...changes.slice(valid?seen.changes:0).map(c=>c.text),
    ...replies.slice(valid?seen.replies:0).map(r=>r.answer),...answers].filter(t=>typeof t==='string').join('\n'));
}
function reviewed(job){
  job.roundsReviewed={changes:job.changes?.length||0,replies:job.replies?.length||0};
}
function apply(job,{draft=false,running=false}={}){
  const rule=pending(job);
  if(rule.unknown&&!draft)throw Object.assign(Error(roundWarning),running?{pause:roundWarning}:{});
  if(rule.max!=null&&(job.limit==null||job.limit>rule.max)){
    job.limit=rule.max;
    if(running)job.events.push({ts:new Date().toISOString(),slot:0,text:'按补充要求，项目现在最多 '+job.limit+' 轮。已经使用的轮数仍计入。'});
  }
}
function checkReply(job,answers,extend){
  const next=rounds(answers.filter(t=>typeof t==='string').join('\n'));
  if(next.unknown)throw Error(roundWarning);
  if(extend&&next.max!=null&&extend.to>next.max)
    throw Error('补充要求限定最多 '+next.max+' 轮，与增加轮数冲突。请先调整，尚未发送。');
}
module.exports={apply,reviewed,checkReply};
