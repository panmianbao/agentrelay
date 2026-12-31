'use strict';
const {newID,now}=require('./store.cjs');
const {contract}=require('./acceptance.cjs');
const {usage}=require('./usage.cjs');
const {cap,editFee}=require('./fees.cjs');
const {forProject}=require('./tuning.cjs');

function limitFor(n){
  if(!Number.isInteger(n)||n<1||n>120)throw Error('项目轮数上限应为 1 到 120 的整数。');
  return n;
}
function prepareProject(ctx,fields,options,draftOnly=false){
  const mode=fields.mode??'team';
  if(!['team','direct'].includes(mode))throw Error('请选择直接做或多人协作。');
  if(mode==='direct'&&options.members.length&&(options.members.length!==1||options.leader!==options.reviewer))
    throw Error('直接做只使用一位 AI。如需其他成员或复核，请选择多人协作。');
  if(mode==='team'&&fields.strictTeam===true&&options.members.length<2)
    throw Error('需要所选工具都参与时，请至少选择两款工具。');
  const limit=limitFor(fields.limit??(mode==='direct'?1:40));
  const planOnly=mode==='team'&&!draftOnly&&fields.planOnly===true;
  const settingsOnly=draftOnly&&fields.settingsOnly===true&&typeof fields.brief==='string'&&!fields.brief.trim();
  if(typeof fields.brief!=='string'||!fields.brief.trim()&&!settingsOnly||fields.brief.length>10000||fields.brief.includes('\0'))
    throw Error('请用 1 到 10000 个字描述想要的成果。');
  const draft=fields.draftId&&ctx.jobs.get(fields.draftId);
  if(fields.draftId&&draft?.stage!=='draft')throw Error('草稿已经提交或变化，请刷新后再试。');
  const feeFen=cap(Object.hasOwn(fields,'feeFen')?fields.feeFen:draft?.feeFen??null);
  const harnessFen=cap(Object.hasOwn(fields,'harnessFen')?fields.harnessFen:draft?.harnessFen??null);
  const tuning=forProject(Object.hasOwn(fields,'tuning')?fields.tuning:draft?.tuning,options.members);
  const requirements=Object.fromEntries(['names','columns','numbers'].map(k=>[k,fields.requirements?.[k]??'']));
  Object.assign(requirements,require('./file-rules.cjs').fields(fields.requirements));
  const brief=settingsOnly?'待填写需求':fields.brief.trim();
  const job={version:1,planOnly,strictTeam:mode==='team'&&fields.strictTeam===true,id:draft?.id||newID(),mode,limit,brief,...(settingsOnly?{settingsOnly:true}:{}),requirements,...options,feeFen,
    created:draft?.created||now(),stage:'planning',steps:[],events:[],turns:[],replies:[],tuning,harnessFen,tuningRevision:0,
    root:{generation:0,owner:options.leader,round:0,passes:0}};
  if(fields.substitutions?.length)job.substitutions=require('../ui/requests.js').substitutions(fields.substitutions).map(r=>r.key);
  if(fields.assignment)job.assignment=require('../ui/work-intent.js').validate(fields.assignment,job);
  ctx.materials.choose(ctx,fields,job);
  require('./editions.cjs').applyEdition(ctx,fields,job,draft,draftOnly);
  if(fields.ignoredFiles?.length){
    const {adjusted,inferred}=require('../ui/requests.js');
    adjusted({names:[],types:[]},fields.ignoredFiles);
    const permitted=inferred(require('./carry.cjs').request(job),requirements.names,job.sources.map(f=>f.name)).map(x=>x.key);
    if(fields.ignoredFiles.some(x=>!permitted.includes(x)))throw Error('待交付文件已经变化，请重新确认。');
    job.ignoredFiles=[...fields.ignoredFiles];
  }
  job.criteria=contract(job,{allowUnsupported:draftOnly});
  const overlap=require('../ui/requests.js').overlaps(job.sources);
  if(overlap.length&&!draftOnly){
    if(!['once','keep'].includes(fields.duplicateRows))throw Error(overlap[0].caption+'。请选择只发一次、保留重复或修改范围。');
    job.duplicateRows=fields.duplicateRows;
  }
  require('./rounds.cjs').apply(job,{draft:draftOnly});
  // Plan, two independent units with a review each, merge and final review.
  if(mode==='team'&&!draftOnly&&job.limit<7&&!planOnly)
    throw Error('完整协作至少需要 7 轮。请提高上限、改为直接做，或明确选择只做计划。');
  const conflict=require('./fees.cjs').feeConflict(job);
  if(conflict&&!draftOnly)throw Error(conflict.message);
  if(!draftOnly){
    require('./money-rules.cjs').verifyLimits(job,{preflight:true});
    const q=require('../ui/preflight.js').inspect(require('./carry.cjs').request(job),job.criteria,job.ignoredFiles).questions;
    if(q.some(x=>x.required))throw Error('你要求先确认人数。请在需求里补充总人数，例如“全队 4 人”。本次尚未发送。');
    if(q.length)throw Error('请先补充'+q.map(x=>x.label).join('、')+'，或明确写“只做估算”。本次尚未发送。');
  }
  return job;
}

// Only entries approved in this open workspace may start on their own.
// Persist the project, never a provider stamp, access token or a wake-up flag.
class Line {
  constructor(team){this.team=team;this.waiting=new Map();}
  add(ctx,j,stamps){
    j.stage='queued';j.queuedAt=now();j.message='已排队，轮到时将按当前授权开始。';
    this.waiting.set(j.id,{ctx,j,stamps});
    this.team.save(ctx,j);
    this.kick();
  }
  kick(){
    if(this.soon||!this.waiting.size)return;
    this.soon=setImmediate(()=>{
      this.soon=null;
      const t=this.team;
      if(t.active||t.saving||t.starting||t.restarting||!this.waiting.size)return;
      const {ctx,j,stamps}=this.waiting.values().next().value;
      this.waiting.delete(j.id);
      if(ctx!==t.ctx||ctx.broken||j.stage!=='queued')return this.kick();
      try{
        t.pickup.channels?.reserveProject(j.id,stamps);
        j.stage='planning';j.message='已轮到这个项目。';
        t.save(ctx,j);
        t.begin(ctx,j,stamps,true);
      }catch{
        t.pickup.channels?.finish(j.id);
        if(ctx===t.ctx&&!ctx.broken){
          j.stage='paused';j.hold='connection';j.message='排队时的连接已变化。请确认原工具和用量，重新连接后继续。';
          try{t.save(ctx,j);}catch{}
        }
        this.kick();
      }
    });
  }
  clear(){clearImmediate(this.soon);this.soon=null;this.waiting.clear();}
  edit(ctx,j,action,fields){
    if(!j)throw Error('请刷新项目列表。');
    if(action==='archive'){
      if(!['done','cancelled','ended'].includes(j.stage)||typeof fields.value!=='boolean')throw Error('请在完成、结束或取消项目后再归档。');
      j.archived=fields.value;
    }else if(action==='cancel'){
      if(!['draft','queued'].includes(j.stage))throw Error('项目已开始，请使用暂停。');
      this.waiting.delete(j.id);
      j.stage='cancelled';j.message='已取消，未发送需求。需求与资料仍保留在本机，可单独清除。';
    }else if(action==='setLimit'){
      if(!['waiting','failed','paused','queued'].includes(j.stage)||this.team.active?.job===j)throw Error('请先暂停再修改项目上限。');
      const n=limitFor(fields.limit);
      if(j.stage==='queued'&&j.mode==='team'&&!j.planOnly&&n<7)throw Error('完整协作至少需要 7 轮，排队中的项目不会自动改成只做计划。');
      if(n<usage(j).used)throw Error('上限不能少于已使用的轮数。');
      const feeFen=editFee(j,Object.hasOwn(fields,'feeFen')?fields.feeFen:j.feeFen??null);
      const harnessFen=editFee(j,Object.hasOwn(fields,'harnessFen')?fields.harnessFen:j.harnessFen??null);
      const changed=feeFen!==(j.feeFen??null)||harnessFen!==(j.harnessFen??null);
      const next={...j,feeFen,harnessFen,limit:n};
      const uncapped=require('../ui/model-scope.js').uncapped(next);
      if(j.stage==='queued'&&uncapped.length&&(changed||n>j.limit))
        throw Error('排队时不能扩大未设金额上限的授权。请保留金额上限，或先暂停项目再确认。');
      if(changed)require('./pro-consent.cjs').revoke(j);
      if(n!==j.limit)require('./rounds.cjs').reviewed(j);
      j.limit=n;j.feeFen=feeFen;j.harnessFen=harnessFen;
      const message='当前项目上限为 '+n+' 轮，'+(feeFen===null?'未设总金额上限':'AI 费用最多 '+(feeFen/100).toFixed(2)+' 元')+
        (harnessFen===null?'':'，其中 Harness 最多 '+(harnessFen/100).toFixed(2)+' 元')+'。工具本身的剩余额度不变。';
      if(changed)j.events.push({ts:now(),slot:0,text:message});
      if(!j.question)j.message=message;
    }else throw Error('未知项目操作。');
    this.team.save(ctx,j);
    return {id:j.id};
  }
}
module.exports={Line,prepareProject};
