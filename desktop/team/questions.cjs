'use strict';
// Only coalesce the same question. Similar topics may need different answers.
const {randomUUID}=require('node:crypto');
const key=text=>text.normalize('NFKC').trim().replace(/^请问[\s,，]*/,'').replace(/\s+/g,' ').replace(/[?？。]+$/,'').trim()||text;
const pending=j=>j.questions??(j.question?[{...j.question,id:'legacy'}]:[]);
function put(j,items){
  j.questions=items;
  if(items.length)j.question=items[0];
  else delete j.question;
}
function ask(j,{text,slot}){
  const rows=pending(j);
  if(!rows.some(r=>r.slot===slot&&key(r.text)===key(text)))
    put(j,[...rows,{id:randomUUID(),slot,text}]);
}
function groups(j){
  const map=new Map();
  for(const r of pending(j)){
    const k=key(r.text);
    if(!map.has(k))map.set(k,{id:r.id,text:r.text,slots:[]});
    const slots=map.get(k).slots;
    if(!slots.includes(r.slot))slots.push(r.slot);
  }
  return [...map.values()].map(q=>({...q,slots:q.slots.sort((a,b)=>a-b)}))
    .sort((a,b)=>a.slots[0]-b.slots[0]);
}
function waiting(j,slot){return pending(j).some(r=>r.slot===slot);}
function checkpoint(j){
  const list=groups(j);
  if(!list.length)return;
  const message=list.length===1?list[0].text:'有 '+list.length+' 个问题等你补充。可以一次回答，也可以先填知道的部分。';
  throw Object.assign(Error('waiting'),{waiting:message});
}
// Never let a stale form address a different question. Validate the entire
// submission before applying any of it. Write each answer to its own task.
function answers(j,fields){
  const list=groups(j);
  const typed=fields.answers??(list.length===1&&fields.answer?{[list[0].id]:fields.answer}:{});
  if(!typed||typeof typed!=='object'||Array.isArray(typed))throw Error('请重新打开补充资料卡。');
  const resolved=new Map();
  for(const [id,answer] of Object.entries(typed)){
    const q=list.find(x=>x.id===id);
    if(!q)throw Error('问题已经更新，请核对后再补充。');
    if(typeof answer!=='string'||answer.length>2000||answer.includes('\0'))throw Error('每个问题请补充不超过 2000 个字。');
    if(q.text.startsWith('请确认这笔限额。')&&answer.trim()&&/^[\s\d.,元块¥￥]+$/.test(answer))
      throw Error('这里需要确认金额对应的范围。请写“仅此项”“全队总预算”，或写明项目和金额。');
    if(answer.trim())resolved.set(key(q.text),answer.trim());
  }
  if(list.length&&!resolved.size)throw Error('请至少补充一个问题的答案。');
  return ()=>{
    const keep=[];
    for(const r of pending(j)){
      const answer=resolved.get(key(r.text));
      if(answer)j.replies.push({slot:r.slot,text:r.text,answer,id:randomUUID(),afterChange:j.changes?.length||0});
      else keep.push(r);
    }
    put(j,keep);
    if(j.unsent)j.unsent=j.unsent.filter(r=>keep.some(q=>q.id===r.question));
  };
}
function revise(j,slots){
  put(j,pending(j).filter(r=>r.slot&&!slots.includes(r.slot)));
  // A new generation has a fresh journal. Preserve the user's answers there.
  for(const r of j.replies)if(slots.includes(r.slot))r.saved=false;
}
module.exports={ask,waiting,checkpoint,answers,groups,revise};
