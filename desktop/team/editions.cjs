'use strict';
// The parent contributes a manifest only. A draft does not inherit the old
// document body, recipients, or permission to spend on a new model.
function applyEdition(ctx,fields,job,draft,draftOnly){
  const info=fields.edition??draft?.edition;
  if(!info)return;
  const parent=ctx.jobs.get(info.parent);
  if(!parent||parent===draft||!['ended','done'].includes(parent.stage)||
    (draft?.edition&&draft.edition.parent!==info.parent)||!Array.isArray(info.items))
    throw Error('上版项目已变化，请重新选择原项目。');
  const base=parent.edition?.base||parent.id;
  const number=draft?.edition?.number||1+[...ctx.jobs.values()].reduce((n,j)=>j.edition?.base===base?Math.max(n,j.edition.number):n,1);
  const items=[];
  const old=draft?.edition?.items||parent.sources?.filter(f=>!f.revoked)||[];
  for(const meta of old){
    const f=parent.sources.find(r=>r.ref===meta.ref);
    const choice=info.items.find(x=>x.ref===meta.ref);
    const index=job.sources.findIndex(x=>x.priorRef===meta.ref);
    const item=job.sources[index];
    if(item&&item.reusedFrom&&(item.reusedFrom!==parent.id||!f||f.revoked||
      f.contentHash!==item.contentHash||f.hash!==item.hash))throw Error('上版片段已撤回或变化，请重新选择资料。');
    const status=item?(item.reusedFrom?'reuse':'replace'):choice?.status==='skip'||f?.revoked?'skip':'pending';
    if(status==='pending'&&!draftOnly)throw Error('还有上版资料待确认，请逐份选择沿用、替换或本次不用。');
    items.push({ref:meta.ref,name:meta.name,kind:meta.kind,hash:meta.hash,range:meta.range,status,revoked:!!f?.revoked});
  }
  const tokens=job.sources.filter(x=>x.priorRef).map(f=>f.priorRef);
  if(new Set(tokens).size!==tokens.length||tokens.some(t=>!items.some(x=>x.ref===t)))throw Error('资料选择有重复，请重新确认。');
  if(info.reason!=null&&(typeof info.reason!=='string'||info.reason.length>220||info.reason.includes('\0')))throw Error('版本说明请控制在 220 字内。');
  const terms=require('./carry.cjs').select(parent,job,info.terms,draftOnly);
  job.edition={parent:parent.id,base,number,items,...(terms.length?{terms}:{}),...(info.reason?.trim()?{reason:info.reason.trim()}:{})};
}
// Locate tasks whose original inputs need to be supplemented. Workers on
// other tasks do not receive this file; dependent work needs permission for
// the predecessor's *result* as well.
function scope(j,q){
  const slots=q.slots.filter(n=>n>0);
  const affected=new Set(slots);
  for(let pass=0;pass<j.steps.length;pass++){
    const before=affected.size;
    for(const [i,u] of (j.plan?.units||[]).entries())if(u.needs.some(n=>affected.has(n)))affected.add(i+1);
    if(before===affected.size)break;
  }
  return {affected:[...affected],required:[...new Set([j.leader,j.reviewer||j.leader,...[...affected].map(n=>j.steps[n-1].owner)])]};
}
module.exports={applyEdition,scope};
