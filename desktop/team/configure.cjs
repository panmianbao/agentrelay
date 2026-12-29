'use strict';
const {join}=require('node:path');
const {runCodex}=require('../dispatch/codex.cjs');
const {freeModels}=require('../dispatch/opencode.cjs');
const {models,localEfforts}=require('./local.cjs');
const {forProject,presets,editPreset,drivers,efforts,flash,pro,selected}=require('./tuning.cjs');
const {running,now}=require('./store.cjs');
const {usage}=require('./usage.cjs');
const {isDeepStrictEqual}=require('node:util');

const operations=['tune','presets','savePreset','deletePreset','modelOptions'];
const local=id=>id==='ollama'||id==='lmstudio';
const native=(p,id)=>p.channels?.get?.(id)?.mode!=='chat';
async function options(team,fields){
  const id=fields.driver,p=team.pickup;
  if(!drivers.includes(id))throw Error('请选择要设置的工具。');
  const signal=AbortSignal.timeout(13500);
  if(id==='codex'){
    const items=await runCodex({folder:join(team.profile,'isolated'),signal,catalogOnly:true}).catch(()=>[]);
    return {items,note:items.length?'登录账号提供的模型。输出长度为建议值。':'未能读取 Codex 模型。请检查登录后刷新，或保留自动。'};
  }
  if(id==='dsh'&&native(p,id)){
    return {items:[{id:flash,name:'DeepSeek Flash',default:true,efforts:efforts.dsh},
      {id:pro,name:'DeepSeek V4 Pro',efforts:efforts.dsh}],
      note:'自动使用 Flash。Pro 费用较高，只有手动选中后才使用。实际可用性取决于登录账号。'};
  }
  if(id==='opencode'){
    const items=await freeModels(p.home).catch(()=>[]);
    return {items,note:items.length?'仅列出支持工具调用的免费模型，发送前会复核价格。':
      '未取得免费模型清单。请重启并连接 OpenCode 后刷新。自动沿用指定免费模型。'};
  }
  if(local(id)){
    const names=await models(id);
    const active=names.includes(fields.model)?fields.model:names[0];
    const values=active?await localEfforts(id,active,signal).catch(()=>[]):[];
    return {items:names.map(name=>({id:name,name,default:name===active,efforts:active===name?values:[]})),
      note:names.length?'仅列出已检测到的本机模型。思考选项以该模型报告的能力为准。':'未检测到本地模型。请启动模型服务后刷新。'};
  }
  return {items:[],advice:true,note:'模型由当前应用或接班聊天决定。思考和输出设置会写成工作建议，客户端可能自行调整。'};
}
function needsLocal(job,driver,catalog,role){
  const choice=selected(job,driver,role).model||job.models?.[driver];
  return catalog.some(c=>c.id===driver&&c.ready&&(!c.local||c.models.includes(choice)));
}
async function configure(team,ctx,job,action,fields){
  if(action==='presets')return {presets:presets(ctx.prefs)};
  if(action==='savePreset'||action==='deletePreset')return editPreset(ctx,action,fields);
  if(action==='modelOptions'){
    const result=await options(team,fields);
    if(team.ctx!==ctx)throw Error('工作区已切换，请重新打开设置。');
    return result;
  }
  if(team.starting||team.restarting||team.saving||!job||job.root.phase==='verified'||
    !['paused','waiting','failed','queued','planning','working','reviewing','merging','final'].includes(job.stage))
    throw Error('当前项目已经结束或正在切换状态，无法修改。');
  if(!['next','restart'].includes(fields.apply)||fields.revision!==(job.tuningRevision||0)||!Object.hasOwn(fields,'tuning'))
    throw Error('AI 设置已变化，请重新打开后再修改。');
  const tuning=forProject(fields.tuning,job.members);
  if(Object.keys(fields.tuning.tools||{}).some(d=>!job.members.includes(d)))throw Error('只能设置已选择的工具。');
  const restart=fields.apply==='restart',run=team.active;
  if(restart){
    const current=job.turns.filter(t=>!t.end).map(t=>[t.driver,t.role,t.slot,t.at]);
    if(!running(job)||job!==run?.job||!current.length||!isDeepStrictEqual(current,fields.turns))
      throw Error('原来的轮次已经结束或并行工作有变化。请重新打开设置，避免中断其他工作。');
    const {left}=usage(job);
    if(left!==null&&left<current.length)
      throw Error('剩余轮数不足以重做，已保持当前工作。若仍要重做，请先暂停、调整轮数上限，再修改设置并继续。');
  }
  const changed=!isDeepStrictEqual(job.tuning||forProject({},job.members),tuning);
  if(!changed&&!restart)return {id:job.id,changed:false};
  const consent=require('./pro-consent.cjs');
  consent.authorize(job,fields.confirmPro===true,{reset:true,tuning});
  job.tuning=tuning;
  job.tuningRevision=(job.tuningRevision||0)+1;
  const active=job.turns.filter(t=>!t.end);
  const message=restart?'按你的要求停止本轮并以新设置继续。':active.length?
    '已更新 AI 设置。已启动的 '+active.length+' 轮保持不变，新请求使用本次设置。':'已更新 AI 设置，下次请求生效。';
  job.events.push({ts:now(),slot:0,text:message});
  team.save(ctx,job);
  if(!restart)return {id:job.id,changed,revision:job.tuningRevision};
  // A stale dialog may never interrupt a different turn. Abort all in-flight
  // members of this batch, wait for their cleanup, then use the normal resume
  // path. The journal decides what still needs work. No new channel grants.
  team.restarting=run;
  try{
    team.pause(run,'已停止当前轮。未完成的工作可以按新设置继续，已发出的请求可能计费。');
    await run.promise;
    if(ctx!==team.ctx||ctx.broken||job.stage!=='paused'||ctx.jobs.get(job.id)!==job)
      throw Error('已停止原来的处理，请核对工作区和项目状态后再继续。');
    return await team.act('resume',{id:job.id},run);
  }finally{
    team.restarting=false;
    team.line.kick();
  }
}
module.exports={operations,configure,needsLocal};
