'use strict';
const fs=require('node:fs');
const {connected}=require('../dispatch/opencode.cjs');
const {resolveCodex}=require('../dispatch/codex.cjs');
const {models}=require('./local.cjs');
const {selected}=require('./tuning.cjs');

const providers={
  codex:{name:'Codex',hint:'使用已登录的 ChatGPT 账号',missing:'尚未找到 Codex，可先安装并登录。',
    skills:'分析、代码、结构设计、难点复核、文字和综合整理。'},
  opencode:{name:'OpenCode',hint:'用桌面版的指定免费模型，可能有额度限制',missing:'请安装 OpenCode 桌面版并保留开始菜单或桌面快捷方式。',
    skills:'用独立会话处理明确的核算、信息提取、核对、起草、代码等任务。'},
  ollama:{name:'Ollama',local:true,hint:'使用本机已安装的对话模型',missing:'请启动 Ollama 并准备支持结构化回答的本地对话模型。',
    skills:'适合在本机处理资料提取、普通文本整理和独立计算。'},
  lmstudio:{name:'LM Studio',local:true,hint:'使用本机已加载的对话模型',missing:'请在 LM Studio 加载对话模型，开启本地服务（端口 1234）。',
    skills:'适合在本机进行归纳、撰写、复核和结构化提取。'},
  qwenwork:{name:'千问办公',hint:'千问办公 · 使用当前授权的额度',missing:'有已发布的应用可连接云端。也可以把邀请发到千问办公的新聊天里，保持这条聊天接收工作。',
    skills:'适合整理文字资料、拟定方案、起草通知和核对内容。仅根据所给文字工作。'},
  dsh:{name:'DeepSeek Harness',hint:'DeepSeek Harness · 使用当前授权的额度',missing:'可连接已登录的 Harness，也可以把邀请发到新聊天。',
    skills:'适合拆解需求、独立核算、编写代码文本和检查逻辑。仅根据所给文字工作。'}
};
const keys=Object.keys(providers);
async function discover(pickup){
  const [codex,opened,ollama,lmstudio]=await Promise.all([
    resolveCodex().then(()=>true,()=>false),
    connected(pickup.home),
    models('ollama'),models('lmstudio')
  ]);
  const channels=pickup.channels?.status()||{};
  const opencode=opened||!!(pickup.executable&&fs.existsSync(pickup.executable));
  return {codex,opencode,opened,ollama,lmstudio,channels,
    qwenwork:!!channels.qwenwork?.ready&&!channels.qwenwork.using,dsh:!!channels.dsh?.ready&&!channels.dsh.using};
}
const costs={
  codex:'使用 ChatGPT 账号额度',opencode:'只用指定免费模型，可能限额',
  qwenwork:'按千问办公账号计量，可能收费',dsh:'使用 DeepSeek 账号，可能收费',
  ollama:'本机服务，请核实模型来源',lmstudio:'本机服务，请核实模型来源'
};
const remedies={
  'qwen-auth':'授权过期或权限不足，请核对应用权限后重新连接。',
  'dsh-login':'请登录 DeepSeek Harness 后重新连接。',
  'dsh-quota':'上次 DeepSeek 返回额度不足，请核对 Harness 当前登录账号的额度。',
  'dsh-rate':'上次 DeepSeek 限制了请求频率，请稍后再试。',
  'channel-limit':'授权轮次已用完，请重新连接并选择轮数。',
  'shift-offline':'聊天已离线或邀请过期，请用新聊天重新接班。',
  'codex-login':'上次未登录，请在 Codex 中使用 ChatGPT 账号登录。',
  'codex-prepare':'上次建立连接失败，尚未发送任务。可以稍后重试。',
  'opencode-offline':'上次未连通，请先启动并连接 OpenCode。',
  'free-missing':'上次未找到指定免费模型，请稍后重试或改选工具。',
  'quota':'上次额度不足或服务限流，请核对账号额度后再试。'
};
function history(projects){
  const table=new Map();
  for(const job of projects)for(const turn of job.turns){
    if(!turn.end)continue;
    const row=table.get(turn.driver)||{};
    if(turn.state==='completed'&&(!row.lastSuccess||row.lastSuccess<turn.end))row.lastSuccess=turn.end;
    if(turn.state==='failed'&&turn.code&&(!row.failed||row.failed<turn.end)){
      row.failed=turn.end;row.code=turn.code;
    }
    table.set(turn.driver,row);
  }
  return table;
}
function catalogue(detected,{agents=[],jobs=[]}={}){
  const recent=history(jobs);
  return keys.map(id=>{
    const {name,local,hint,missing}=providers[id];
    const list=local&&Array.isArray(detected[id])?detected[id]:[];
    const channel=detected.channels?.[id],chat=channel?.mode==='chat';
    const ready=local?list.length>0:channel?!!channel.ready&&!channel.using:detected[id]===true;
    const {lastSuccess,failed,code}=recent.get(id)||{};
    const registered=agents.some(a=>a.harness?.toLowerCase()===id);
    // Detection of a CLI alone proves neither account access nor quota.
    const connected=local?ready:id==='opencode'?!!detected.opened:!!channel?.ready;
    const found=ready||connected||channel?.installed==='installed'||channel?.mode==='native'||!!(chat&&channel.ready);
    const lastIssue=failed&&(!lastSuccess||failed>lastSuccess)?code:undefined;
    let next;
    if(channel?.using)next='这条聊天正在处理其他工作，请完成后重新接班。';
    else if(channel?.remaining===0)next=remedies['channel-limit'];
    else if(chat&&!ready)next='邀请已发出，请在新聊天里粘贴邀请。过期后重新接班。';
    else if(!ready)next=remedies[channel?.reason]||channel?.reason&&channel.hint||
      (registered?'仅登记过，尚未连通。':'')+missing;
    else if(remedies[lastIssue]&&(!channel||lastIssue==='quota'||(!chat&&['dsh-quota','dsh-rate'].includes(lastIssue))))next=remedies[lastIssue];
    else if(id==='codex')next='开始时核验 ChatGPT 登录，登录失败会停下。';
    else if(id==='opencode'&&!connected)next='开始时将尝试启动桌面版并连接指定免费模型。';
    else next=channel?.hint||hint;
    return {id,name,ready,local:!!local,models:list,hint:ready||channel?.using?(channel?.hint||hint):missing,
      detected:found,registered,connected,lastSuccess,lastIssue,next,cost:costs[id],mayCharge:['qwenwork','dsh'].includes(id)};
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
  const independent=input.pendingReviewer||(input.reviewer&&input.reviewer!==input.leader?input.reviewer:'');
  if(independent&&!members.includes(independent)){
    if(strict)throw Error('上次指定的复核工具不可用。请重新连接，或明确选择其他复核方式。');
    return {leader,members,models,reviewer:'',pendingReviewer:independent};
  }
  return {leader,members,models,reviewer:independent||leader};
}
// A disconnected tool can stay in a draft. It is revalidated with the
// live catalogue on start, never promoted to available by this record.
function draftSettings(catalog,input){
  const members=input.members;
  if(!Array.isArray(members)||!members.includes(input.leader)||members.length>keys.length||
    members.some(x=>!Object.hasOwn(providers,x))||new Set(members).size!==members.length||
    input.reviewer&&!members.includes(input.reviewer))throw Error('请核对草稿中的成员。');
  const models={};
  for(const id of members)if(providers[id].local){
    const model=input.models?.[id];
    if(!model||typeof model!=='string'||model.length>256||/[\r\n\0]/.test(model))
      throw Error('请为草稿选择本地模型。');
    models[id]=model;
  }
  return {leader:input.leader,reviewer:input.reviewer||input.pendingReviewer||input.leader,members:[...members],models};
}
function available(job){
  return Object.fromEntries(job.members.map(id=>[id,{name:providers[id].name,
    model:selected(job,id,'worker').model||job.models[id]||undefined,skills:providers[id].skills,leader:job.leader===id}]));
}
module.exports={providers,discover,catalogue,settings,draftSettings,available};
