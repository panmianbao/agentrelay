'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs');
const {join}=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {validatePlan}=require('./decisions.cjs');
const {providers,available}=require('./roster.cjs');
const {validateFiles}=require('./product.cjs');
const {affected,currentPlan}=require('./revisions.cjs');
const {identity,participation,shortTitle}=require('./workspace.cjs');
const {groups}=require('./questions.cjs');
const {describe,validateSaved}=require('./materials.cjs');
const {supplementReader}=require('./evidence.cjs');
const {checkFees}=require('./fees.cjs');
const {validateJob}=require('./tuning.cjs');

const projectID=/^team-[a-f0-9]{32}$/;
const running=j=>['planning','working','reviewing','merging','final','exporting'].includes(j.stage);
const now=()=>new Date().toISOString();
const newID=()=>'team-'+randomUUID().replaceAll('-','');
function directory(profile,dir){
  const key=createHash('sha256').update(process.platform==='win32'?dir.toLowerCase():dir).digest('hex');
  return join(profile,'teams',key);
}
function check(j){
  const blank=['draft','cancelled'].includes(j?.stage)&&j?.leader===''&&j.reviewer===''&&j.members?.length===0&&
    !j.plan&&!j.root?.id&&!j.turns?.length&&!j.steps?.length&&!j.sources?.length&&!j.product&&j.root?.owner==='';
  if(j?.version!==1||!projectID.test(j.id)||!Array.isArray(j.members)||
    (!blank&&!j.members.includes(j.leader))||(j.reviewer&&!j.members.includes(j.reviewer))||!j.members.every(x=>Object.hasOwn(providers,x))||
    !Array.isArray(j.steps)||!Array.isArray(j.events)||!Array.isArray(j.replies)||!Array.isArray(j.turns)||
    !j.brief||typeof j.brief!=='string'||j.brief.length>10000)throw Error('storage');
  if(j.substitutions)require('../ui/requests.js').substitutions(j.substitutions);
  if(j.assignment)require('../ui/work-intent.js').validate(j.assignment,j);
  if(j.unsent!==undefined&&(!Array.isArray(j.unsent)||j.unsent.length>150||j.unsent.some(r=>
    typeof r?.question!=='string'||typeof r.value!=='string'||r.value.length>2000)))throw Error('storage');
  validateSaved(j);
  if(j.edition?.terms)require('./carry.cjs').validate(j);
  checkFees(j);
  validateJob(j);
  if(j.limit!==undefined&&(!Number.isInteger(j.limit)||j.limit<1||j.limit>120))throw Error('storage');
  if(!blank&&j.mode==='direct'&&(j.members.length!==1||j.leader!==j.reviewer||j.steps.length))throw Error('storage');
  if(j.plan){
    if(j.mode==='direct'){
      if(!Array.isArray(j.plan.units)||j.plan.units.length||typeof j.plan.title!=='string'||typeof j.plan.goal!=='string')throw Error('storage');
    }else validatePlan(j.plan,available(j));
    if(j.steps.length!==j.plan.units.length)throw Error('storage');
  }
  if(j.questions!==undefined){
    if(!Array.isArray(j.questions)||j.questions.length>150||new Set(j.questions.map(q=>q.id)).size!==j.questions.length||
      j.questions.some(q=>!Number.isInteger(q.slot)||q.slot<0||q.slot>j.steps.length||typeof q.text!=='string'||
        !q.text.trim()||q.text.length>2000||typeof q.id!=='string'||!/^([a-f0-9-]{36}|legacy)$/.test(q.id)))throw Error('storage');
  }
  if(j.currentTitle!==undefined&&(typeof j.currentTitle!=='string'||j.currentTitle.length>256||!j.changes?.length))throw Error('storage');
  if(j.changes!==undefined){
    if(!j.plan||!Array.isArray(j.changes)||j.changes.length>50)throw Error('storage');
    let last=0;
    for(const c of j.changes){
      if(!Number.isSafeInteger(c.id)||c.id<=last||!Number.isInteger(c.slot)||c.slot<0||
          typeof c.author!=='string'||typeof c.text!=='string'||!Array.isArray(c.affects)||
          JSON.stringify(c.affects)!==JSON.stringify(affected(j.plan.units,c.slot)))throw Error('storage');
      last=c.id;
    }
    if((j.revision||0)!==last)throw Error('storage');
  }
  for(const s of [j.root,...j.steps]){
    if(!s||!Number.isInteger(s.generation)||s.generation<0||s.generation>99||
       (s.id&&!/^task-[a-z0-9-]{1,60}$/.test(s.id))||(!blank&&!j.members.includes(s.owner)))throw Error('storage');
  }
  if(j.product)validateFiles(j.product.files);
  require('./office.cjs').validatePrints(j);
  if(j.stage==='done'&&(!j.product?.files?.length||!j.plan||!j.root?.id))throw Error('storage');
  return j;
}
function matching(db,j){
  const link=db.prepare('SELECT t.id,t.created_at,t.status,t.result,m.generation FROM team_tasks m JOIN tasks t ON t.id=m.task_id WHERE m.project_id=? AND m.slot=? AND m.task_id=?');
  for(const [slot,s] of [j.root,...j.steps].entries()){
    if(!s.id){
      if(j.stage==='done')return false;
      continue;
    }
    const row=link.get(j.id,slot,s.id);
    if(!row||row.created_at!==s.created||row.generation!==s.generation)return false;
    if(j.stage==='done'&&(row.status!=='verified'||!row.result||
      JSON.parse(row.result).summary!==(slot?s.output?.summary:j.product?.summary)))return false;
  }
  return true;
}
function plainFile(file){
  const fileStat=fs.lstatSync(file);
  if(!fileStat.isFile()||fileStat.size>32*1024*1024)throw Error('storage');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function candidates(folder){
  if(!fs.existsSync(folder))return [];
  const s=fs.lstatSync(folder);
  if(!s.isDirectory()||s.isSymbolicLink())throw Error('请选择本机项目档案文件夹。');
  return [folder,...fs.readdirSync(folder,{withFileTypes:true})
    .filter(e=>e.isDirectory()&&/^[0-9a-f]{64}$/.test(e.name)).map(e=>join(folder,e.name))];
}
function missing(db){
  return db.prepare("SELECT DISTINCT project_id AS id FROM team_tasks WHERE slot=0 AND project_id NOT IN (SELECT id FROM project_records)").all()
    .map(row=>row.id).filter(id=>projectID.test(id));
}
// Import by project identity AND the task's creation time. Reusing a previous
// folder name must not expose another workspace's projects.
function collect(db,folders){
  const wanted=missing(db),found=new Map();
  for(const folder of folders){
    for(const id of wanted){
      if(found.has(id))continue;
      const file=join(folder,id+'.json');
      if(!fs.existsSync(file))continue;
      try{
        const j=check(plainFile(file));
        if(j.id===id&&j.root.id&&matching(db,j))found.set(id,j);
      }catch{}
    }
  }
  return [...found.values()];
}
function importRecords(db,records){
  const insert=db.prepare('INSERT OR IGNORE INTO project_records(id,revision,record) VALUES (?,1,?)');
  db.exec('BEGIN IMMEDIATE');
  try{
    let count=0;
    for(const j of records){
      if(!j.root.id||!matching(db,check(j)))throw Error('档案与当前任务不匹配，未导入。');
      count+=insert.run(j.id,JSON.stringify(j)).changes;
    }
    db.exec('COMMIT');return count;
  }catch(e){db.exec('ROLLBACK');throw e;}
}

function load(profile,dir){
  const file=join(dir,'relay.db');
  if(!fs.existsSync(file))throw Error('storage');
  const db=new DatabaseSync(file,{timeout:4000});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=4000; PRAGMA secure_delete=ON');
    const identity=db.prepare('SELECT id,output_local FROM relay_workspace WHERE singleton=1').get();
    if(!identity?.id)throw Error('storage');
    const old=directory(profile,dir);
    const rows=db.prepare('SELECT id,revision,record FROM project_records');
    const one=db.prepare('SELECT id,revision,record FROM project_records WHERE id=?');
    const insert=db.prepare('INSERT INTO project_records (id,revision,record) VALUES (?,1,?)');
    const update=db.prepare('UPDATE project_records SET revision=revision+1,record=? WHERE id=? AND revision=?');
    const versions=new Map(), jobs=new Map();
    const write=(id,value)=>{
      const raw=JSON.stringify(value),rev=versions.get(id);
      const result=rev?update.run(raw,id,rev):insert.run(id,raw);
      if(result.changes!==1)throw Error('storage');
      versions.set(id,(rev||0)+1);
    };
    const save=j=>{
      if(!projectID.test(j.id))throw Error('storage');
      write(j.id,j);
    };
    const install=row=>{
      const j=check(JSON.parse(row.record));
      if(j.id!==row.id||!matching(db,j))throw Error('storage');
      // Old versions collapsed several different failures into one banner.
      // Refresh only the display copy without inferring an old stop reason.
      if(j.stage==='failed'&&j.message==='DeepSeek Harness 本轮未完成，请核对登录、网络与 Flash 额度。'&&
        j.turns.some(t=>t.driver==='dsh'&&t.code==='dsh-turn')){
        j.message='上次 Harness 没有交回完整答案。进度已保留，继续时会从未完成的步骤开始，可能再次计费。';
      }
      // A restart never grants permission to issue a fresh model call.
      if(running(j)||j.stage==='queued'){
        j.hold=j.stage==='queued'?'parked':'connection';
        j.message=j.stage==='queued'?'重启后已暂停排队。请确认成员与用量，点击继续才会发送。':'上次运行中断。已保留进度，继续前会先核对已完成的内容。';
        j.stage='paused';
        for(const t of j.turns)if(!t.end){t.end=now();t.state='interrupted';}
      }
      versions.set(row.id,row.revision);
      jobs.set(j.id,j);
    };
    let prefs={},problem='';
    try{
      if(missing(db).length){
        const imports=collect(db,[old,...candidates(join(profile,'teams')).filter(d=>d!==old)]);
        if(imports.length)importRecords(db,imports);
        if(imports.length&&!one.get('preferences')&&fs.existsSync(join(old,'preferences.json'))){
          const {members,models,leader,reviewer}=plainFile(join(old,'preferences.json'));
          write('preferences',{members,models,leader,reviewer});
        }
      }
    }catch{problem='旧档案没有自动导入。请到工作区设置选择「找回旧项目」。';}
    for(const row of rows.all()){
      try{
        if(row.id==='preferences'){
          versions.set(row.id,row.revision);prefs=JSON.parse(row.record)||{};
        }else install(row);
      }catch{problem='有项目记录与当前任务不匹配。原记录仍保留，请核对工作区或从备份恢复。';}
    }
    const unmatched=missing(db).length;
    if(unmatched)problem='有 '+unmatched+' 个项目只有任务记录。请在工作区设置中选择「找回旧项目」，原记录仍保留。';
    const completed=tasks=>{
      for(const t of tasks){
        const id=t.team?.id;
        if(t.team?.slot!==0||t.status!=='verified'||!projectID.test(id)||jobs.get(id)?.stage==='done')continue;
        const row=one.get(id);
        if(!row||row.revision===versions.get(id))continue;
        try{
          const j=JSON.parse(row.record);
          if(j.stage==='done'&&j.root.id===t.id&&j.root.created===t.created_at)install(row);
        }catch{}
      }
    };
    // Fetch only the selected project's revision evidence on demand.
    const changes=db.prepare(`SELECT e.* FROM team_tasks m JOIN events e ON
      (CASE WHEN e.type='memory.added' THEN json_extract(e.payload,'$.task_id')
          WHEN e.type GLOB 'task.*' THEN json_extract(e.payload,'$.id') END)=m.task_id
      WHERE m.project_id=? AND e.type IN ('task.rework','task.verified','task.delivered','memory.added') ORDER BY e.id`);
    const evidence=id=>changes.all(id).map(r=>({...r,payload:JSON.parse(r.payload)}));
    // Match Journal.revision() using the indexed, committed edits. Read
    // synchronously at the point of dispatch, not when a client starts up.
    const newest=db.prepare(`SELECT max(e.id) id FROM team_tasks m JOIN events e
      ON json_extract(e.payload,'$.task_id')=m.task_id WHERE m.project_id=?
      AND e.type='memory.added' AND json_extract(e.payload,'$.kind')='change'`);
    const latestChange=id=>newest.get(id).id??0;
    return {jobs,prefs,save,problem,completed,evidence,latestChange,privacy:require('./privacy.cjs').storage(db,versions,matching),supplements:supplementReader(db),workspace:identity.id,local:!!identity.output_local,
      close(){if(db.isOpen)db.close();},
      find(folder){return collect(db,candidates(folder));},
      recover(records){
        const count=importRecords(db,records);
        for(const j of records)install(one.get(j.id));
        if(!missing(db).length)this.problem='';
        return count;
      },
      preferences(value){
        const next={...value};
        for(const key of ['presets','templates','digests'])if(this.prefs[key]&&!Object.hasOwn(value,key))next[key]=this.prefs[key];
        write('preferences',next);this.prefs=next;
      }};
  }catch(e){db.close();throw e;}
}
function summary(j){
  const plan=currentPlan(j);
  const tools=j.members.map(driver=>{
    const turns=j.turns.filter(t=>t.driver===driver&&(t.sentAt||t.state==='completed'||t.state==='running'));
    return {driver,roles:[...new Set(turns.map(t=>t.role))],models:[...new Set(turns.map(t=>t.model).filter(Boolean))]};
  }).filter(t=>t.roles.length);
  return {...describe(j),availableTerms:require('./carry.cjs').suggestions(j),...identity(j),participation:participation(j),endedFrom:j.endedFrom,id:j.id,planOnly:!!j.planOnly,mode:j.mode||'team',limit:j.limit,feeFen:j.feeFen??null,archived:!!j.archived,brief:j.brief,title:j.currentTitle||plan?.title||shortTitle(j.brief),goal:plan?.goal,stage:j.stage,
    updated:j.updated,created:j.created,queuedAt:j.queuedAt,message:j.message,leader:j.leader,members:j.members,models:j.models,
    harnessModels:[...new Set(j.turns.filter(t=>t.driver==='dsh'&&t.sentAt).map(t=>t.allocation?.model||'unknown'))],
    nextRound:require('./next-round.cjs').nextRound(j),tuning:j.tuning,tuningRevision:j.tuningRevision||0,harnessFen:j.harnessFen??null,
    unsent:j.unsent||[],root:j.root.id,review:j.root.review,passes:j.root.passes,question:j.question,questions:groups(j).map(q=>({...q,...require('./editions.cjs').scope(j,q)})),round:j.root.round,
    changes:j.changes||[],drafts:j.drafts?.length||0,reviewer:j.reviewer||j.leader,tools,
    substitutions:j.substitutions,requirements:j.requirements,criteria:j.criteria,checks:j.checks,saved:j.saved,contentPassed:j.root.phase==='verified',
    canRecheck:!!(j.root.delivery&&j.product&&j.checks?.ok===false&&['failed','paused'].includes(j.stage)&&!j.question&&j.root.id&&(!j.checks.revision||j.checks.revision<require('./acceptance.cjs').CHECK_REVISION)),
    assignment:j.assignment,settingsOnly:!!j.settingsOnly,ignoredFiles:j.ignoredFiles,canCorrect:!!(j.product&&j.checks&&!j.checks.ok&&['failed','paused'].includes(j.stage)&&!j.question&&require('../ui/requests.js').correctionAllowed(j.changes)),
    feeConflict:require('./fees.cjs').feeConflict(j),duplicateRows:j.duplicateRows,limits:require('./money-rules.cjs').overview(j),
    audit:j.audit?.mode==='parts'?{total:j.audit.count,done:j.audit.done.map(({name,start,end,report})=>({name,start,end,report})),
      cross:j.audit.cross,canShorten:j.root.phase==='reviewing'&&!j.question}:undefined,
    steps:j.steps.map((s,i)=>{
      const u=plan.units[i];
      return {title:u.title,why:s.change||u.why,owner:s.owner,acceptance:u.acceptance,needs:u.needs,
        id:s.id,previous:s.previous,phase:s.phase,round:s.round,review:s.review,progress:s.progress,passes:s.passes};
    }),timeline:j.events.slice(-60),recent:j.turns.slice(-60),
    result:j.stage==='done'?{summary:j.product.summary,document:j.product.document,
      verification:j.product.verification,files:j.product.files.map(f=>f.name)}:undefined};
}
module.exports={check,matching,missing,directory,load,summary,now,newID,running};
