'use strict';
const fs=require('node:fs/promises');
const {join,dirname,basename,isAbsolute}=require('node:path');
const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const {instructions,tools}=require('./tools.cjs');
const {serveTask}=require('./scoped-server.cjs');
const {free,modelID,efforts,pause}=require('../team/tuning.cjs');

async function read(file){
  try{return JSON.parse(await fs.readFile(file,'utf8'));}catch{return null;}
}
async function write(file,value){
  const temp=file+'.'+randomUUID()+'.tmp';
  await fs.writeFile(temp,JSON.stringify(value),{flag:'wx',mode:0o600});
  await fs.rename(temp,file);
}
function desktopExe(shell,desktop,appData=process.env.APPDATA){
  const paths=[];
  if(desktop&&isAbsolute(desktop))paths.push(join(desktop,'OpenCode.lnk'));
  if(appData&&isAbsolute(appData))paths.push(join(appData,'Microsoft','Windows','Start Menu','Programs','OpenCode.lnk'));
  for(const link of paths) {
    try{
      const target=shell.readShortcutLink(link).target;
      if(isAbsolute(target)&&!target.startsWith('\\\\')&&basename(target).toLowerCase()==='opencode.exe')return target;
    }catch{}
  }
  return null;
}
async function connected(home) {
  const stamp=await read(join(home,'heartbeat.json'));
  if(stamp?.version!==2||!Number.isSafeInteger(stamp.at)||stamp.at>Date.now()||Date.now()-stamp.at>4500||
     !Number.isSafeInteger(stamp.pid)||stamp.pid<=0)return false;
  try{process.kill(stamp.pid,0);return true;}catch{return false;}
}
// Ask the already-connected desktop for only its zero-cost tool-capable
// choices. Never launch it to inspect settings or read a user's conversations.
async function freeModels(home){
  if(!await connected(home))return [];
  const stamp=await read(join(home,'heartbeat.json'));
  if(stamp?.tuning!==1)return [];
  const id=randomUUID(),pid=stamp.pid;
  await write(join(home,'list-request.json'),{id,pid,until:Date.now()+9000});
  for(let n=0;n<30;n++){
    await delay(200);
    const res=await read(join(home,'free-models.json'));
    if(res?.id!==id||res.pid!==pid||!Array.isArray(res.models))continue;
    return res.models.filter(m=>modelID('opencode',m?.id)).slice(0,60).map(m=>({id:m.id,
      name:String(m.name||m.id).slice(0,80),default:m.id===free,
      efforts:efforts.opencode.filter(v=>m.efforts?.includes?.(v)),max:Number.isSafeInteger(m.max)?m.max:0}));
  }
  return [];
}
// A launch from the dispatch UI is the only path which can start OpenCode.
// Never call the desktop executable against a running, unconnected instance:
// Electron would bring the existing window to the foreground.
async function ensureBridge({home,bridge,executable,signal,allowLaunch}){
  if(await connected(home))return;
  if(!allowLaunch)throw Error('opencode-offline');
  if(!executable||process.platform!=='win32'||!isAbsolute(executable)||basename(executable).toLowerCase()!=='opencode.exe')throw Error('opencode-missing');
  const scan=join(process.env.SystemRoot,'System32','tasklist.exe');
  const list=await promisify(execFile)(scan,['/FI','IMAGENAME eq OpenCode.exe','/FO','CSV','/NH'],{
    windowsHide:true,timeout:5500,maxBuffer:256*1024,signal
  }).catch(()=>{throw Error('opencode-offline');});
  if(/"OpenCode\.exe"/i.test(list.stdout)){
    await delay(1300,null,{signal});
    if(await connected(home))return;
    throw Error('opencode-running');
  }
  const env={...process.env,OPENCODE_CONFIG_CONTENT:JSON.stringify({plugin:[pathToFileURL(bridge).href]}),
    AGENTRELAY_PICKUP_HOME:home,OPENCODE_DISABLE_AUTOUPDATE:'1'};
  for(const key of Object.keys(env))if(/^(ELECTRON_|RELAY_|OPENAI_API_KEY|DEEPSEEK_API_KEY|OPENCODE_API_KEY|NODE_OPTIONS)/i.test(key))delete env[key];
  signal.throwIfAborted();
  const proc=spawn(executable,[],{cwd:dirname(executable),env,windowsHide:true,stdio:'ignore',detached:true});
  let failed=false;
  proc.once('error',()=>{failed=true;});
  proc.unref();
  for(let i=0;i<65&&!failed;i++){
    await delay(500,null,{signal});
    if(await connected(home))return;
  }
  throw Error('opencode-offline');
}

async function runOpenCode({runtime,home,task,call,opened,sent:markSent,beforeSend,signal,round,allowLaunch,executable,check=false,
  directions=instructions,prompt='',toolset=tools,role='worker',allocation,
  bridge=join(runtime.root,'desktop','dispatch','bridge.mjs'),prepare=ensureBridge}) {
  await fs.mkdir(home,{recursive:true,mode:0o700});
  await prepare({home,bridge,executable,signal,allowLaunch});
  signal.throwIfAborted();
  const selected=allocation?.model||free;
  if(!modelID('opencode',selected))throw pause('请选择免费且支持项目工具的 OpenCode 模型。');
  const manual=allocation?.manualModel||allocation?.manualEffort||allocation?.manualLimit;
  if(manual&&(await read(join(home,'heartbeat.json')))?.tuning!==1)
    throw pause('请重新启动并连接 OpenCode 以启用新设置。没有改用旧模型。');
  const fence=!check&&!!beforeSend&&(await read(join(home,'heartbeat.json')))?.dispatchGuard===1;
  const run=randomUUID(),dir=join(home,run);
  await fs.mkdir(dir,{mode:0o700});
  const connection=await serveTask(runtime.root,call,signal,toolset);
  const next=join(home,'next.json'),project=join(dir,'opencode.json');
  let sent=false,allowed=!fence;
  try{
    const model='opencode/'+selected;
    await write(project,{model,small_model:model,share:'disabled',snapshot:false,compaction:{auto:false},
      mcp:{agentrelay:{enabled:false},relayworker:connection.spec},
      permission:{'*':'deny','relayworker_*':'allow'}});
    await write(join(dir,'job.json'),{run,task:task.id,round,check,role,fence,tools:toolset.map(t=>t.name),until:Date.now()+205000,
      modelID:selected,maxOutputTokens:allocation?.maxTokens,exactLimit:!!allocation?.manualLimit,
      variant:allocation?.manualEffort?allocation.effort:undefined,
      prompt:'任务编号 '+task.id+'。下列工具的名字均以 relayworker_ 开头。\n'+directions+'\n'+prompt});
    signal.throwIfAborted();
    beforeSend?.();
    await write(next,{run});
    const start=Date.now();
    for(;;){
      await delay(450,null,{signal});
      if(!allowed&&(await read(join(dir,'ready.json')))?.run===run){
        // The current bridge waits until session setup is complete. Older
        // clients still receive the check immediately before publication.
        beforeSend();
        await write(join(dir,'proceed.json'),{run,until:Date.now()+1500});
        allowed=true;
      }
      if(!sent){
        const session=await read(join(dir,'opened.json'));
        if(session?.session){
          if(session.submitted)markSent?.();
          if(manual&&session.model!==selected)throw pause('OpenCode 未按选定模型执行，已停止接收结果。');
          opened(session);sent=true;
        }
      }
      const reply=await read(join(dir,'result.json'));
      if(reply) {
        if(check && reply.code==='ready')return 'ready';
        if(!check && reply.code==='ok' && sent)return;
        if(reply.code==='model-choice'||manual&&reply.code==='free-missing')throw pause('OpenCode 当前无法使用所选模型、思考强度或输出上限。请刷新模型列表或切回自动。');
        throw Error(['free-missing','quota','mcp','cancelled'].includes(reply.code)?reply.code:'opencode-turn');
      }
      if(Date.now()-start>200000)throw Error('timeout');
      if(Date.now()-start>12000 && !await connected(home))throw Error('opencode-offline');
    }
  } finally {
    connection.close();
    await fs.writeFile(join(dir,'stop'),'ended').catch(()=>{});
    if((await read(next))?.run===run)await fs.unlink(next).catch(()=>{});
    // Discard the now invalid per-job endpoint. Keep OpenCode's session history.
    await fs.unlink(project).catch(()=>{});
  }
}
module.exports={desktopExe,connected,runOpenCode,freeModels};
