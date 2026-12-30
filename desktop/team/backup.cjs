'use strict';
// AgentRelay archives contain this workspace's journal, linked projects and
// verified text files. The Hub token and client authorizations live elsewhere.
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync,backup}=require('node:sqlite');
const {randomUUID,createHash}=require('node:crypto');
const {check,matching,missing,running}=require('./store.cjs');
const {exportProduct,checkFolder}=require('./product.cjs');
const {isDeepStrictEqual:same}=require('node:util');
const {join}=path;
const kind='AgentRelay.workspace',version=1;
const failed='备份不完整或内容已经改变。原工作区未改动，请重新选择完整的备份文件夹。';

function regular(file){
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink())throw Error(failed);
  return st;
}
async function digest(file){
  regular(file);
  const hash=createHash('sha256');
  for await(const part of fs.createReadStream(file))hash.update(part);
  return hash.digest('hex');
}
function open(folder,write=false){
  const file=join(folder,'relay.db');
  regular(file);
  const db=new DatabaseSync(file,{readOnly:!write,timeout:4000,allowExtension:false});
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=4000');
  return db;
}
function describe(db,validate=false){
  const get=sql=>db.prepare(sql).get();
  if(validate){
    if(get('PRAGMA quick_check')?.quick_check!=='ok'||get('PRAGMA foreign_key_check')||
      get("SELECT name FROM sqlite_schema WHERE type IN ('trigger','view') OR sql LIKE 'CREATE VIRTUAL TABLE%'"))throw Error(failed);
    const names=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(x=>x.name));
    for(const name of ['tasks','events','team_tasks','agents','claims','decisions','project_records','relay_workspace'])
      if(!names.has(name))throw Error(failed);
  }
  const workspace=get('SELECT id FROM relay_workspace WHERE singleton=1')?.id;
  if(!/^[a-f0-9-]{36}$/.test(workspace))throw Error(failed);
  const counts={tasks:get('SELECT count(*) n FROM tasks').n,
    events:get('SELECT count(*) n FROM events').n,
    rework:get("SELECT count(*) n FROM events WHERE type='task.rework'").n,
    projects:0,files:0,unlinked:missing(db).length};
  const jobs=[];
  for(const row of db.prepare('SELECT id,record FROM project_records ORDER BY id').iterate()){
    const j=JSON.parse(row.record);
    if(row.id==='preferences'){
      if(j.templates?.length)counts.templates=j.templates.length;
      if(j.digests?.length)counts.digests=j.digests.length;
      continue;
    }
    if(validate&&(j.id!==row.id||!matching(db,check(j))))throw Error(failed);
    if(running(j))throw Error('还有项目正在处理，请先暂停项目再备份。');
    counts.projects++;
    // Don't add zero-valued fields to older manifests. Their counts must
    // continue to match exactly when previewed and restored.
    const extra={drafts:j.stage==='draft'?1:0,archived:j.archived?1:0,
      sources:j.sources?.filter(f=>!f.revoked).length,pins:j.pins?.length};
    for(const [key,n] of Object.entries(extra))if(n)counts[key]=(counts[key]||0)+n;
    if(j.stage==='done'){
      counts.files+=j.product.files.length;
      jobs.push(j);
    }
  }
  return {workspace,counts,jobs};
}
function status(folder){
  const db=open(folder);
  try{return describe(db).counts;}finally{db.close();}
}
function target(parent,prefix){
  parent=path.resolve(parent);
  checkFolder(parent);
  const stamp=new Date().toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','-');
  const name='AgentRelay-'+prefix+'-'+stamp+'-'+randomUUID().slice(0,8);
  const final=join(parent,name),temp=final+'.partial';
  if(path.dirname(final)!==parent||fs.existsSync(final))throw Error('请选择空闲的本机目录。');
  fs.mkdirSync(temp,{mode:0o700});
  return {temp,final};
}
function discard({temp,final}){
  // Only clean the random staging directory created by target() above.
  if(temp===final+'.partial'&&path.isAbsolute(temp)&&path.dirname(temp)===path.dirname(final)&&
    /^AgentRelay-(备份|恢复)-\d{8}-\d{6}-[a-f0-9]{8}\.partial$/.test(path.basename(temp))){
    try{checkFolder(temp);fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}catch{}
  }
}
async function createBackup(source,parent){
  const dest=target(parent,'备份');
  try{
    const file=join(dest.temp,'relay.db');
    const db=open(source);
    try{await backup(db,file);}finally{db.close();}
    const copy=open(dest.temp,true);
    let info;
    try{
      // Make a single, self-contained snapshot even if the live Hub has a WAL.
      copy.exec('PRAGMA journal_mode=DELETE;');
      info=describe(copy,true);
      // Strip historical free pages from the new snapshot. Never vacuum a
      // running workspace or rewrite any pre-existing backup.
      copy.exec('VACUUM');
    }finally{copy.close();}
    const meta={kind,version,workspace:info.workspace,created:new Date().toISOString(),counts:info.counts,sha256:await digest(file)};
    fs.writeFileSync(join(dest.temp,'AgentRelay.json'),JSON.stringify(meta,null,2),{flag:'wx',flush:true,mode:0o600});
    await preview(dest.temp);
    fs.renameSync(dest.temp,dest.final);
    return {dir:dest.final,...meta};
  }catch(e){discard(dest);throw e;}
}
async function preview(folder){
  try{
    checkFolder(folder);
    const manifest=join(folder,'AgentRelay.json'),file=join(folder,'relay.db');
    if(regular(manifest).size>16384 || ['-wal','-shm','-journal'].some(s=>fs.existsSync(file+s)))throw Error();
    const meta=JSON.parse(fs.readFileSync(manifest,'utf8'));
    if(meta.kind!==kind||meta.version!==version||!/^[a-f0-9]{64}$/.test(meta.sha256)||meta.sha256!==await digest(file))throw Error();
    const db=open(folder);
    try{
      const {workspace,counts}=describe(db,true);
      if(workspace!==meta.workspace||!same(meta.counts,counts))throw Error();
      return {workspace,counts,sha256:meta.sha256};
    }finally{db.close();}
  }catch{throw Error(failed);}
}
async function restore(folder,parent,approved){
  const inspect=await preview(folder);
  if(!same(inspect,approved))throw Error(failed);
  const dest=target(parent,'恢复');
  try{
    const file=join(dest.temp,'relay.db');
    fs.copyFileSync(join(folder,'relay.db'),file,fs.constants.COPYFILE_EXCL);
    if(await digest(file)!==approved.sha256)throw Error(failed);
    const db=open(dest.temp,true);
    try{
      const {jobs,counts}=describe(db,true);
      if(!same(counts,approved.counts))throw Error(failed);
      db.exec('UPDATE relay_workspace SET output_local=1 WHERE singleton=1');
      // Never apply a restored job over files in the current user's profile.
      for(const job of jobs)exportProduct(join(dest.temp,'成果'),job);
    }finally{db.close();}
    if(fs.existsSync(join(dest.temp,'token.txt')))throw Error(failed);
    fs.renameSync(dest.temp,dest.final);
    return {dir:dest.final,counts:approved.counts};
  }catch(e){discard(dest);throw e;}
}
function delta(current,next){
  return [['tasks','任务'],['projects','项目'],['rework','退回记录'],['files','已验收文件'],['events','事件'],['unlinked','待找回项目']]
    .concat([['drafts','草稿'],['archived','已归档'],['sources','资料片段'],['pins','置顶约定'],['templates','任务模板'],['digests','历史摘要']].filter(([k])=>current?.[k]||next[k]))
    .map(([k,name])=>{
      const a=current?.[k]||0,b=next[k]||0;
      return name+'　'+(current?a:'—')+' → '+b+(current&&a!==b?'（'+(b>a?'+':'')+(b-a)+'）':'');
    }).join('\n');
}
module.exports={createBackup,preview,restore,status,delta};
