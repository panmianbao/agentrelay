'use strict';
const fs=require('node:fs');
const {connected}=require('../dispatch/opencode.cjs');
const {resolveCodex}=require('../dispatch/codex.cjs');
const {models}=require('./local.cjs');

const providers={
  codex:{name:'Codex',hint:'使用已登录的 ChatGPT 账号',missing:'尚未找到 Codex，可先安装并登录。',
    skills:'分析、代码、结构设计、难点复核、文字和综合整理。'},
  opencode:{name:'OpenCode',hint:'用桌面版的指定免费模型，可能有额度限制',missing:'请安装 OpenCode 桌面版并保留开始菜单或桌面快捷方式。',
    skills:'用独立会话处理明确的核算、信息提取、核对、起草、代码等任务。'},
  ollama:{name:'Ollama',local:true,hint:'使用本机已安装的对话模型',missing:'请启动 Ollama 并准备支持结构化回答的本地对话模型。',
    skills:'适合在本机处理资料提取、普通文本整理和独立计算。'},
  lmstudio:{name:'LM Studio',local:true,hint:'使用本机已加载的对话模型',missing:'请在 LM Studio 加载对话模型，开启本地服务（端口 1234）。',
    skills:'适合在本机进行归纳、撰写、复核和结构化提取。'},
  qwenwork:{name:'千问办公',hint:'千问办公 · 使用当前授权的额度',missing:'到「接入工具」连接云端应用，或用聊天接班。',
    skills:'适合整理文字资料、拟定方案、起草通知和核对内容。仅根据所给文字工作。'},
  dsh:{name:'DeepSeek Harness',hint:'DeepSeek Harness · 使用当前授权的额度',missing:'到「接入工具」连接已登录的 Harness，或用聊天接班。',
    skills:'适合拆解需求、独立核算、编写代码文本和检查逻辑。仅根据所给文字工作。'}
};
const keys=Object.keys(providers);
async function discover(pickup){
  const [codex,opencode,ollama,lmstudio]=await Promise.all([
    resolveCodex().then(()=>true,()=>false),
    connected(pickup.home).then(v=>v||!!(pickup.executable&&fs.existsSync(pickup.executable))),
    models('ollama'),models('lmstudio')
  ]);
  const channels=pickup.channels?.status()||{};
  return {codex,opencode,ollama,lmstudio,channels,
    qwenwork:!!channels.qwenwork?.ready&&!channels.qwenwork.using,dsh:!!channels.dsh?.ready&&!channels.dsh.using};
}
function catalogue(detected){
  return keys.map(id=>{
    const {name,local,hint,missing}=providers[id];
    const list=local&&Array.isArray(detected[id])?detected[id]:[];
    const ready=local?list.length>0:detected[id]===true;
    const channel=detected.channels?.[id];
    return {id,name,ready,local:!!local,models:list,hint:ready||channel?.using?(channel?.hint||hint):missing};
  });
}
function settings(catalog,input={},strict=false){
  const ready=catalog.filter(x=>x.ready);
  let leader=input.leader;
  if(!ready.some(x=>x.id===leader)){
    if(strict)throw Error('请先选择一位当前可用的负责人。');
    // Do not switch a saved local setup to an online provider silently.
    leader=input.leader?'':ready[0]?.id||'';
  }
  const chosen=input.members??(leader==='codex'||leader==='opencode'?['codex','opencode']:[]);
  if(!Array.isArray(chosen))throw Error('请选择可用的协作成员。');
  if(strict&&input.members&&chosen.some(id=>!ready.some(x=>x.id===id)))throw Error('有成员尚未就绪，请重新选择。');
  const members=ready.filter(x=>x.id===leader||chosen.includes(x.id)).map(x=>x.id);
  const models={};
  for(const {id,local,models:list} of ready){
    if(!local)continue;
    const selected=input.models?.[id];
    if(selected&&!list.includes(selected)&&members.includes(id)){
      if(strict)throw Error('已选的本地模型不可用，请重新选择。');
      if(id===leader)leader='';
      members.splice(members.indexOf(id),1);
    }
    models[id]=list.includes(selected)?selected:list[0];
  }
  if(strict && input.reviewer && !members.includes(input.reviewer))throw Error('总验收人必须是已选中且就绪的成员。');
  const reviewer=members.includes(input.reviewer)?input.reviewer:leader;
  return {leader,members,models,reviewer};
}
function available(job){
  return Object.fromEntries(job.members.map(id=>[id,{name:providers[id].name,
    model:job.models[id]||undefined,skills:providers[id].skills,leader:job.leader===id}]));
}
module.exports={providers,discover,catalogue,settings,available};
