'use strict';
const fs=require('node:fs');
const {join}=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {validatePlan}=require('./decisions.cjs');
const {providers,available}=require('./roster.cjs');
const {validateFiles}=require('./product.cjs');

const projectID=/^team-[a-f0-9]{32}$/;
const running=j=>['planning','working','reviewing','merging','final','exporting'].includes(j.stage);
const now=()=>new Date().toISOString();
const newID=()=>'team-'+randomUUID().replaceAll('-','');
function atomic(file,value){
  const temp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(temp,file);
}
function directory(profile,dir){
  const key=createHash('sha256').update(process.platform==='win32'?dir.toLowerCase():dir).digest('hex');
  return join(profile,'teams',key);
}
function check(j){
  if(j?.version!==1||!projectID.test(j.id)||!Array.isArray(j.members)||
    !j.members.includes(j.leader)||(j.reviewer&&!j.members.includes(j.reviewer))||!j.members.every(x=>Object.hasOwn(providers,x))||
    !Array.isArray(j.steps)||!Array.isArray(j.events)||!Array.isArray(j.replies)||!Array.isArray(j.turns)||
    !j.brief||typeof j.brief!=='string'||j.brief.length>10000)throw Error('storage');
  if(j.plan){
    validatePlan(j.plan,available(j));
    if(j.steps.length!==j.plan.units.length)throw Error('storage');
  }
  for(const s of [j.root,...j.steps]){
    if(!s||!Number.isInteger(s.generation)||s.generation<0||s.generation>99||
       (s.id&&!/^task-[a-z0-9-]{1,60}$/.test(s.id))||!j.members.includes(s.owner))throw Error('storage');
  }
  if(j.product)validateFiles(j.product.files);
  return j;
}
function load(profile,dir){
  const folder=directory(profile,dir);
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const jobs=new Map(),prefFile=join(folder,'preferences.json');
  const save=j=>{
    if(!projectID.test(j.id))throw Error('storage');
    atomic(join(folder,j.id+'.json'),j);
  };
  let prefs={},problem='';
  if(fs.existsSync(prefFile)){
    try{prefs=JSON.parse(fs.readFileSync(prefFile,'utf8'))||{};}catch{problem='上次的成员设置未能读取，请重新选择。';}
  }
  for(const name of fs.readdirSync(folder)){
    if(!name.endsWith('.json')||!projectID.test(name.slice(0,-5)))continue;
    try{
      const j=check(JSON.parse(fs.readFileSync(join(folder,name),'utf8')));
      if(j.id+'.json'!==name)throw Error();
      // After a power cut, never replay an external request by inference.
      if(running(j)){
        j.stage='paused';j.message='上次运行中断。已保留进度，继续前会先核对已完成的内容。';
        for(const t of j.turns)if(!t.end){t.end=now();t.state='interrupted';}
        save(j);
      }
      jobs.set(j.id,j);
    }catch{problem='有项目记录无法读取。原文件仍保留，请检查本机存储。';}
  }
  // A second local client can finish a project while this window is parked.
  // Only show a matching completed archive. Never resume a call from the Hub.
  const completed=tasks=>{
    for(const t of tasks){
      const id=t.team?.id;
      if(t.team?.slot!==0||t.status!=='verified'||!projectID.test(id)||jobs.has(id))continue;
      const file=join(folder,id+'.json');
      if(!fs.existsSync(file))continue;
      try{
        const j=check(JSON.parse(fs.readFileSync(file,'utf8')));
        if(j.id===id&&j.stage==='done'&&j.root.id===t.id&&j.root.created===t.created_at&&j.product&&
          j.steps.every(s=>tasks.some(a=>a.id===s.id&&a.created_at===s.created&&a.team?.id===id&&a.status==='verified')))
          jobs.set(id,j);
      }catch{ /* Ignore an incomplete write and try the next snapshot. */ }
    }
  };
  return {jobs,prefs,save,problem,completed,preferences(value){atomic(prefFile,value);this.prefs=value;}};
}
function summary(j){
  return {id:j.id,brief:j.brief,title:j.plan?.title||j.brief.slice(0,56),goal:j.plan?.goal,stage:j.stage,
    updated:j.updated,created:j.created,message:j.message,leader:j.leader,members:j.members,models:j.models,
    root:j.root.id,review:j.root.review,passes:j.root.passes,question:j.question,round:j.root.round,
    changes:j.changes||[],drafts:j.drafts?.length||0,reviewer:j.reviewer||j.leader,
    requirements:j.requirements,criteria:j.criteria,checks:j.checks,saved:j.saved,contentPassed:j.root.phase==='verified',
    audit:j.audit?.mode==='parts'?{total:j.audit.count,done:j.audit.done.map(({name,start,end,report})=>({name,start,end,report})),
      cross:j.audit.cross,canShorten:j.root.phase==='reviewing'&&!j.question}:undefined,
    steps:j.steps.map((s,i)=>{
      const u=j.plan.units[i];
      return {title:u.title,why:s.change||u.why,owner:s.owner,acceptance:u.acceptance,needs:u.needs,
        id:s.id,phase:s.phase,round:s.round,review:s.review,progress:s.progress,passes:s.passes};
    }),timeline:j.events.slice(-60),recent:j.turns.slice(-60),
    result:j.stage==='done'?{summary:j.product.summary,document:j.product.document,
      verification:j.product.verification,files:j.product.files.map(f=>f.name)}:undefined};
}
module.exports={directory,load,summary,now,newID,running};
