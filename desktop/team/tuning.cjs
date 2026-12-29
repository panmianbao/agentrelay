'use strict';
// Only desktop IPC can edit these rules. Provider credentials, membership,
// account consent and monetary limits are never part of saved presets.
const {randomUUID}=require('node:crypto');
const drivers=['codex','opencode','dsh','qwenwork','ollama','lmstudio'];
const stages=['all','plan','worker','review','merge','final','direct'];
const codexEfforts=['none','minimal','low','medium','high','xhigh','max'];
const efforts={
  codex:codexEfforts,dsh:['off','low','high','max'],
  opencode:['none','minimal','low','medium','high','xhigh','max'],
  qwenwork:['low','medium','high'],ollama:['off','on','low','medium','high'],lmstudio:['low','medium','high']
};
const flash='deepseek-flash',pro='deepseek-v4-pro';
const free='deepseek-v4.1-flash-free';
const modelID=(id,m)=>typeof m==='string'&&m.length<=180&&(
  id==='dsh'?[flash,pro].includes(m):
  id==='codex'?/^[a-zA-Z0-9][\w.-]{0,99}$/.test(m):
  id==='opencode'?/^[a-z0-9][\w.-]{0,96}-free$/.test(m):
  ['ollama','lmstudio'].includes(id)&&/^[\p{L}\p{N}_.:/@+-]+$/u.test(m)&&!/(?:^|[:-])cloud(?:$|[-:])|embed|whisper/i.test(m));
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&[null,Object.prototype].includes(Object.getPrototypeOf(o));
function record(value,allowed){
  if(!object(value)||Object.keys(value).some(k=>!allowed.includes(k)))throw Error('AI 设置格式有误，请重新选择。');
  return Object.entries(value);
}
const validTokens=(id,n)=>Number.isSafeInteger(n)&&n>=512&&n<=(id==='ollama'?8192:32768);
function normalize(raw={}){
  record(raw,['preference','tools']);
  const preference=raw.preference===undefined?'auto':raw.preference;
  if(!['auto','economy','quality'].includes(preference))throw Error('请选择有效的工作偏好。');
  const tools={};
  for(const [driver,rules] of record(raw.tools===undefined?{}:raw.tools,drivers)){
    const group={};
    for(const [stage,params] of record(rules,stages)){
      const item={};
      for(const [key,v] of record(params,['model','effort','maxTokens'])){
        const auto=key==='maxTokens'?v===0:v==='auto';
        if(auto&&stage==='all')continue;
        if(!auto){
          if(key==='model'&&!modelID(driver,v))throw Error('所选模型不属于这款工具，请重新选择。');
          if(key==='effort'&&!efforts[driver].includes(v))throw Error('这款工具不支持所选的思考强度。');
          if(key==='maxTokens'&&!validTokens(driver,v))throw Error('输出上限应为 512 到 '+(driver==='ollama'?8192:32768)+' 的整数。');
        }
        item[key]=v;
      }
      if(Object.keys(item).length)group[stage]=item;
    }
    if(Object.keys(group).length)tools[driver]=group;
  }
  return {preference,tools};
}
function forProject(input,members){
  const prefs=normalize(input);
  for(const id in prefs.tools)if(!members.includes(id))delete prefs.tools[id];
  return prefs;
}
function selected(job,driver,role){
  const stage=job?.mode==='direct'&&role==='merge'?'direct':role;
  const prefs=job?.tuning;
  const rules=prefs?.tools?.[driver];
  const merged={...rules?.all,...rules?.[stage]};
  return {stage,source:rules?.[stage]?'stage':rules?.all?'all':'auto',preference:prefs?.preference||'auto',
    model:merged.model==='auto'?undefined:merged.model,effort:merged.effort==='auto'?undefined:merged.effort,
    maxTokens:merged.maxTokens||undefined};
}
function includesPro(prefs){
  return Object.values(prefs?.tools?.dsh||{}).some(v=>v.model===pro);
}
function pause(message){
  return Object.assign(Error('model-choice'),{pause:message});
}
function validateJob(job){
  if(job.tuning!==undefined){
    const v=normalize(job.tuning);
    if(Object.keys(v.tools).some(id=>!job.members.includes(id)))throw Error('storage');
  }
  if(job.tuningRevision!==undefined&&(!Number.isSafeInteger(job.tuningRevision)||job.tuningRevision<0))throw Error('storage');
}
const goodId=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
function validName(name){
  if(typeof name!=='string'||!name.trim()||name.trim().length>32||/[\x00-\x1f\x7f]/.test(name))
    throw Error('请用 1 到 32 个字命名方案。');
  return name.trim();
}
function presets(prefs){
  const list=prefs?.presets||[];
  if(!Array.isArray(list)||list.length>30)throw Error('配置方案无法读取，请检查工作区。');
  const seen=new Set();
  return list.map(x=>{
    if(!x||!goodId(x.id)||seen.has(x.id)||!Number.isSafeInteger(x.revision)||x.revision<1)throw Error('配置方案记录有误。');
    seen.add(x.id);
    return {id:x.id,revision:x.revision,name:validName(x.name),tuning:normalize(x.tuning)};
  });
}
function editPreset(ctx,action,fields){
  const list=presets(ctx.prefs);
  const i=list.findIndex(x=>x.id===fields.preset);
  if((action==='deletePreset'||fields.preset)&&(i<0||list[i].revision!==fields.revision))
    throw Error('这个方案已被修改或删除。请重新打开设置。');
  let entry;
  if(action==='deletePreset')list.splice(i,1);
  else{
    const name=validName(fields.name);
    if(i===-1&&list.length>=30)throw Error('当前工作区最多保留 30 套方案。');
    if(list.some((x,k)=>k!==i&&x.name.toLowerCase()===name.toLowerCase()))
      throw Error('已有同名方案。请换个名字，或选中已有方案再更新。');
    entry={id:list[i]?.id||randomUUID(),revision:(list[i]?.revision||0)+1,name,tuning:normalize(fields.tuning)};
    if(i===-1)list.push(entry);else list[i]=entry;
  }
  try{ctx.preferences({...ctx.prefs,presets:list});}
  catch{throw Error('未能保存配置方案，请重新连接工作区后再试。');}
  return {presets:list,preset:entry?.id};
}
module.exports={drivers,stages,efforts,modelID,validTokens,normalize,forProject,selected,includesPro,pause,validateJob,presets,editPreset,flash,pro,free};
