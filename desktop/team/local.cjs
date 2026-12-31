'use strict';
// Never accept a URL, credentials or a command line from a task. Discovery
// reads only model names and never downloads a model.
const {randomUUID}=require('node:crypto');
const {tools,instructions}=require('../dispatch/tools.cjs');
const {pause,efforts}=require('./tuning.cjs');
const servers={
  ollama:['http://127.0.0.1:11434','/api/tags','/api/chat'],
  lmstudio:['http://127.0.0.1:1234','/v1/models','/v1/chat/completions']
};
const validName=name=>typeof name==='string'&&name.length<=180&&
  /^[\p{L}\p{N}_.:/@+-]+$/u.test(name)&&!/(?:^|[:-])cloud(?:$|[-:])|embed|whisper/i.test(name);
async function localJson(url,options,fetcher){
  const response=await fetcher(url,{...options,redirect:'error'});
  if(!response.ok)throw Error('local-unavailable');
  const length=Number(response.headers.get('content-length'));
  if(length>4*1024*1024)throw Error('local-output');
  const raw=await response.text();
  if(raw.length>4000000)throw Error('local-output');
  return JSON.parse(raw);
}
async function models(driver,fetcher=fetch){
  if(!Object.hasOwn(servers,driver))return [];
  const [origin,path]=servers[driver];
  try{
    const data=await localJson(origin+path,{signal:AbortSignal.timeout(1800)},fetcher);
    const entries=driver==='ollama'?data.models:data.data;
    return [...new Set(entries.filter(m=>!m.remote_host&&!m.remote_model)
      .map(m=>driver==='ollama'?m.name:m.id).filter(validName))].slice(0,60);
  }catch{return [];}
}
const string=maxLength=>({type:'string',maxLength});
const required=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const worker=required({progress:string(1000),summary:string(9000),verification:string(1500),missing:string(400)});
const files={type:'array',maxItems:12,items:required({name:string(112),text:string(48000)})};
// Probe only the selected local model's advertised controls. Unknown versions
// retain their defaults. Never retry a generation to discover a setting.
async function localEfforts(driver,model,signal,fetcher=fetch){
  if(!Object.hasOwn(servers,driver)||!validName(model))return [];
  const ollama=driver==='ollama',host=servers[driver][0];
  const limited=AbortSignal.any([signal,AbortSignal.timeout(1800)]);
  const out=await localJson(host+(ollama?'/api/show':'/api/v1/models'),ollama?{
    signal:limited,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model})
  }:{signal:limited},fetcher).catch(()=>null);
  if(!out)return [];
  const m=ollama?out:out.models?.find?.(r=>r.key===model||r.loaded_instances?.some?.(i=>i.id===model));
  if(m?.remote_host||m?.remote_model)throw Error('local-unavailable');
  const values=ollama?out.thinking?.values:m?.capabilities?.reasoning?.allowed_options;
  if(!Array.isArray(values))return [];
  const supported=values.map(v=>v===false?'off':v===true?'on':v).filter(v=>efforts[driver].includes(v));
  return supported.length===1&&supported[0]==='off'?[]:[...new Set(supported)];
}
async function reasoning(driver,model,signal,a,fetcher){
  const values=await localEfforts(driver,model,signal,fetcher);
  const choices=a.level===2?['high','medium','low','on']:a.level===1?['medium','low','high','on']:['off','low'];
  const selected=a.manualEffort?a.effort:choices.find(v=>values.includes(v));
  if(a.manualEffort&&!values.includes(selected))throw pause('此本地模型未提供指定的思考档位，已暂停。请刷新模型列表或改用自动。');
  if(selected==='on')return true;
  if(selected==='off')return false;
  return selected;
}
async function runLocal({driver,model,role,toolset=tools,directions=instructions,call,signal,opened,sent,beforeSend,fetcher=fetch,allocation}){
  if(!Object.hasOwn(servers,driver)||!(await models(driver,fetcher)).includes(model)){
    if(allocation?.manualModel)throw pause('所选本地模型不可用，请重新加载它或在「AI 设置」中更换模型。');
    throw Error('local-unavailable');
  }
  signal.throwIfAborted();
  const [host,,endpoint]=servers[driver];
  const ollama=driver==='ollama';
  const work=role==='worker';
  const spec=toolset.find(t=>['submit_plan','review_delivery','submit_product'].includes(t.name));
  const schema=work?worker:role==='merge'?required({...spec.inputSchema.properties,files}):spec.inputSchema;
  const view=await call(work?'read_task_memory':'read_project',{});
  const messages=[{role:'system',content:directions+'\n这是本地结构化输出通道。资料已读取，由系统将你的 JSON 结果提交到指定工具。只返回满足下面定义的 JSON 对象。'+
    (work?'progress 填实际进度，summary 填最终答案，verification 填核对过程。无法完成时用 missing 说明缺少的资料，能完成时 missing 填空字符串。':'')+
    '\n'+JSON.stringify(schema)},{role:'user',content:JSON.stringify(view)}];
  // Keep the local context bounded on a personal computer.
  if(ollama&&Buffer.byteLength(JSON.stringify(messages),'utf8')>24000)throw Error('local-length');
  const body=ollama?{model,stream:false,messages,format:schema,options:{temperature:0,num_ctx:16384}}:
    {model,stream:false,messages,temperature:0,response_format:{type:'json_schema',json_schema:{name:'agentrelay',strict:true,schema}}};
  if(allocation){
    if(ollama)body.options.num_predict=Math.min(allocation.maxTokens,8192);
    else body.max_tokens=allocation.maxTokens;
    const value=await reasoning(driver,model,signal,allocation,fetcher);
    signal.throwIfAborted();
    if(value!==undefined){
      if(ollama)body.think=value;else body.reasoning_effort=value;
      allocation.effort=value===true?'on':value===false?'off':value;
      allocation.thinking='parameter';
    }
  }
  opened({session:'local-'+randomUUID(),model});
  signal.throwIfAborted();
  beforeSend?.();
  sent?.();
  let answer;
  try{
    const data=await localJson(host+endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal},fetcher);
    if((ollama?data.done_reason:data.choices[0].finish_reason)==='length')throw Error('local-truncated');
    const text=ollama?data.message.content:data.choices[0].message.content;
    answer=JSON.parse(text);
    if(!answer||typeof answer!=='object'||Array.isArray(answer))throw Error();
  }catch(e){throw Error(e.message==='local-truncated'?'local-truncated':'local-output');}
  signal.throwIfAborted();
  if(!work){
    if(role==='merge'){
      if(!Array.isArray(answer.files)||answer.files.length>12)throw Error('local-output');
      for(const file of answer.files)await call('write_product',file);
      delete answer.files;
    }
    return call(spec.name,answer);
  }
  if(view.task.status==='assigned')await call('update_task',{action:'accept'});
  if(view.task.status!=='in_progress')await call('update_task',{action:'start'});
  if(answer.missing?.trim())return call('append_task_memory',{kind:'blocker',text:answer.missing});
  if(answer.progress)await call('append_task_memory',{kind:'progress',text:answer.progress});
  return call('deliver_result',{summary:answer.summary,verification:answer.verification});
}
module.exports={runLocal,models,localEfforts};
