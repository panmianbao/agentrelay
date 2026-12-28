'use strict';
// Use the locally installed Harness SDK. Only Harness resolves its account.
// Never run a command supplied by a project, a model or a PATH shell script.
const fs=require('node:fs/promises');
const {spawn}=require('node:child_process');
const {createHash,randomUUID}=require('node:crypto');
const {join,delimiter,isAbsolute,dirname,basename}=require('node:path');
const {homedir}=require('node:os');
const {createInterface}=require('node:readline');
const {setTimeout:delay}=require('node:timers/promises');
const profileHash='e4d4af718a8876ab280df474b5902aaf2fb47a899301962a6ff919f7f2beabd5';
// Keep the official minimal SDK kernel but remove all tool producers and
// the API-key adapter. Only the Harness account plugin can resolve login.
const patch=`- id: tool-fs
  disabled: true
- id: tool-working-directory
  disabled: true
- id: persistent-bash
  disabled: true
- id: persistent-pwsh
  disabled: true
- id: mcp-resources
  disabled: true
- id: llm-retry
  disabled: true
- id: sandbox-policy
  config:
    mode: read-only
- id: llm-deepseek
  disabled: true
- insert:
    - id: authorization
      name: '@deepseek-ai/dsh-authorization'
    - id: credentials
      name: '@deepseek-ai/dsh-credentials-local'
      config:
        watch: false
        dshHome: !!js process.env.AGENTRELAY_ACCOUNT_HOME
    - id: deepseek-account
      name: '@deepseek-ai/dsh-deepseek-account'
    - id: llm-deepseek-account
      name: '@deepseek-ai/dsh-llm-deepseek-account'
`;
// A documented account state query. Neither the token nor the profile
// is passed through the temporary file or returned to the renderer.
const presence=`'use strict';
module.exports = {
  name: 'relay-presence',
  inject: ['deepseekAccount'],
  async apply(ctx) {
    const {status} = await ctx.deepseekAccount.getState();
    require('node:fs').writeFileSync('signed', status==='credential-stored'?'yes':'no', {flag:'wx'});
  }
};
`;
const model='deepseek-flash';
const account='deepseek-account';
const exists=file=>fs.stat(file).then(s=>s.isFile()&&s.size>0,()=>false);
async function findHarness(env=process.env){
  const win=process.platform==='win32';
  const dirs=(env.PATH||env.Path||'').split(delimiter).map(s=>s.replace(/^"|"$/g,'')).filter(isAbsolute);
  if(win&&env.APPDATA)dirs.push(join(env.APPDATA,'npm'));
  if(win&&env.ProgramFiles)dirs.push(join(env.ProgramFiles,'nodejs'));
  let node,found=false;
  for(const dir of new Set(dirs)){
    const exe=join(dir,win?'node.exe':'node');
    if(await exists(exe)){node=exe;break;}
  }
  if(!node)throw Error('dsh-missing');
  const roots=new Set(dirs.flatMap(dir=>[join(dir,'node_modules'),...(win?[]:[join(dirname(dir),'lib','node_modules')])]));
  for(const dir of roots){
    const pkg=join(dir,'@deepseek-ai','dsh'),file=join(pkg,'lib','bin.js');
    if(!await exists(file))continue;
    found=true;
    try{
      const manifest=JSON.parse(await fs.readFile(join(pkg,'package.json'),'utf8'));
      if(manifest.name!=='@deepseek-ai/dsh'||manifest.bin?.dsh?.replace(/^\.\//,'')!=='lib/bin.js')continue;
      for(const location of [join(pkg,'node_modules'),dir]){
        const sdk=join(location,'@deepseek-ai','dsh-sdk-minimal','cordis.patch.yml');
        if(!await exists(sdk))continue;
        const template=(await fs.readFile(sdk,'utf8')).replaceAll('\r\n','\n');
        // Never run a different built-in tool list under a stale safety patch.
        if(createHash('sha256').update(template).digest('hex')===profileHash)return {node,file,version:manifest.version};
        break;
      }
    }catch{}
  }
  throw Error(found?'dsh-version':'dsh-missing');
}
const failure=value=>{
  if(/ACCOUNT_SIGN_IN_REQUIRED|ACCOUNT_TOKEN_INVALID|UNAUTHENTICATED|NOT_SIGNED_IN/i.test(value))return 'dsh-login';
  if(/QUOTA|RATE_LIMIT|INSUFFICIENT_BALANCE/i.test(value))return 'quota';
  if(/MODEL_NOT_FOUND|UNKNOWN_MODEL|UNAVAILABLE_MODEL|MISSING_PROVIDER/i.test(value))return 'dsh-model';
  return 'dsh-turn';
};
function rpc(child,{session,cwd,signal,prompt,opened,sent,check}){
  return new Promise((resolve,reject)=>{
    let settled=false,content,terminal,awaited=1,closing=false;
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
    const end=(error)=>{
      if(settled)return;
      settled=true;
      signal.removeEventListener('abort',abort);
      lines.close();
      if(error){child.kill();reject(Error(error));}
      else{child.stdin.end();resolve(content);}
    };
    const abort=()=>end('interrupted');
    const send=data=>{if(!settled&&child.stdin.writable)child.stdin.write(JSON.stringify({jsonrpc:'2.0',...data})+'\n');};
    function ask(id,method,params){awaited=id;send({id,method,params});}
    function shutdown(){closing=true;ask(4,'shutdown');}
    const failed=()=>end('dsh-turn');
    child.on('error',failed);
    child.on('close',()=>closing?end():failed());
    child.stdin.on('error',failed);child.stdout.on('error',failed);lines.on('error',failed);
    signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted)return abort();
    lines.on('line',line=>{
      if(settled)return;
      try{
        if(line.length>4000000)return failed();
        const msg=JSON.parse(line);
        if(msg.jsonrpc!=='2.0')return failed();
        if(msg.method&&msg.id!==undefined){
          if(msg.method==='approval/request')send({id:msg.id,result:{outcome:'rejected'}});
          else if(msg.method==='user-question/ask')send({id:msg.id,result:{cancelled:true}});
          else send({id:msg.id,error:{code:-32601,message:'Not available'}});
          return end('dsh-tools');
        }
        if(msg.method){
          if(msg.method!=='session.event'||msg.params?.sessionId!==session)return;
          const e=msg.params.event;
          if(e.type==='assistant/message'){
            const blocks=e.data.message?.content;
            if(e.data.interrupted||!Array.isArray(blocks))return failed();
            if(blocks.some(b=>/tool/i.test(b.type)))return end('dsh-tools');
            content=blocks.filter(b=>b.type==='text'&&typeof b.text==='string').map(b=>b.text).join('');
          }
          if(e.type==='turn/end'){
            terminal=e.data.reason?.kind;
            if(terminal!=='completed')return end(failure(JSON.stringify(e.data.reason?.error||{})));
          }
          if(e.type==='tool/result')return end('dsh-tools');
          return;
        }
        if(msg.id!==awaited)return failed();
        if(msg.error)return end(failure(JSON.stringify(msg.error)));
        if(awaited===1){
          if(msg.result?.serverInfo?.name!=='deepseek-harness-sdk-runtime')return end('dsh-version');
          if(check)return shutdown();
          opened({session,model:'DeepSeek Harness · Flash'});
          ask(2,'session/prompt',{sessionId:session,contentBlocks:[{type:'text',text:prompt}]});
          sent?.();
        }else if(awaited===2){
          if(!msg.result?.messageId)return failed();
          ask(3,'session/wait',{sessionId:session});
        }else if(awaited===3){
          if(terminal!=='completed'||!content?.trim())return failed();
          shutdown();
        }else if(awaited===4)end();
      }catch{failed();}
    });
    ask(1,'initialize',{cwd,provider:account,model,maxTokens:6144,approvalRequests:true});
  });
}
async function harnessTurn({folder,prompt,opened,sent,signal,check=false},launch=spawn){
  const {node,file}=await findHarness();
  signal.throwIfAborted();
  await fs.mkdir(folder,{recursive:true,mode:0o700});
  const base=await fs.mkdtemp(join(folder,'dsh-'));
  let child,exit;
  try{
    const overlay=join(base,'isolation.yml'),moduleFile=join(base,'presence.cjs');
    const env={};
    for(const key of ['SystemRoot','WINDIR','ComSpec','PATH','TEMP','TMP','OS','PATHEXT','PROCESSOR_ARCHITECTURE','LANG']){
      if(process.env[key])env[key]=process.env[key];
    }
    Object.assign(env,{HOME:base,USERPROFILE:base,DSH_HOME:join(base,'home'),
      AGENTRELAY_ACCOUNT_HOME:process.env.DSH_HOME&&isAbsolute(process.env.DSH_HOME)?process.env.DSH_HOME:join(homedir(),'.dsh'),
      DSH_SYSTEM_PROMPT:'You are a text-only assistant. Return one JSON object in the format requested. No tool calls.'});
    await fs.writeFile(moduleFile,presence,{flag:'wx',mode:0o600});
    const content=patch+'\n    - id: relay-presence\n      name: '+JSON.stringify(moduleFile)+'\n';
    await fs.writeFile(overlay,content,{flag:'wx',mode:0o600});
    signal.throwIfAborted();
    child=launch(node,[file,'--profile','sdk-minimal','--patch',overlay],
      {env,cwd:base,windowsHide:true,stdio:['pipe','pipe','ignore']});
    exit=new Promise(done=>child.once('close',done));
    const result=await rpc(child,{cwd:base,signal,opened,sent,prompt,check,session:'relay-'+randomUUID()});
    if(check){
      const value=await fs.readFile(join(base,'signed'),'utf8').catch(()=>'');
      if(value!=='yes')throw Error(value==='no'?'dsh-login':'dsh-version');
    }
    return result;
  }finally{
    if(child){
      if(!await Promise.race([exit.then(()=>true),delay(2000,false,{ref:false})])){
        child.kill();await Promise.race([exit,delay(1500,null,{ref:false})]);
      }
    }
    if(dirname(base)===folder&&/^dsh-[a-z0-9]{6}$/i.test(basename(base)))
      await fs.rm(base,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
  }
}
module.exports={findHarness,harnessTurn,rpc};
