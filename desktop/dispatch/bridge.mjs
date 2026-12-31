/* OpenCode Desktop plug-in, loaded only for the current launch. */
import fs from 'node:fs';
import {dirname,join,resolve,basename} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

const home=process.env.AGENTRELAY_PICKUP_HOME || (process.env.APPDATA && join(process.env.APPDATA,'AgentRelay','pickup'));
const desktop=process.env.OPENCODE_CLIENT==='desktop' && basename(process.execPath).toLowerCase()==='opencode.exe';
const free='deepseek-v4.1-flash-free';
const isFree=id=>typeof id==='string'&&/^[a-z0-9][\w.-]{0,96}-free$/.test(id);
const variants=['none','minimal','low','medium','high','xhigh','max'];
async function choices(client,query){
  const providers=await client.provider.list({query});
  const service=providers.data?.all?.find(m=>m.id==='opencode');
  return Object.entries(service?.models||{}).filter(([id,m])=>isFree(id)&&m&&m.cost?.input===0&&m.cost?.output===0&&
    !m.cost?.cache?.read&&!m.cost?.cache?.write&&!m.cost?.reasoning&&!m.cost?.input_over_200k&&
    (m.capabilities?.toolcall||m.tool_call)&&m.status!=='deprecated')
    .map(([id,m])=>({id,name:String(m.name||id).slice(0,80),default:id===free,
      efforts:variants.filter(v=>Object.hasOwn(m.variants||{},v)&&!m.variants[v]?.disabled),
      max:Number.isSafeInteger(m.limit?.output)?m.limit.output:0})).slice(0,60);
}
const known=new Set(['read_task_memory','update_task','append_task_memory','deliver_result',
  'read_project','submit_plan','ask_owner','review_delivery','write_product','submit_product']);
const permitted=job=>Array.isArray(job.tools)?job.tools.filter(n=>known.has(n)).map(n=>'relayworker_'+n):[];
const lock=Symbol.for('io.agentrelay.desktop.pickup.v1');
function read(file){
  try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}
}
function save(file,value){
  const temp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600});
  fs.renameSync(temp,file);
}
function problem(err){
  const s=String(err?.data?.message||err?.message||err||'');
  if(/limit|quota|free usage|rate.limit|额度|限流/i.test(s))return 'quota';
  if(/missing|not found|model error|not available/i.test(s))return 'free-missing';
  return 'opencode-turn';
}
function active(job,dir){
  return job?.until>Date.now() && job.until<Date.now()+6*60*1000 &&
    !fs.existsSync(join(dir,'stop')) && !fs.existsSync(join(dir,'result.json'));
}
async function handle(client,dir,job) {
  const query={directory:dir};
  const end=code=>save(join(dir,'result.json'),{code});
  const mcp=await client.mcp.status({query});
  if(mcp.data?.relayworker?.status!=='connected')return end('mcp');
  const id=job.modelID??free;
  const model={providerID:'opencode',modelID:id};
  const chosen=(await choices(client,query)).find(m=>m.id===id);
  if(!chosen)return end('free-missing');
  if(job.variant&&!chosen.efforts.includes(job.variant)||
    job.exactLimit&&chosen.max&&job.maxOutputTokens>chosen.max)return end('model-choice');
  if(!active(job,dir))return end('cancelled');
  if(job.check===true)return end('ready');
  if(!fs.existsSync(join(dir,'protected')))return end('mcp');
  const names=permitted(job);
  if(!names.length)return end('mcp');
  const label=({plan:'规划',review:'验收',merge:'整合',final:'总验收',worker:'执行'})[job.role]||'执行';
  const title='AgentRelay · '+job.task+' · '+label+' · 第 '+job.round+' 轮';
  const permission=[{permission:'*',pattern:'*',action:'deny'},...names.map(permission=>({permission,pattern:'*',action:'allow'}))];
  const s=await client.session.create({query,body:{title,permission}});
  if(!s.data||s.data.title!==title||resolve(s.data.directory).toLowerCase()!==resolve(dir).toLowerCase())return end('opencode-turn');
  const path={id:s.data.id};
  if(!active(job,dir))return end('cancelled');
  if(job.fence){
    save(join(dir,'ready.json'),{run:job.run});
    let permit;
    while(active(job,dir)){
      permit=read(join(dir,'proceed.json'));
      if(permit?.run===job.run)break;
      await wait(60);
    }
    if(!active(job,dir)||permit?.run!==job.run||!(permit.until>Date.now()))return end('cancelled');
  }
  const result=client.session.prompt({query,path,body:{model,...(job.variant?{variant:job.variant}:{}),parts:[{type:'text',text:job.prompt}]}}).then(r=>({code:
    r.error||!r.data||r.data.info?.error?problem(r.error||r.data?.info?.error):'ok'})).catch(e=>({code:problem(e)}));
  save(join(dir,'opened.json'),{session:path.id,model:id,submitted:true});
  for(;;){
    const reply=await Promise.race([result,wait(750).then(()=>null)]);
    if(reply)return end(reply.code);
    const problemCode=read(join(dir,'error.json'))?.code;
    if(!active(job,dir)||problemCode){
      await client.session.abort({query,path}).catch(()=>{});
      return end(problemCode||'cancelled');
    }
  }
}
function host(client,directory){
  let running=false,queryId;
  async function tick(){
    try{
      if(!fs.existsSync(home))return;
      save(join(home,'heartbeat.json'),{version:2,at:Date.now(),pid:process.pid,tuning:1,dispatchGuard:1});
      const lookup=read(join(home,'list-request.json'));
      if(lookup?.id!==queryId&&/^[a-f0-9-]{36}$/.test(lookup?.id)&&lookup.pid===process.pid&&lookup.until>Date.now()&&lookup.until<=Date.now()+15000){
        queryId=lookup.id;
        const id=queryId;
        choices(client,{directory}).then(models=>save(join(home,'free-models.json'),{id,pid:process.pid,models})).catch(()=>{});
      }
      if(running)return;
      const message=read(join(home,'next.json'));
      if(!/^[0-9a-f-]{36}$/.test(message?.run||''))return;
      const dir=join(home,message.run);
      const job=read(join(dir,'job.json'));
      if(!active(job,dir)||job.run!==message.run||!/^task-[a-z0-9-]+$/.test(job.task))return;
      try{fs.writeFileSync(join(dir,'claim'),String(process.pid),{flag:'wx'});}catch{return;}
      running=true;
      try{await handle(client,dir,job);}
      catch(e){save(join(dir,'result.json'),{code:problem(e)});}
      finally{running=false;}
    }catch{ /* If AgentRelay is gone the normal OpenCode session is unaffected. */ }
  }
  const loop=setInterval(tick,1100);
  loop.unref?.();
  tick();
}
export const AgentRelayPickup=async({client,directory})=>{
  if(!desktop||!home)return {};
  if(!process[lock]){
    process[lock]=true;
    host(client,directory);
  }
  // Never inspect a user's normal conversation, messages or tool calls.
  if(!directory || resolve(dirname(directory)).toLowerCase()!==resolve(home).toLowerCase()||
    !/^[0-9a-f-]{36}$/.test(basename(directory)))return {};
  const job=read(join(directory,'job.json'));
  if(!active(job,directory)||job.run!==basename(directory))return {};
  fs.writeFileSync(join(directory,'protected'),'v1');
  let calls=0;
  const names=permitted(job);
  const valid=id=>active(job,directory)&&id&&id===read(join(directory,'opened.json'))?.session;
  return {
    config:async cfg=>{
      if(cfg.mcp?.relayworker)cfg.mcp={relayworker:cfg.mcp.relayworker};
    },
    'chat.params':async ({sessionID,model:m},o)=>{
      const selected=job.modelID??free;
      if(!valid(sessionID)||m?.providerID!=='opencode'||!isFree(selected)||m?.id!==selected||++calls>14)throw Error('AgentRelay job inactive');
      const amount=Number.isSafeInteger(job.maxOutputTokens)&&job.maxOutputTokens>=512&&job.maxOutputTokens<=32768?job.maxOutputTokens:
        job.role==='merge'?8000:job.role==='plan'?4200:2200;
      const supported=m?.limit?.output;
      o.maxOutputTokens=Number.isSafeInteger(supported)&&supported>0?Math.min(supported,amount):amount;
    },
    'tool.execute.before':async ({sessionID,tool})=>{
      if(!valid(sessionID)||!names.includes(tool))throw Error('Only scoped task tools are available');
    },
    event:async ({event})=>{
      if(!['session.error','session.status'].includes(event?.type)||!valid(event.properties?.sessionID))return;
      const fields=event.properties;
      if(event.type==='session.error'||fields.status?.type==='retry'){
        save(join(directory,'error.json'),{code:problem(fields.error||fields.status?.message)});
      }
    }
  };
};
