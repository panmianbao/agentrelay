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

async function runOpenCode({runtime,home,task,call,opened,sent:markSent,signal,round,allowLaunch,executable,check=false,
  directions=instructions,prompt='',toolset=tools,role='worker',
  bridge=join(runtime.root,'desktop','dispatch','bridge.mjs'),prepare=ensureBridge}) {
  await fs.mkdir(home,{recursive:true,mode:0o700});
  await prepare({home,bridge,executable,signal,allowLaunch});
  signal.throwIfAborted();
  const run=randomUUID(),dir=join(home,run);
  await fs.mkdir(dir,{mode:0o700});
  const connection=await serveTask(runtime.root,call,signal,toolset);
  const next=join(home,'next.json'),project=join(dir,'opencode.json');
  let sent=false;
  try{
    const model='opencode/deepseek-v4.1-flash-free';
    await write(project,{model,small_model:model,share:'disabled',snapshot:false,compaction:{auto:false},
      mcp:{agentrelay:{enabled:false},relayworker:connection.spec},
      permission:{'*':'deny','relayworker_*':'allow'}});
    await write(join(dir,'job.json'),{run,task:task.id,round,check,role,tools:toolset.map(t=>t.name),until:Date.now()+205000,
      prompt:'任务编号 '+task.id+'。下列工具的名字均以 relayworker_ 开头。\n'+directions+'\n'+prompt});
    signal.throwIfAborted();
    await write(next,{run});
    const start=Date.now();
    for(;;){
      await delay(450,null,{signal});
      if(!sent){
        const session=await read(join(dir,'opened.json'));
        if(session?.session){if(session.submitted)markSent?.();opened(session);sent=true;}
      }
      const reply=await read(join(dir,'result.json'));
      if(reply) {
        if(check && reply.code==='ready')return 'ready';
        if(!check && reply.code==='ok' && sent)return;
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
module.exports={desktopExe,connected,runOpenCode};
