'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {page,documentFile,readDocument}=require('./manuscript.cjs');
const {spreadsheet}=require('./workbook.cjs');
const {workbook}=require('./sheets.cjs');
const digest=value=>createHash('sha256').update(value).digest('hex');
const native=name=>/\.(?:pdf|docx|xlsx)$/i.test(name);
const print=name=>/\.pdf$/i.test(name);
function validateSource(name,text){
  if(!native(name))return;
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udfff]/u.test(text)||
    /^(?:data:|%PDF-|PK\x03|UEsDB|JVBERi0|<\?xml|<!DOCTYPE|<html\b)/i.test(text.trim()))
    throw Error('请提供普通正文或表格数据，应用会生成办公文件。请勿传入二进制、网页或 Base64。');
}
// No OS window, untrusted HTML, navigation, preload script or persistent profile.
async function printPage(file){
  const {WebContentsView}=require('electron');
  if(!WebContentsView)throw Error('print');
  const view=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,
    javascript:false,webSecurity:true,backgroundThrottling:false,partition:'relay-print-'+randomUUID()}});
  const wc=view.webContents;
  let timer;
  try{
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',e=>e.preventDefault());
    wc.session.setPermissionRequestHandler((_,__,cb)=>cb(false));
    wc.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','file://*/*']},(_,cb)=>cb({cancel:true}));
    const render=async()=>{
      await wc.loadURL('data:text/html;charset=utf-8;base64,'+Buffer.from(page(file.name,file.text)).toString('base64'));
      return wc.printToPDF({pageSize:'A4',printBackground:true,preferCSSPageSize:true,generateTaggedPDF:true});
    };
    return await Promise.race([render(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('print')),40000);})]);
  }finally{
    clearTimeout(timer);
    if(!wc.isDestroyed())wc.close({waitForBeforeUnload:false});
  }
}
function checkPdf(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length>8*1024*1024||bytes.length<512||!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))||
    !bytes.subarray(-64).includes('%%EOF'))throw Error('print');
  // Reject active object dictionaries. Never interpret compressed font or
  // image streams as PDF names. Our Chromium writer uses direct lengths.
  const raw=bytes.toString('latin1');
  if(!raw.slice(0,1024).includes('/Producer (Skia/PDF'))throw Error('print');
  const streams=/\/Length\s+(\d+)\s*>>\s*stream\r?\n/g;
  let match,offset=0;
  const check=s=>{
    if(/\/(?:JavaScript|Launch|OpenAction|JS|EmbeddedFiles|RichMedia|XFA|URI|GoToR|SubmitForm|AA)\b/.test(
       s.replace(/#([\da-fA-F]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16)))))throw Error('print');
  };
  while((match=streams.exec(raw))){
    check(raw.slice(offset,match.index));
    const end=streams.lastIndex+Number(match[1]);
    if(!/^\r?\n?endstream/.test(raw.slice(end,end+14)))throw Error('print');
    streams.lastIndex=offset=end;
  }
  check(raw.slice(offset));
  return bytes;
}
// A print copy is saved outside the material sent to the models. Retain the
// exact bytes, including embedded fonts, for offline restores and Save As.
function cachedPdf(job,f){
  const saved=job.prints?.find(p=>p.name===f.name&&p.source===f.sha256);
  if(!saved||typeof saved.data!=='string'||saved.data.length>12*1024*1024)throw Error('print');
  const bytes=checkPdf(Buffer.from(saved.data,'base64'));
  if(digest(bytes)!==saved.sha256)throw Error('print');
  return bytes;
}
function validatePrints(job){
  const prints=job.prints||[];
  if(!Array.isArray(prints)||prints.length>12||new Set(prints.map(p=>p.name)).size!==prints.length)throw Error('print');
  const files=job.product?.files.filter(f=>print(f.name))||[];
  if(prints.length>files.length||(job.stage==='done'&&prints.length!==files.length))throw Error('print');
  let total=0;
  for(const p of prints){
    const f=files.find(x=>x.name===p.name);
    if(!f||(total+=cachedPdf(job,f).length)>12*1024*1024)throw Error('print');
  }
}
function bytesFor(job,f){
  if(print(f.name))return cachedPdf(job,f);
  if(/\.xlsx$/i.test(f.name))return spreadsheet(f.name,f.text);
  if(/\.docx$/i.test(f.name))return documentFile(f.name,f.text);
  return Buffer.from(f.text);
}
async function prepare(job,guard,save,render=printPage){
  if(!job.product.files.some(f=>native(f.name)))return;
  const next=[],proof=[];let total=0;
  for(const f of job.product.files){
    guard();
    if(!native(f.name))continue;
    let bytes;
    if(print(f.name)){
      try{
        bytes=job.prints?.some(p=>p.name===f.name&&p.source===f.sha256)?cachedPdf(job,f):checkPdf(await render(f));
        if((total+=bytes.length)>12*1024*1024)throw Error('print');
      }catch{throw Error('print');}
      guard();
      next.push({name:f.name,source:f.sha256,sha256:digest(bytes),data:bytes.toString('base64')});
    }else{
      bytes=bytesFor(job,f);
      if(/\.docx$/i.test(f.name)){
        if(!readDocument(bytes).trim())throw Error('office');
      }else if(!workbook(bytes).select(0,true).values[1])throw Error('office');
    }
    proof.push({name:f.name,source:f.sha256,sha256:digest(bytes),bytes:bytes.length});
  }
  guard();job.prints=next;job.officeFiles=proof;
  if(job.checks?.files)for(const f of job.checks.files){
    const saved=proof.find(item=>item.name===f.name);
    if(saved)Object.assign(f,saved);
  }
  save();
}
function instructions(view){
  const rules=view?.criteria;
  if(!rules||![...(rules.types||[]),...(rules.names||[])].some(n=>/(?:^|\.)(?:xlsx|docx|pdf)$/i.test(n)))return '';
  return '本机排版规则：每个文件使用用户指定的真实扩展名。docx 与 pdf 的 text 提供完整 Markdown，以 # 标题开头，分节用 ##，可用表格。相同 PDF 在写完对应 Word 后另交 pdf，text 只写“@同稿 方案.docx”（替换为对应文件名）。xlsx 的 text 必须是完整逗号分隔的 CSV 数据，第一行直接写唯一列名，禁止代码围栏、公式、二进制和 Base64。预算表逐项填数，最后一行写合计，不列小计。数量和单价都用数字，金额按每行相乘四舍五入到分。应用在核对后生成原生文件、计算公式和打印稿。复核时按这些规则检查原文和数据。';
}
module.exports={instructions,native,print,printPage,prepare,validatePrints,validateSource,bytesFor};
