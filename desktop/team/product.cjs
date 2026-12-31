'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {Script}=require('node:vm');
const office=require('./office.cjs');
const allowed=/\.(?:docx|xlsx|pptx|pdf|md|txt|csv|tsv|json|html|css|js|cjs|mjs|jsx|ts|tsx|py|java|go|rs|sql|xml|vue|yaml|yml|toml|c|cpp|h|cs)$/i;
const hash=s=>createHash('sha256').update(s).digest('hex');
function fail(text){throw Error(text);}
function nameOf(value){
  if(typeof value!=='string')fail('文件名无效。');
  const name=value.normalize('NFC');
  if(/\.(?:docm?|xlsm?|pptm?)$/i.test(name))fail('旧版 Office 和含宏文件无法直接交付。可改用 .docx、.xlsx、.pptx 或 .pdf，请先确认。');
  const parts=name.split('/');
  if(!allowed.test(name)||name.length>112||parts.length>5||parts.some(p=>
    !p||p.length>70||p.startsWith('.')||p.trim()!==p||p.endsWith('.')||
    /[\\:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(p)||
    /^(?:con|nul|prn|aux|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\s*\.|$)/i.test(p)))
      fail('请用简短的普通文件名。不能使用绝对路径、隐藏目录、保留名称或可执行文件。');
  return name;
}
function checkFile(name,text){
  if(typeof text!=='string'||!text.trim()||text.includes('\0')||text.length>48000)fail('文件内容应为 1 到 48000 个字符。');
  office.validateSource(name,text);
  if(/\.json$/i.test(name))try{JSON.parse(text);}catch{fail('JSON 内容无法解析，请修正后重写。');}
  if(/\.html$/i.test(name)&&(!/<html[\s>]/i.test(text)||!/<\/html\s*>/i.test(text)||!/<body[\s>]/i.test(text)))fail('请提供含 html 和 body 的完整页面。');
  if(/\.cjs$/i.test(name))try{new Script(text);}catch{fail('CommonJS 语法未通过检查，请修正后重写。');}
}
function addFile(files,name,text){
  name=nameOf(name);
  let sameAs;
  if(office.print(name)&&typeof text==='string'&&text.trim().startsWith('@同稿')){
    const source=files.find(f=>f.name===text.trim().slice(3).trim()&&/\.(?:docx|md|txt)$/i.test(f.name));
    if(!source)fail('请先写入对应的 Word 或文本稿，再用 @同稿 文件名 生成 PDF。');
    text=source.text;sameAs=source.name;
  }
  checkFile(name,text);
  const key=name.toLowerCase(),rest=files.filter(f=>f.name!==name);
  if(rest.some(f=>{
    const other=f.name.toLowerCase();
    return other===key||other.startsWith(key+'/')||key.startsWith(other+'/');
  }))fail('文件或目录名称冲突，请调整。');
  if(rest.length>=12||rest.reduce((n,f)=>n+f.text.length,text.length)>110000)fail('交付最多 12 个文件、共 11 万字，请精简。');
  const entry={name,text,sha256:hash(text),...(sameAs?{sameAs}:{})};
  files.splice(0,files.length,...rest,entry);
  return {saved:name,characters:text.length};
}
function validateFiles(files){
  const out=[];
  if(!Array.isArray(files))fail('文件列表无效。');
  for(const f of files){
    if(typeof f?.text!=='string'||hash(f.text)!==f.sha256)fail('文件内容已变化。');
    addFile(out,f.name,f.text);
    if(f.sameAs){if(!office.print(f.name)||typeof f.sameAs!=='string'||!(/\.(?:md|txt|docx)$/i.test(f.sameAs)))fail('打印稿来源无效。');out.at(-1).sameAs=nameOf(f.sameAs);}
    if(out.at(-1)?.sha256!==f.sha256)fail('文件内容已变化。');
  }
  if(files.length!==out.length)fail('文件名重复。');
  return out;
}
function checkFolder(folder){
  const st=fs.lstatSync(folder);
  if(!st.isDirectory()||st.isSymbolicLink())fail('成果目录已变化，请检查目录。');
}
function outputName(job){
  if(!/^team-[0-9a-f]{32}$/.test(job.id))fail('项目编号无效。');
  const prefix=String(job.currentTitle||job.plan.title).replace(/[^a-zA-Z0-9_\-\u3400-\u9fff]/gu,'').slice(0,24)||'作品';
  if(job.copyId&&!/^[a-f0-9]{12}$/.test(job.copyId))fail('成果版本无效。');
  return prefix+'-'+job.id.slice(5,15)+(job.copyId?'-副本-'+job.copyId:'');
}
function folderFor(out,job){
  const dest=path.resolve(out,outputName(job));
  if(path.dirname(dest)!==path.resolve(out))fail('成果路径无效。');
  return dest;
}
function fileInfo(job,f){
  const bytes=office.bytesFor(job,f);
  return {bytes:bytes.length,sha256:hash(bytes)};
}
function inspectExport(out,job){
  const files=validateFiles(job.product.files),folder=folderFor(out,job);
  if(!files.length)fail('没有可交付的文件。');
  const problem=e=>e.code==='ENOENT'?'missing':'unsafe';
  let base,error;
  try{
    checkFolder(out);checkFolder(folder);
    base=fs.realpathSync(folder)+path.sep;
  }catch(e){error=problem(e);}
  function inspect(f){
    if(error)return error;
    try{
      const parts=f.name.split('/');
      const target=path.join(folder,...parts);
      let parent=folder;
      for(const dir of parts.slice(0,-1)){parent=path.join(parent,dir);checkFolder(parent);}
      const stat=fs.lstatSync(target);
      if(!stat.isFile()||stat.isSymbolicLink()||!fs.realpathSync(target).startsWith(base))return 'unsafe';
      const stamp=job.officeFiles?.find(p=>p.name===f.name&&p.source===f.sha256);
      const expected=stamp||(office.native(f.name)?fileInfo(job,f):{bytes:Buffer.byteLength(f.text),sha256:f.sha256});
      const stored=stat.size===expected.bytes?fs.readFileSync(target):null;
      if(!stored||hash(stored)!==expected.sha256){
        if(/\.pptx$/i.test(f.name)&&stat.size<=8*1024*1024&&stat.nlink===1){
          try{require('./powerpoint.cjs').readSlides(stored||fs.readFileSync(target));}
          catch{return 'damaged';}
        }
        return 'changed';
      }
      return 'intact';
    }catch(e){return problem(e);}
  }
  const results=files.map(f=>({name:f.name,status:inspect(f)}));
  return {folder,files:results,ok:results.every(r=>r.status==='intact')};
}
function verifyExport(out,job){
  const result=inspectExport(out,job);
  if(!result.ok)fail('已存在其他内容，未覆盖。');
  return result.folder;
}
function exportProduct(out,job) {
  const files=validateFiles(job.product.files);
  if(!files.length)fail('没有可交付的文件。');
  fs.mkdirSync(out,{recursive:true,mode:0o700});
  checkFolder(out);
  const dest=folderFor(out,job);
  if(fs.existsSync(dest))return verifyExport(out,job);
  const staging=path.join(out,'draft-'+randomUUID());
  fs.mkdirSync(staging,{mode:0o700});
  for(const f of files){
    const target=path.resolve(staging,...f.name.split('/'));
    if(!target.startsWith(path.resolve(staging)+path.sep))fail('文件路径无效。');
    fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
    const bytes=office.bytesFor(job,f);
    fs.writeFileSync(target,bytes,{flag:'wx',flush:true,mode:0o600});
    if(hash(fs.readFileSync(target))!==hash(bytes))fail('文件写入校验未通过。');
  }
  fs.renameSync(staging,dest);
  return verifyExport(out,job);
}
module.exports={nameOf,addFile,checkFile,validateFiles,folderFor,checkFolder,exportProduct,inspectExport,verifyExport};
