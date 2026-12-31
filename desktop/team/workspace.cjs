'use strict';
// Shared by compact rows, the open project, and background notifications.
// No renderer heuristics based on the presence of a "continue" button.
function attention(j){
  if(!['paused','waiting','failed'].includes(j.stage))return '';
  if(j.question||j.questions?.length)return 'answer';
  if(j.hold)return j.hold;
  // Older project files have a message but no structured cause.
  const m=j.message||'';
  if(/按你的选择停在|已暂停，保留完成|已暂停以撤回|重启后已暂停排队/.test(m))return 'parked';
  if(/预留|费用|金额上限|用量回执|扣费|计费/.test(m))return 'fee';
  if(/轮数上限|轮上限|授权剩|剩余 \d+ 轮|项目至少还需/.test(m))return 'rounds';
  if(/连接已断开|连接中断|重新连接|未启动|登录/.test(m))return 'connection';
  return 'action';
}
function reason(e,job){
  if(e.waiting)return 'answer';
  if(e.message==='budget')return /授权剩|本项目至少还需|轮数上限|轮上限/.test(e.pause||'')?'rounds':'fee';
  if(/^(?:channel-|shift-offline|opencode-offline|codex-prepare|codex-login|dsh-login|local-unavailable|queue-offline|interrupted)/.test(e.message))return 'connection';
  if(e.message==='plan-stop')return 'parked';
  return attention({stage:'failed',message:job.message});
}
function shortTitle(brief){
  const raw=String(brief||'').trim();
  const text=raw.replace(/\s+/g,' ');
  if(text.length<=56)return text;
  // Prefer a full task sentence to the beginning of boilerplate from a template.
  const first=raw.split(/[。！？；\n]/,1)[0].trim().replace(/\s+/g,' ');
  if(first.length>=6&&first.length<=56)return first;
  const chars=Array.from(text);
  let line='';
  for(const ch of chars){if(line.length+ch.length>55)break;line+=ch;}
  const finish=line.lastIndexOf('，');
  if(finish>=24)return line.slice(0,finish)+'…';
  const rest=text.slice(line.length);
  if(/^[a-z0-9]/i.test(rest))line=line.replace(/[a-z0-9._-]+$/i,'')||line;
  return line.trimEnd()+'…';
}
function identity(j){
  return {attention:attention(j),editionNo:j.edition?.number||1};
}
// Searches the stored snapshot, never filesystem paths, prompts or attachments.
// IPC returns matched categories only. Matching text is not copied to the board.
function search(jobs,{query,deep=false}){
  if(typeof query!=='string'||query.length>200)throw Error('请用 200 字以内的关键词查找。');
  const fold=t=>t.normalize('NFKC').toLowerCase();
  const key=fold(query.trim());
  if(!key)return [];
  const has=t=>typeof t==='string'&&fold(t).includes(key);
  const found=[];
  for(const j of jobs.values()){
    const hits=[],p=j.stage==='done'?j.product:undefined;
    if(has(j.currentTitle||j.plan?.title||shortTitle(j.brief)))hits.push('标题');
    if(p?.files.some(f=>has(f.name)))hits.push('文件名');
    if(j.pins?.some(pin=>has(pin.text)))hits.push('已确认约定');
    if(has(p?.summary))hits.push('结果摘要');
    if(deep===true){
      if(has(p?.document)||p?.files.some(f=>has(f.text)))hits.push('成果正文');
      if(j.replies.some(r=>has(r.answer)))hits.push('历史回答');
    }
    if(hits.length)found.push({id:j.id,hits});
  }
  return found;
}
function participation(j){
  return j.members.map(driver=>{
    const sent=j.turns.filter(t=>t.driver===driver&&(t.sentAt||t.state==='completed'));
    const roles=new Set();
    for(const t of sent){
      const unit=t.slot&&j.plan?.units?.[t.slot-1]?.title;
      const label=j.mode==='direct'?'直接完成':({plan:'拆分需求',worker:'执行',review:'检查',merge:'整合成果',final:'总验收'})[t.role]||t.label;
      if(label)roles.add(label+(unit?'「'+unit+'」':'')+(t.state==='completed'?'':'（未完成）'));
    }
    const reason=sent.length?'':j.turns.some(t=>t.driver===driver)?'尝试过，未确认发出请求':
      j.steps.some(s=>s.owner===driver)||driver===j.leader||driver===j.reviewer?'还没轮到此工具':'按需分工，本次没有分配工作';
    return {driver,roles:[...roles],reason};
  });
}
const stoppable=['waiting','paused','failed'];
function finish(team,ctx,j,action,fields){
  if(!j||!fields.updated||j.updated!==fields.updated||team.starting||team.saving||team.active?.job===j||team.line.waiting.has(j.id))
    throw Error('项目已变化或仍在处理，请刷新后再试。');
  let text;
  if(action==='end'){
    if(!stoppable.includes(j.stage))throw Error('请先暂停，再结束项目。');
    j.endedFrom={stage:j.stage,message:j.message,at:new Date().toISOString()};
    j.stage='ended';
    text='已结束，未完成部分已停止。保留记录、用量与已保存的文件。';
    j.message=text;
  }else{
    if(j.stage!=='ended'||!stoppable.includes(j.endedFrom?.stage))throw Error('该项目没有可恢复的进度。');
    j.stage=j.endedFrom.stage;j.message=j.endedFrom.message;j.archived=false;
    delete j.endedFrom;
    text='已恢复原进度，尚未发送新请求。';
  }
  j.events.push({ts:new Date().toISOString(),text,slot:0});
  team.save(ctx,j);
  return {id:j.id};
}
module.exports={shortTitle,identity,attention,reason,search,participation,finish};
