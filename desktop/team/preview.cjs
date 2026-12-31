'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {validateFiles,checkFolder,folderFor,inspectExport}=require('./product.cjs');
const {readDocument,parts}=require('./manuscript.cjs');
const {table}=require('./table.cjs');
const {localParent}=require('./destinations.cjs');
function fail(){throw Error('文件或项目已变化，请重新选择。');}
function safeFolder(team,j){
  if(j?.stage!=='done')fail();
  const root=localParent(team.require().dest.resolve(j,team.output));
  const folder=folderFor(root,j);
  checkFolder(folder);
  if(path.dirname(fs.realpathSync(folder))!==fs.realpathSync(root))fail();
  return folder;
}
function diskBytes(team,job,file){
  const folder=safeFolder(team,job);
  const full=path.resolve(folder,...file.name.split('/'));
  if(!full.startsWith(folder+path.sep))fail();
  localParent(path.dirname(full));
  const st=fs.lstatSync(full);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!fs.realpathSync(full).startsWith(fs.realpathSync(folder)+path.sep))fail();
  if(st.size>8*1024*1024)throw Error('文件已超过 8 MB，无法在此预览。');
  const fd=fs.openSync(full,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const stable=()=>{const after=fs.fstatSync(fd);
      if(after.size!==st.size||after.ino!==st.ino||after.dev!==st.dev||after.nlink!==1||after.mtimeMs!==st.mtimeMs)fail();};
    stable();const bytes=Buffer.alloc(st.size);
    if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length)fail();
    stable();return bytes;
  }finally{fs.closeSync(fd);}
}
const plain=value=>value.replace(/\r\n?/g,'\n').trim();
const impact=require('./sheet-impact.cjs');
const sheets=new WeakMap();
function officePath(team,fields){
  const ctx=team.require(),j=ctx.jobs.get(fields?.id);
  if(!j||j.stage!=='done'||j.updated!==fields.updated||!Number.isInteger(fields.index))fail();
  const file=validateFiles(j.product.files)[fields.index];
  if(!file||!/\.(?:pptx|docx|xlsx)$/i.test(file.name))fail();
  // Always regenerate from the checked, inert source and compare the bytes.
  // Never trust a path from the renderer, a stored checksum or an edited file.
  const folder=safeFolder(team,j);
  const expected=require('./office.cjs').bytesFor(j,file);
  const bytes=diskBytes(team,j,file);
  if(!expected.equals(bytes))throw Error('这份文件有变化。请先比较修改内容，或另存已经验收的原稿。');
  return path.join(folder,...file.name.split('/'));
}
function slides(file,bytes){
  const {name}=file,deck=require('./powerpoint.cjs');
  if(bytes){
    const pages=deck.readSlides(bytes);
    return {name,text:pages.map(p=>p.paragraphs.join('\n')).join('\n\n'),warnings:['只比较演示文稿中的文字和表格。样式、图片、备注及动画需在办公软件中核对。'],
      slides:pages.map((p,i)=>({title:p.paragraphs[0]||'第 '+(i+1)+' 页',blocks:p.paragraphs.slice(1).map(value=>({type:'text',value}))}))};
  }
  return {name,text:plain(file.text),warnings:['按页预览验收文字与表格。实际字体和版面请在 WPS 演示或 PowerPoint 中查看。'],
    slides:deck.layout(file.text).map(p=>({cover:p.cover,title:p.title+(p.continuation>1?'（续）':''),blocks:p.blocks.map(b=>
      b.type==='table'?{type:'table',rows:b.rows}:{type:'text',value:b.value,label:b.label})}))};
}
function content(file,bytes){
  const {name}=file,ext=path.extname(name).toLowerCase();
  if(ext==='.pptx')return slides(file,bytes);
  let text=file.text,warnings=[],rows,blocks,positions,sheet;
  if(bytes){
    if(ext==='.pdf')return {name,warnings:['外部改过的 PDF 仅比较文件校验值和大小，请在可信的阅读器中查看排版。'],binary:true,
      size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    if(ext==='.xlsx'){
      const data=sheet=impact.read(bytes);
      rows=data.values;positions={rows:data.sourceRows,fields:data.fields};warnings=[...data.warnings];

    }else if(ext==='.docx'){
      text=plain(readDocument(bytes));
      warnings.push('仅比较主文档的可见文字，忽略样式、图片、批注和页眉页脚。');
    }else{
      if(bytes.length>512*1024)throw Error('手改文本过大，暂不提供逐行对照。');
      text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    }
  }
  if(!rows&&['.xlsx','.csv','.tsv'].includes(ext)){
    try{rows=table(text,ext==='.tsv'?'\t':',');}
    catch{warnings.push('表格行列不齐，以下按原文显示。');}
  }
  if(rows){
    if(rows.length*rows[0].length>150000||rows[0].length>150||rows.length>50001)throw Error('表格超出预览范围。');
    const view={name,rows,warnings,positions};
    if(sheet)sheets.set(view,sheet);
    return view;
  }
  if((!bytes&&['.docx','.pdf'].includes(ext))||ext==='.md'){
    blocks=parts(name,text);
    if(ext==='.pdf')warnings.push('这里显示验收正文，实际分页以打印稿为准。');
  }else if(['.html','.js','.mjs','.cjs'].includes(ext))warnings.push('只显示源文件文字，不运行网页或脚本。');
  return {name,text:plain(text),blocks,warnings};
}
function compare(job,file,other,mode){
  if(other.binary)return {before:file.sha256,after:other.sha256};
  let base=content(file);
  if(mode==='disk'&&/\.docx$/i.test(file.name))base={text:plain(readDocument(require('./office.cjs').bytesFor(job,file)))};
  if(mode==='disk'&&/\.(?:xlsx|pptx)$/i.test(file.name))base=content(file,require('./office.cjs').bytesFor(job,file));
  const tabular=!!base.rows&&!!other.rows;
  const asLines=x=>x.rows?x.rows.map(r=>r.join('\t')):x.text.split('\n');
  const before=tabular?base.rows:asLines(base),after=tabular?other.rows:asLines(other);
  const deltas=[];
  let count=0,size=0;
  function add(place,a,b){
    if(a===b)return;
    count++;
    if(deltas.length<400&&size<78000){
      deltas.push({place,a,b});
      size+=(a?.length||0)+(b?.length||0);
    }
  }
  const {column}=require('./ooxml.cjs');
  if(tabular&&mode==='disk'&&other.positions){
    const positions=other.positions;
    const visible=new Set(positions.fields);
    const current=new Map(positions.rows.map((n,i)=>[n,new Map(positions.fields.map((k,c)=>[k,after[i][c]]))]));
    const columns=[...new Set([...before[0].map((_,i)=>i),...visible])].sort((a,b)=>a-b);
    const rows=[...new Set([...before.map((_,i)=>i+1),...positions.rows])].sort((a,b)=>a-b);
    let uncached=0;
    const local=sheets.get(other);
    for(const n of rows)for(const k of columns){
      const ref=column(k)+n;
      if(local?.signatures.get(ref)?.uncached){uncached++;continue;}
      add(ref,before[n-1]?.[k],current.get(n)?.get(k));
    }
    const more=sheets.has(base)&&sheets.has(other)?impact.compare(job,file,sheets.get(base),sheets.get(other),count):{};
    return {count,deltas,tabular,...(uncached?{uncached}:{}),...more};
  }
  for(let i=0;i<Math.max(before.length,after.length);i++){
    if(tabular){
      const a=before[i]||[],b=after[i]||[];
      for(let k=0;k<Math.max(a.length,b.length);k++)add(column(k)+(i+1),a[k],b[k]);
    }else add('第 '+(i+1)+' 行',before[i],after[i]);
  }
  return {count,deltas,tabular};
}
function inspect(team,ctx,job,fields){
  if(job?.stage!=='done'||job.updated!==fields.updated)fail();
  const files=validateFiles(job.product.files),f=files[fields.index];
  if(!Number.isInteger(fields.index)||!f)fail();
  const mode=fields.mode||'verified';
  const parent=ctx.jobs.get(job.edition?.parent);
  const older=parent?.stage==='done'?validateFiles(parent.product.files):[];
  const requested=fields.previous;
  const peers=older.filter(x=>path.extname(x.name).toLowerCase()===path.extname(f.name).toLowerCase());
  const previous=Number.isInteger(requested)?older[requested]:older.find(x=>x.name===f.name)||(peers.length===1?peers[0]:null);
  const copies=job.savedCopies||[];
  const history=Number.isInteger(fields.copy)&&fields.copy>=0?copies[fields.copy]:null;
  if(fields.copy>=0&&!history)fail();
  const source=history?{...job,copyId:history.copyId||undefined}:job;
  let state='unsafe';
  try{state=inspectExport(ctx.dest.resolve(source,team.output),source).files[fields.index].status;}catch{}

  const latest=team.inspect(job);
  // Keep cross-file links accurate while navigating a user-requested comparison.
  if(fields.refreshBudget===true)changeSummary(team,job,latest);
  const status={ok:latest.ok,files:latest.files,at:new Date().toISOString()};
  const out={mode,status,copies:copies.map(c=>c.at),copy:history?fields.copy:-1,index:fields.index,name:f.name,state,number:job.edition?.number||1,versions:older.map(o=>o.name),
    previous:older.indexOf(previous),prior:parent?.edition?.number||1,reason:job.edition?.reason||job.changes?.at(-1)?.text||'',
    added:older.length?files.filter(x=>!older.some(o=>o.name===x.name)).map(x=>x.name):[],
    removed:older.filter(o=>!files.some(x=>x.name===o.name)).map(o=>o.name)};
  if(mode==='verified')return {...out,data:content(f)};
  if(mode==='parent'){
    if(!previous)return {...out,data:content(f)};
    const data=content(f);
    const diff=compare(parent,previous,data,mode);
    if(/\.xlsx$/i.test(f.name)&&/\.xlsx$/i.test(previous.name)){
      const {bytesFor}=require('./office.cjs');
      diff.formulas=impact.formulas(impact.read(bytesFor(parent,previous)),impact.read(bytesFor(job,f)));
    }
    return {...out,data,diff};
  }
  if(mode!=='disk'||!['changed','intact'].includes(state))fail();
  if(state==='intact')return {...out,data:content(f),diff:{count:0,deltas:[]}};
  let data;
  try{data=content(f,diskBytes(team,source,f));}catch{throw Error('修改后的内容暂时无法安全预览。原稿仍在，请检查文件格式、大小、权限和位置。');}
  if(data.binary){
    const original=job.officeFiles?.find(o=>o.name===f.name);
    return {...out,data,diff:{before:original?.sha256,after:data.sha256}};
  }
  return {...out,data,diff:compare(job,f,data,mode)};
}
// Limit this to a user-initiated local file check. No recalculation or
// inspection of edited documents runs in a background refresh.
function changeSummary(team,job,status){
  if(status.ok||job.stage!=='done')return status;
  for(const f of status.files){
    if(f.status!=='changed'||!(/\.xlsx$/i.test(f.name)))continue;
    try{
      const file=job.product.files.find(v=>v.name===f.name);
      const result=compare(job,file,content(file,diskBytes(team,job,file)),'disk').impact;
      if(!result)continue;
      const {totalLine,warning,why,cells,totalCell}=result;
      f.budget={totalLine,warning,why,cells,totalCell,documents:(result.documents||[]).map(d=>({
        name:d.name,pages:d.pages,lines:d.hits.map(h=>h.line),...(d.more?{more:true}:{})
      }))};
    }catch{/* Keep the authoritative file state even when a comparison fails. */}
  }
  return status;
}
function saveCalculation(team,fields,parent){
  const ctx=team.require(),job=ctx.jobs.get(fields?.id);
  if(!job||fields.mode!=='disk'||!fields.digest)fail();
  const fresh=inspect(team,ctx,job,fields);
  if(fresh.state!=='changed'||!fresh.diff?.impact?.source)fail();
  return impact.save(fresh.name,fresh.diff.impact,fields.digest,parent);
}
module.exports={safeFolder,officePath,inspect,content,changeSummary,saveCalculation};
