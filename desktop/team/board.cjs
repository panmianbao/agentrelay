'use strict';
// Overview rows keep long documents, task histories and file receipts out of
// renderer memory until a project is actually opened.
const {identity,shortTitle}=require('./workspace.cjs');
function overview(j){
  const roles=[...new Set(j.turns.filter(t=>t.sentAt||t.state==='completed'||t.state==='running').map(t=>t.driver))];
  return {...identity(j),compact:true,id:j.id,archived:!!j.archived,mode:j.mode||'team',leader:j.leader,stage:j.stage,
    created:j.created,queuedAt:j.queuedAt,updated:j.updated,title:j.currentTitle||j.plan?.title||shortTitle(j.brief),message:j.message?.slice(0,180),
    question:j.question?{text:'等待补充'}:undefined,steps:j.steps.map(s=>({phase:s.phase})),
    tools:roles.map(driver=>({driver})),result:j.stage==='done'?{summary:j.product.summary.slice(0,160)}:undefined};
}
class WorkFeed{
  constructor(hub,pickup,team){
    Object.assign(this,{hub,pickup,team});
    this.version=0;this.purgedAt=0;
    team.on('purged',()=>{this.purgedAt=++this.version;});
    this.tick=()=>this.version++;
    team.on('changed',this.tick);pickup.on('changed',this.tick);
    hub.on('status',this.tick);
  }
  async read({key,after,full,project='',stamp}={}){
    const serial=this.hub.serial;
    const version=this.version;
    if(this.purgedAt&&(stamp==null||stamp<this.purgedAt)){key='';after=0;}
    const data=await this.hub.feed({key,after,full:full===true});
    if(serial!==this.hub.serial)throw Error('工作区已切换。');
    if(!data.legacy&&data.unchanged&&stamp===version)return {unchanged:true};
    const delta=data.unchanged?{cursor:data.cursor,key:data.key,events:[],tasks:[],teamVersion:2}:data;
    const board=await this.pickup.decorate(delta);
    if(serial!==this.hub.serial)throw Error('工作区已切换。');
    const patch={...board,stamp:version};
    if(stamp!==version||data.reset||data.tasks?.some(t=>t.team)){
      // A status update may have no corresponding Hub event (e.g. pending
      // model call, local file check, queue or cancelled pickup).
      patch.team=this.team.decorate(board,{project,overview}).team;
      patch.handoffs=[...(this.pickup.context?.jobs.values()||[])].filter(j=>j.state!=='closed').map(j=>{
        const {id,to,from,created}=j;
        return {id,to,from,created,pickup:this.pickup.describe(j)};
      });
    }
    return patch;
  }
}
module.exports={WorkFeed,overview};
