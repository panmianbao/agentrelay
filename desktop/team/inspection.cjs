'use strict';
const {createHash}=require('node:crypto');
const digest=text=>createHash('sha256').update(text).digest('hex');
// Leave room for the role instructions, response schema and transport envelope.
// Ollama counts UTF-8 bytes of a JSON message whose content is itself JSON.
function fits(driver,view){
  const data=JSON.stringify(view);
  if(driver==='ollama')return Buffer.byteLength(JSON.stringify(data))<=18500;
  if(driver==='dsh'||driver==='qwenwork')return data.length<=93000;
  return data.length<=72000;
}
function manifest(product){
  return product.files.map(({name,sha256,text})=>({name,sha256,characters:text.length}));
}
function mergeInput(driver,view){
  if(fits(driver,view))return view;
  const {previous,approved}=view;
  let next=previous?{...view,previous:{summary:previous.summary,files:manifest(previous),
    notice:'上一稿体积较大，仅列清单。请依照修改意见和已通过的资料重新生成所有文件。'}}:view;
  if(fits(driver,next))return next;
  next={...next,approved:approved.map(({slot,delivery,by,title})=>({slot,delivery,by,title}))};
  if(fits(driver,next))return next;
  throw Object.assign(Error('too-much'),{pause:'已验收的材料合在一起超出负责人的单轮容量。请在相关分工点「调整这项要求」，让它只交关键数据和结论后再继续。'});
}

function sections(driver,view){
  const {product,...evidence}=view;
  const files=manifest(product);
  const parts=[];
  let common={...evidence,files,product:{summary:product.summary,document:product.document,
    verification:product.verification,files:[]}};
  let outline=false;
  const room=entry=>fits(driver,{...entry,reserve:'x'.repeat(driver==='ollama'?4500:10000)});
  if(!room(common)){
    outline=true;
    common={requirement:view.requirement,criteria:view.criteria,changes:view.changes,files,
      product:{summary:product.summary,files:[]}};
    if(!room(common))common={files,product:{files:[]},notice:'原始需求和整合依据另分段逐项检查。'};
  }
  const add=(kind,name,text,sha256=digest(text))=>{
    let pos=0;
    const make=end=>({...common,inspection:{mode:'part',kind,name,start:pos,end,
      characters:text.length,sha256,index:parts.length+1,total:999999},
      product:{...common.product,...(kind==='file'?{files:[{name,text:text.slice(pos,end)}]}:{material:text.slice(pos,end)})}});
    while(pos<text.length){
      let low=pos,high=text.length;
      while(low<high){
        const i=Math.ceil((low+high)/2);
        if(fits(driver,make(i)))low=i;else high=i-1;
      }
      if(low<text.length){
        const line=text.lastIndexOf('\n',low-1);
        if(line>pos+(low-pos)*0.82)low=line+1;
        if(/[\ud800-\udbff]/.test(text[low-1]))low--;
      }
      if(low<=pos)throw Error('turn-size');
      parts.push(make(low));pos=low;
    }
  };
  if(outline){
    // Every byte of evidence and of the document is still inspected in its
    // own right, even when it cannot be repeated in the other parts.
    add('evidence','需求与验收记录',JSON.stringify(evidence));
    add('document','整合正文',JSON.stringify({summary:product.summary,document:product.document,verification:product.verification}));
  }
  for(const f of product.files)add('file',f.name,f.text,f.sha256);
  for(const p of parts)p.inspection.total=parts.length;
  const assemble=reports=>{
    const reviews=reports.map((r,i)=>({index:i+1,name:r.name,start:r.start,end:r.end,report:r.report}));
    for(const size of [1600,600,200,80]){
      const join={...common,inspection:{mode:'join',complete:reports.length===parts.length,
        total:parts.length,outline,checks:reviews.map(x=>({...x,report:x.report.slice(0,size)}))}};
      if(fits(driver,join))return join;
    }
    throw Object.assign(Error('turn-size'),{pause:'材料已经分段检查，但总表仍太长。请选择「缩短后重新整合」，原分工结果会保留。'});
  };
  return {parts,assemble};
}

function directions(view){
  if(view.mode==='direct')return '这是直接做模式。请你独立完成原始需求，不用拆分任务，直接产出最终正文或文件。没有前序任务，不虚构其他成员或人工验收。';
  if(view.inspection?.mode==='part')return '本轮为分段验收。只检查 inspection 指定的文件片段或 product.material 原始材料，包括其中的数字和细节。片段外的文件另有验收，不因缺少其他部分退回。报告本段的核对依据和关键数据，供下一轮交叉比对。';
  if(view.inspection?.mode==='join')return '这是各段完成后的总核对。逐项比对 files 文件清单、原始要求和 inspection.checks 中各段的核验结果，只在覆盖完整、不同段结论一致并满足要求时通过。不能宣称本轮单独读了所有原文。';
  return '';
}

async function inspect({job,view,review,save,progress,current}){
  const driver=job.reviewer||job.leader;
  if(fits(driver,view)){
    job.audit={mode:'whole',count:1,done:[],manifest:manifest(view.product)};
    save();
    const answer=await review(view);
    if(answer.verdict==='pass')job.audit.done.push({name:'整份成果',report:answer.report});
    return answer;
  }
  const {parts,assemble}=sections(driver,view);
  const key=digest(JSON.stringify({driver,model:job.models[driver],view,parts:parts.map(p=>p.inspection)}));
  if(job.audit?.key!==key){
    job.audit={mode:'parts',key,done:[],count:parts.length,manifest:manifest(view.product)};
    save();
  }
  const audit=job.audit;
  // Use a contiguous, byte-identical prefix only. A new requirement, result,
  // file, reviewer or review scope invalidates the old receipts.
  if(!Array.isArray(audit.done)||audit.done.length>parts.length||
    audit.done.some((r,i)=>r.hash!==digest(JSON.stringify(parts[i]))||typeof r.report!=='string'))throw Error('changed');
  for(let i=audit.done.length;i<parts.length;i++){
    const part=parts[i],scope=part.inspection;
    await current();
    progress('final','正在检查第 '+(i+1)+' / '+parts.length+' 段 · '+scope.name+'。已通过的部分会保留。');
    const result=await review(part);
    await current();
    if(result.verdict!=='pass')return {...result,changes:(scope.name+' 第 '+(i+1)+' 段。'+result.changes).slice(0,1500)};
    audit.done.push({...scope,hash:digest(JSON.stringify(part)),report:result.report});
    save();
  }
  if(audit.done.length!==parts.length)throw Error('changed');
  await current();
  progress('final','已逐段检查全文。正在比对 '+parts.length+' 段内容、文件清单和原始要求。');
  const answer=await review(assemble(audit.done));
  if(answer.verdict==='pass')audit.cross=answer.report;
  return answer;
}
module.exports={fits,inspect,sections,mergeInput,directions};
