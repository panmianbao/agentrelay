'use strict';
// Negative instructions live alongside the minimum checklist. Persist plain
// arrays (not Sets) so paused, restored and freshly created jobs agree.
const intent=require('../ui/requests.js');
const ext=n=>n.split('.').at(-1).toLowerCase();
const lower=n=>n.toLowerCase();
const typesOf=x=>new Set([...x.types,...x.names.map(ext)]);
const limit=(x,t)=>Math.max(x.names.filter(n=>ext(n)===t).length,x.counts?.[t]||Number(x.types.includes(t)));
function boundaries(job){
  const banned=new Set(),deleted=new Set(),reduced=new Set(),titles=new Map();
  let only=/(?:只要|仅需|只需要|只交|仅交)[^。；;\n]{0,22}(?:文字|正文|文本)[，,]?(?:不要|无需|不交|不用|不需要)(?:再)?(?:任何|单独)?(?:交付?|提供|制作|生成)?(?:附件|文件)/.test(job.brief.replace(/[ \t]/g,''))||job.brief.split(/[。；;！!\n]/).some(clause=>intent.restrict(clause)&&
    /(?:只|仅)(?:交付?|输出|提交|提供|生成|保留|给我?)\s*(?:[^。；，,\n]{0,40})(?:\.[\w]{1,8}\b|Word|PPTX?|Excel|CSV|PDF|Markdown|HTML|网页|文档|表格)/i.test(clause));
  const restrict=(type,name)=>banned.has(type)||name&&deleted.has(lower(name));
  function change(prior,next){
    const old=typesOf(prior),now=typesOf(next);
    if(next.replace)only=next.exclusive;
    if(/(?:其他|其余|附加|额外)(?:的)?(?:格式|文件|材料)?(?:也)?(?:可以|不限|允许|不限制)(?:交|附|提供|加|$)/.test(next.raw||''))only=false;
    for(const type of next.drops)if(!now.has(type))banned.add(type);
    for(const name of next.dropNames)deleted.add(lower(name));
    if(next.replace)for(const type of old)if(!now.has(type))banned.add(type);
    for(const type of now){
      banned.delete(type);
      if(old.has(type)&&limit(prior,type)>limit(next,type))reduced.add(type);
      if(next.partial.has(type))titles.set(type,next.partial.get(type));
      else if(limit(next,type)>limit(prior,type))titles.delete(type);
    }
    for(const name of next.names)deleted.delete(lower(name));
  }
  function effective(job,names,types){
    // Per-file conditions must not resurrect a withdrawn file. Keep all
    // unrelated constraints, including manually assigned columns and names.
    if(!job.requirements)return job;
    const keep=name=>!restrict(ext(name),name)&&(!only||names.some(n=>lower(n)===lower(name))||
      types.includes(ext(name))&&!names.some(n=>ext(n)===ext(name)));
    const req={...job.requirements};
    if(req.fileRules)req.fileRules=req.fileRules.filter(r=>keep(r.name)).map(r=>r.sameAs&&!keep(r.sameAs)?{...r,sameAs:''}:r);
    if(req.summaryName&&!keep(req.summaryName)){delete req.summaryName;delete req.tableMode;}
    return {...job,requirements:req};
  }
  function fields(){
    return {...(only?{onlyListed:true}:{}),...(banned.size?{excludedTypes:[...banned]}:{}),
      ...(deleted.size?{excludedNames:[...deleted]}:{}),...(reduced.size?{reducedTypes:[...reduced]}:{}),
      ...(titles.size?{excludedTitles:Object.fromEntries(titles)}:{})};
  }
  return {change,effective,fields};
}
function checkScope(files,spec,check){
  const allowed=typesOf(spec);
  const blocked=files.filter(({name})=>spec.excludedNames?.includes(lower(name))||
    spec.excludedTypes?.includes(ext(name))||spec.excludedTitles?.[ext(name)]&&name.includes(spec.excludedTitles[ext(name)]));
  if(spec.excludedNames||spec.excludedTypes||spec.excludedTitles)
    check('已取消的交付不再附带',!blocked.length,'仍包含已取消的文件 '+blocked.map(f=>f.name).join('、')+'。请移除，不要补交同类替代品。');
  if(!spec.onlyListed&&!spec.reducedTypes)return;
  // The merge step persists a text-only answer in one Markdown file.
  // It is not an additional attachment supplied by the model.
  if(spec.onlyListed&&!allowed.size&&files.length===1&&files[0].name==='工作成果.md')return;
  const excess=[];
  // Named files fill their own slots before any other file of the same type.
  for(const type of new Set(files.map(f=>ext(f.name)))){
    if(!spec.onlyListed&&!spec.reducedTypes?.includes(type))continue;
    const all=files.filter(f=>ext(f.name)===type);
    const named=spec.names.filter(n=>ext(n)===type);
    const slots=allowed.has(type)?Math.max(0,limit(spec,type)-named.length):0;
    excess.push(...all.filter(f=>!named.includes(f.name)).slice(slots).map(f=>f.name));
  }
  check('交付范围与最新清单一致',!excess.length,'超出最新交付范围 '+excess.join('、')+'。请只交清单内的文件和份数。');
}
module.exports={boundaries,checkScope};
