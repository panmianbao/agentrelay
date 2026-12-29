'use strict';
const {newID,now}=require('./store.cjs');
const {contract}=require('./acceptance.cjs');
const {usage}=require('./usage.cjs');

function limitFor(n){
  if(!Number.isInteger(n)||n<1||n>120)throw Error('项目轮数上限应为 1 到 120 的整数。');
  return n;
}
function prepareProject(ctx,fields,options){
  const mode=fields.mode??'team';
  if(!['team','direct'].includes(mode))throw Error('请选择直接做或多人协作。');
  if(mode==='direct'&&options.members.length&&(options.members.length!==1||options.leader!==options.reviewer))
    throw Error('直接做只使用一位 AI。如需其他成员或复核，请选择多人协作。');
  if(mode==='team'&&fields.strictTeam===true&&options.members.length<2)
    throw Error('需要所选工具都参与时，请至少选择两款工具。');
  const limit=limitFor(fields.limit??(mode==='direct'?1:40));
  if(typeof fields.brief!=='string'||!fields.brief.trim()||fields.brief.length>10000||fields.brief.includes('\0'))
    throw Error('请用 1 到 10000 个字描述想要的成果。');
  const draft=fields.draftId&&ctx.jobs.get(fields.draftId);
  if(fields.draftId&&draft?.stage!=='draft')throw Error('草稿已经提交或变化，请刷新后再试。');
  const requirements=Object.fromEntries(['names','columns','numbers'].map(k=>[k,fields.requirements?.[k]??'']));
  const brief=fields.brief.trim();
  const criteria=contract({brief,requirements});
  const job={version:1,strictTeam:mode==='team'&&fields.strictTeam===true,id:draft?.id||newID(),mode,limit,brief,criteria,requirements,...options,
    created:draft?.created||now(),stage:'planning',steps:[],events:[],turns:[],replies:[],
    root:{generation:0,owner:options.leader,round:0,passes:0}};
  ctx.materials.choose(ctx,fields,job);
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
      if(t.active||t.saving||t.starting||!this.waiting.size)return;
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
          j.stage='paused';j.message='排队时的连接已变化。请确认原工具和用量，重新连接后继续。';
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
      if(!['done','cancelled'].includes(j.stage)||typeof fields.value!=='boolean')throw Error('请在完成或取消项目后再归档。');
      j.archived=fields.value;
    }else if(action==='cancel'){
      if(!['draft','queued'].includes(j.stage))throw Error('项目已开始，请使用暂停。');
      this.waiting.delete(j.id);
      j.stage='cancelled';j.message='已取消，未发送需求。';
    }else if(action==='setLimit'){
      if(!['waiting','failed','paused','queued'].includes(j.stage))throw Error('请先暂停再修改轮数。');
      const n=limitFor(fields.limit);
      if(n<usage(j).used)throw Error('上限不能少于已使用的轮数。');
      j.limit=n;
      j.message='当前项目上限为 '+n+' 轮。工具本身的剩余额度不变。';
    }else throw Error('未知项目操作。');
    this.team.save(ctx,j);
    return {id:j.id};
  }
}
module.exports={Line,prepareProject};
