'use strict';
// Only user-confirmed conditions cross an edition boundary. A suggestion is a
// local reference, never an instruction copied from a model or an attachment.
const {createHash}=require('node:crypto');
const key=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,28);
function recipients(j){
  return JSON.stringify([j.leader||'',j.reviewer||j.leader||'',[...(j.members||[])].sort()]);
}
const chosen=j=>(j.edition?.terms||[]).filter(t=>t.status==='use'&&t.text);
const request=j=>[j.brief,...chosen(j).map(t=>'上一版已确认　'+t.text)].join('\n');
function hasPastDate(text,now=new Date()){
  for(const m of text.matchAll(/(?<!\d)(20\d{2})[年./-](\d{1,2})[月./-](\d{1,2})(?:日|号)?(?!\d)/g)){
    const [y,month,day]=m.slice(1).map(Number),d=new Date(y,month-1,day);
    if(d.getFullYear()===y&&d.getMonth()===month-1&&d.getDate()===day&&d<new Date(now.getFullYear(),now.getMonth(),now.getDate()))return true;
  }
  return false;
}
function suggestions(j){
  if(!j||!['ended','done'].includes(j.stage))return [];
  const entries=[],unique=new Set();
  function add(text,source){
    // Never split between digits in a decimal or a thousands group.
    const chunks=String(text||'').split(/[\n。；;]+|[，,](?=\s*(?:地点|时间|日期|地址|预算|交通费|餐费|集合(?:时间|地点)|参加人数|参与人数|总预算|经费上限|AI\s*费用))/);
    for(let raw of chunks){
      const s=raw.trim();
      if(!s||s.length>1200||unique.has(s)||/^(?:已附|补充文件|请看附件|已补充资料|本次补充资料)/.test(s)||
        /(?:密钥|令牌|口令|密码|验证码|token\s*[=:]|sk-[\w-]{12}|https?:\/\/|[a-z]:\\)/i.test(s))continue;
      const label=/日期|时间|周[一二三四五六日天]|(?:[0-9]月|\d{4}[-/.年])/.test(s)?'日期或时间':
        /地点|门口|会场|公园|集合点|园区|地址|广场/.test(s)?'地点':
        /费用|预算|上限|经费|元/.test(s)?'金额':/\d|人数|名额/.test(s)?'数量':'补充要求';
      unique.add(s);entries.push({ref:key(j.id,source,s),text:s,label,source,past:hasPastDate(s)});
    }
  }
  for(const t of chosen(j))add(t.text,'上版沿用');
  const changes=j.changes||[],replies=j.replies||[];
  for(let n=0;n<=changes.length;n++){
    if(n)add(changes[n-1].text,'变更 '+n);
    for(const [i,r] of replies.entries())if((r.afterChange||0)===n&&r.answer){
      const scoped=require('./money-rules.cjs').entries({brief:'',replies:[{...r,afterChange:0}]}).at(-1).text;
      let value=scoped;
      if(/^(?:约|共|最多|至少)?[0-9]{1,8}(?:\.\d\d?)?(?:元|人|位|轮)?[。]?$/.test(scoped.trim())){
        const hint=r.text||'';
        if(/AI|调用|模型|接口/i.test(hint)&&/花费|上限|预算|金额|费用/.test(hint))value='AI 费用上限 '+scoped;
        else if(/参加人数|几人|多少人|人数/.test(hint))value='参加人数 '+scoped.replace(/(?:[人位])?。?$/,'人');
      }
      add(value,'回答 '+(i+1));
    }
  }
  return entries;
}
function select(parent,job,selection,draft){
  if(selection===undefined)return [];
  if(!Array.isArray(selection))throw Error('请重新选择要沿用的条件。');
  const items=suggestions(parent);
  const lookup=new Map(items.map(t=>[t.ref,t]));
  if(selection.length!==items.length||new Set(selection.map(t=>t?.ref)).size!==items.length||
     selection.some(t=>!lookup.has(t?.ref)))throw Error('上版补充条件有变化，请重新核对。');
  // Replay in the original order. The renderer supplies references and choices only.
  const answers=new Map(selection.map(x=>[x.ref,x]));
  const rows=items.map(item=>{
    const s=answers.get(item.ref);
    const grant=s.status==='use'&&s.recipients===recipients(job)&&job.members.length>0;
    const status=grant?'use':s.status==='skip'?'skip':'pending';
    if(status==='pending'&&!draft)throw Error('上版补充条件待确认。更换接收人后，请重新选择沿用或跳过。');
    const {ref,label,source}=item;
    return {ref,label,source,status,...(grant?{text:item.text,recipients:s.recipients}:{})};
  });
  if(rows.reduce((n,t)=>n+(t.text?.length||0)+18*(t.status==='use'),job.brief.length)>10000)
    throw Error('新需求和沿用条件合计过长，请精简后再继续。');
  return rows;
}
function restore(j,parent){
  if(!j.edition?.terms?.length)return [];
  const map=new Map(suggestions(parent).map(x=>[x.ref,x]));
  return j.edition.terms.map(t=>map.has(t.ref)?{...t,...map.get(t.ref)}:{...t,text:'上版条件已不可用',status:'skip',revoked:true});
}
function validate(j){
  for(const t of j.edition?.terms||[])if(t.status==='use'&&
    (t.recipients!==recipients(j)||typeof t.text!=='string'||key(j.edition.parent,t.source,t.text)!==t.ref))
    throw Error('沿用条件或接收范围已变化，请重新核对。');
}
module.exports={chosen,request,hasPastDate,suggestions,select,restore,recipients,validate};
