'use strict';
const {groups}=require('./questions.cjs');
const {randomUUID}=require('node:crypto');
function active(team,pickup){
  return !!(team?.active||team?.starting||team?.saving||team?.restarting||team?.line.waiting.size||
    pickup?.active.size||[...(pickup?.context?.jobs.values()||[])].some(j=>j.state==='queued'));
}
// No credentials, modal fields, search text, raw file contents, or renderer
// state are persisted. Only a normal project draft and unanswered text.
async function persist(team,patch){
  const ctx=team.require();
  const changes=new Map();
  for(const row of patch.replies||[]){
    const {id,question,value}=row,j=ctx.jobs.get(id);
    if(typeof value!=='string'||value.length>2000||value.includes('\0'))throw Error('请检查尚未发送的回答。');
    if(!j||!groups(j).some(q=>q.id===question)||!['waiting','paused','failed','ended'].includes(j.stage)){
      if(value.trim())throw Error('问题已变化。请先保留回答，再退出。');
      continue;
    }
    const update=changes.get(j)||new Map((j.unsent||[]).map(r=>[r.question,r.value]));
    if(value.trim())update.set(question,value);else update.delete(question);
    changes.set(j,update);
  }
  if(patch.draft)await team.act('draft',patch.draft);
  if(team.require()!==ctx)throw Error('工作区已切换，请核对草稿。');
  for(const [j,rows] of changes){
    j.unsent=Array.from(rows,([question,value])=>({question,value}));
    team.save(ctx,j);
  }
}
function choices(dirty,working,canHide){
  if(!dirty&&!working)return;
  const labels=canHide?['收至托盘']:[],actions=canHide?['tray']:[];
  labels.push(dirty?'存草稿后退出':'暂停并退出','返回');actions.push('exit','cancel');
  const detail=[
    dirty?'未保存的需求、交付要求、费用与分工设置或待发回答会存为本机草稿，下次从「我的项目」继续。':'',
    working?(canHide?'收至托盘可继续工作。':'')+'退出会中断当前请求并停止排队，已产生的费用不会退回。':'',
    canHide?'收至托盘后，草稿只保留到本次应用退出。':''
  ].filter(Boolean).join('\n');
  return {actions,options:{type:'question',message:working?'还有工作在进行':'有内容尚未保存',detail,buttons:labels,
    defaultId:canHide?0:labels.length-1,cancelId:labels.length-1,noLink:true,title:'AgentRelay'}};
}
// The renderer may supply draft data only in response to the current user's
// close gesture. Only the main process can decide to close the application.
class Departure{
  constructor(api){this.api=api;}
  async request(){
    if(this.pending)return;
    const api=this.api;
    const parked=api.parked();
    const token=randomUUID();
    this.pending=token;
    if(parked)return this.answer(token,api.parkedData());
    this.timer=setTimeout(()=>{if(this.pending===token)this.pending=null;},5000);
    this.timer.unref?.();
    api.ask(token);
  }
  async answer(token,snapshot){
    if(!token||token!==this.pending)return;
    clearTimeout(this.timer);
    this.pending=Symbol();
    const api=this.api;
    try{
      if(snapshot?.blocked||api.locked())return await api.warn('请先处理当前窗口的编辑或等待保存结束，再退出。');
      const ctx=api.context();
      const patch=snapshot?.patch||{};
      const working=api.active();
      const dialog=choices(!!(patch.error||patch.draft||patch.replies?.length),working,api.canHide());
      if(dialog){
        const which=dialog.actions[await api.choose(dialog.options)];
        if(which==='tray'){if(!api.parked())api.park(snapshot);return;}
        if(which!=='exit')return;
        if(ctx!==api.context()||api.locked()||(!working&&api.active()))return await api.warn('工作区或项目已变化。请重新确认退出。');
        if(patch.error)return await api.warn(patch.error);
        if(patch.draft||patch.replies?.length)await api.persist(patch);
      }
      api.exit();
    }catch{
      await api.warn('还未退出。暂时无法保存，请先检查连接、资料和接收人，或选择收至托盘。');
    }finally{this.pending=null;}
  }
}
module.exports={active,persist,choices,Departure};
