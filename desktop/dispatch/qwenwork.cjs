'use strict';
// Published QwenWork application, cloud-only. No desktop cookies, private
// endpoints, workspace token, arbitrary request URLs or automatic re-submission.
const {setTimeout:delay}=require('node:timers/promises');
const root='https://openapi.qwenwork.cn/v1/session';
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{5,120}$/.test(v);
const field=v=>typeof v==='string'&&/^[A-Za-z0-9._-]{1,160}$/.test(v);
function credentials({appId,token,agentId='',mode=''}){
  if(!field(appId)||(agentId&&!field(agentId))||(mode&&!field(mode))||
    typeof token!=='string'||!/^[!-~]{12,8192}$/.test(token))throw Error('qwen-config');
  return {appId,token,agentId,mode};
}
function classify(response){
  if([401,403].includes(response.status))return 'qwen-auth';
  if([402,429].includes(response.status))return 'quota';
  if([400,404,409,422].includes(response.status))return 'qwen-app';
  return 'qwen-network';
}
async function read(response){
  if(!response.ok)throw Error(classify(response));
  if(!response.body)throw Error('qwen-reply');
  const blocks=[];let size=0;
  for await(const block of response.body){
    size+=block.byteLength;
    if(size>3000000)throw Error('qwen-reply');
    blocks.push(block);
  }
  try{return JSON.parse(Buffer.concat(blocks).toString('utf8'));}catch{throw Error('qwen-reply');}
}
function qwenClient(config,fetcher=fetch){
  const {appId,token,agentId,mode}=credentials(config);
  async function request(path,signal,body){
    const timeout=AbortSignal.timeout(15000);
    const response=await fetcher(root+path,{method:body?'POST':'GET',redirect:'error',
      signal:AbortSignal.any([signal,timeout]),headers:{authorization:'Bearer '+token,
        'content-type':'application/json; charset=utf-8','accept-language':'zh-CN'},
      body:body?JSON.stringify(body):undefined});
    return read(response);
  }
  async function send({prompt,opened,sent,beforeSend,signal}){
    signal.throwIfAborted();
    beforeSend?.();
    let session,finished=false,created=false;
    try{
      // POST may have committed even if the network failed before its reply.
      sent?.();
      const first=await request('/sessions',signal,{app_id:appId,text:prompt,locale:'zh-CN',
        ...(agentId?{agent_id:agentId}:{}),...(mode?{mode}:{})});
      created=true;
      if(!id(first?.session_id)||!id(first.first_turn_id)||first.app_id!==appId||
        (agentId&&first.agent_id!==agentId))throw Error('qwen-reply');
      session=first.session_id;
      const turn=first.first_turn_id;
      opened({session,model:'千问办公 · 云端应用'});
      for(;;){
        signal.throwIfAborted();
        const detail=await request('/sessions/'+session+'/turns/'+turn,signal);
        if(detail?.session_id!==session||detail.turn_id!==turn)throw Error('qwen-reply');
        if(detail.status==='running'){
          await delay(1500,null,{signal});continue;
        }
        if(detail.status==='action_required'||detail.pending_action)throw Error('qwen-action');
        if(!['completed','interrupted','failed','cancelled'].includes(detail.status))throw Error('qwen-reply');
        finished=true;
        if(detail.status!=='completed'||detail.error){
          if(['quota','rate_limit','limit_reached'].includes(detail.error?.category))throw Error('quota');
          if(['auth','permission'].includes(detail.error?.category))throw Error('qwen-auth');
          throw Error('qwen-turn');
        }
        const raw=detail.final_message;
        if(typeof raw!=='string'||!raw.trim()||raw.includes(token))throw Error('qwen-reply');
        return raw;
      }
    }catch(error){
      if(session&&!finished){
        // Only a newly created private turn is eligible for cancellation.
        // A cancellation acknowledgment does not guarantee provider shutdown.
        await request('/sessions/'+session+'/cancel',AbortSignal.timeout(3000),{}).catch(()=>{});
      }
      const reason=error?.message;
      if(['qwen-auth','quota','qwen-app','qwen-action','qwen-turn','qwen-reply'].includes(reason))throw Error(reason);
      throw Error(created?'qwen-network':'qwen-uncertain');
    }
  }
  // Mode discovery does not read any user conversations or execute a turn.
  // It has a separate optional scope. With only execute/read permissions,
  // keep the connection visibly unverified until the first real assignment.
  send.check=async()=>{
    try{
      const response=await fetcher(root+'/session-modes',{method:'GET',signal:AbortSignal.timeout(10000),
        redirect:'error',headers:{authorization:'Bearer '+token,'accept-language':'zh-CN'}});
      if(response.status===403){await response.body?.cancel();return false;}
      const data=await read(response);
      if(!Array.isArray(data?.items)||!data.items.some(x=>mode?x.mode===mode:x.default===true))
        throw Error('qwen-mode');
      return true;
    }catch(e){
      if(['qwen-auth','qwen-mode','quota'].includes(e?.message))throw e;
      throw Error('qwen-check');
    }
  };
  return send;
}
module.exports={qwenClient};
