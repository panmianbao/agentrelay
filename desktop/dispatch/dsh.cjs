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
const {inputBound}=require('../team/fees.cjs');
const {validTokens,flash,pro,efforts}=require('../team/tuning.cjs');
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
  inject: ['deepseekAccount','llm'],
  async apply(ctx) {
    // Only the single, bounded text request covered by this reservation
    // may reach the adapter. Reject auxiliary calls, changed model/limits,
    // tool requests or a larger-than-allowed SDK envelope before next().
    let started=false;
    ctx.on('llm/stream',(opt,next)=>{
      const bytes=Buffer.byteLength(JSON.stringify([opt.system,opt.messages,opt.tools]),'utf8');
      if(started||opt.purpose||opt.provider!=='deepseek-account'||opt.model!==process.env.AGENTRELAY_MODEL||
         !['deepseek-flash','deepseek-v4-pro'].includes(opt.model)||
         opt.tools?.length||opt.maxTokens!==Number(process.env.AGENTRELAY_OUTPUT)||
         opt.reasoningEffort!==process.env.AGENTRELAY_EFFORT||
         bytes+2048>Number(process.env.AGENTRELAY_INPUT))throw Error('Bounded DeepSeek request required');
      started=true;
      return next();
    });
    const {status} = await ctx.deepseekAccount.getState();
    require('node:fs').writeFileSync('signed', status==='credential-stored'?'yes':'no', {flag:'wx'});
  }
};
`;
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
// The provider and JSON-RPC both send failures. Classify only known fields.
// Never forward the raw payload (which may contain private request details).
function failure(value){
  const info=value?.data?.error??value?.data??value;
  const code=String(info?.code??value?.code??'').toUpperCase();
  const status=Number(info?.status??value?.status);
  if(status===403||code==='HTTP_403')return 'dsh-access';
  if(status===401||/^(AUTH|ACCOUNT_SIGN_IN_REQUIRED|ACCOUNT_TOKEN_INVALID|UNAUTHENTICATED|NOT_SIGNED_IN|HTTP_401)$/.test(code))return 'dsh-login';
  if(status===402||/^(?:ACCOUNT_)?QUOTA(?:_EXCEEDED)?$|^(INSUFFICIENT_BALANCE|HTTP_402)$/.test(code))return 'dsh-quota';
  if(status===429||['RATE_LIMIT','RATE_LIMIT_EXCEEDED','HTTP_429'].includes(code))return 'dsh-rate';
  if(['MODEL_NOT_FOUND','UNKNOWN_MODEL','UNAVAILABLE_MODEL','MISSING_PROVIDER'].includes(code))return 'dsh-model';
  if(status===413||code==='CONTEXT_WINDOW_EXCEEDED')return 'dsh-input';
  if(['MAX_TOKENS','MAX_OUTPUT_TOKENS'].includes(code))return 'dsh-length';
  if(status===408||code==='TIMEOUT')return 'dsh-timeout';
  if(['TRANSPORT','NETWORK','ECONNRESET','ETIMEDOUT','ENOTFOUND'].includes(code))return 'dsh-network';
  if(status>=500&&status<=599||code==='SERVER'||/^HTTP_5\d\d$/.test(code))return 'dsh-service';
  if(['ABORTED','INTERRUPTED','MALFORMED_RESPONSE'].includes(code))return 'dsh-interrupted';
  if(code==='EMPTY_RESPONSE')return 'dsh-empty';
  return 'dsh-turn';
}
function parameters(allocation){
  if(!allocation)return {model:flash,reasoningEffort:'off',maxTokens:6144};
  const model=allocation.model??flash;
  if(![flash,pro].includes(model)||!validTokens('dsh',allocation.maxTokens)||!efforts.dsh.includes(allocation.effort))throw Error('dsh-version');
  return {model,reasoningEffort:allocation.effort,maxTokens:allocation.maxTokens};
}
function rpc(child,{session,cwd,signal,prompt,opened,sent,beforeSend,check,allocation,receipt}){
  const limits=parameters(allocation);
  return new Promise((resolve,reject)=>{
    let settled=false,content,terminal,awaited=1,closing=false,usage;
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
    const end=(error)=>{
      if(settled)return;
      settled=true;
      signal.removeEventListener('abort',abort);
      lines.close();
      if(error){child.kill();reject(error instanceof Error?error:Error(error));}
      else{child.stdin.end();resolve(content);}
    };
    const abort=()=>end('interrupted');
    const send=data=>{if(!settled&&child.stdin.writable)child.stdin.write(JSON.stringify({jsonrpc:'2.0',...data})+'\n');};
    function ask(id,method,params){awaited=id;send({id,method,params});}
    function shutdown(){closing=true;ask(4,'shutdown');}
    const failed=()=>end('dsh-interrupted');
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
            if(content!==undefined)return failed();
            usage=e.data.usage;
            const blocks=e.data.message?.content;
            if(e.data.interrupted||!Array.isArray(blocks))return failed();
            if(blocks.some(b=>/tool/i.test(b.type)))return end('dsh-tools');
            content=blocks.filter(b=>b.type==='text'&&typeof b.text==='string').map(b=>b.text).join('');
          }
          if(e.type==='turn/end'){
            if(terminal)return failed();
            terminal=e.data.reason?.kind;
            if(terminal==='completed'||terminal==='max-tokens')receipt?.(usage);
            // Even a valid-looking JSON prefix is not an authorized delivery
            // when the SDK marks the turn incomplete.
            if(terminal==='max-tokens')return end('dsh-length');
            if(terminal==='aborted'||terminal==='interrupted')return failed();
            if(terminal!=='completed')return end(failure(e.data.reason?.error));
          }
          if(e.type==='tool/result')return end('dsh-tools');
          return;
        }
        if(msg.id!==awaited)return failed();
        if(msg.error)return end(failure(msg.error));
        if(awaited===1){
          if(msg.result?.serverInfo?.name!=='deepseek-harness-sdk-runtime')return end('dsh-version');
          if(check)return shutdown();
          opened({session,model:limits.model===pro?'DeepSeek Harness · V4 Pro':'DeepSeek Harness · Flash'});
          beforeSend?.();
          ask(2,'session/prompt',{sessionId:session,contentBlocks:[{type:'text',text:prompt}]});
          sent?.();
        }else if(awaited===2){
          if(!msg.result?.messageId)return failed();
          ask(3,'session/wait',{sessionId:session});
        }else if(awaited===3){
          if(terminal!=='completed')return failed();
          if(!content?.trim())return end('dsh-empty');
          shutdown();
        }else if(awaited===4)end();
      }catch(e){if(e.unsent||e.message==='budget'||e.message==='storage')end(e);else failed();}
    });
    // Explicit per-session values override Harness's high reasoning default.
    ask(1,'initialize',{cwd,provider:account,...limits,approvalRequests:true});
  });
}
async function harnessTurn({folder,prompt,opened,sent,beforeSend,signal,check=false,role='worker',allocation,receipt},launch=spawn){
  const limits=parameters(allocation);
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
      AGENTRELAY_INPUT:String(check?0:inputBound(prompt)),AGENTRELAY_OUTPUT:String(limits.maxTokens),
      AGENTRELAY_EFFORT:limits.reasoningEffort,AGENTRELAY_MODEL:limits.model,
      AGENTRELAY_ACCOUNT_HOME:process.env.DSH_HOME&&isAbsolute(process.env.DSH_HOME)?process.env.DSH_HOME:join(homedir(),'.dsh'),
      DSH_SYSTEM_PROMPT:role==='worker'?
        'You are a text-only assistant. Use only the exact section headings requested. Include the final end marker. No tool calls.':
        'You are a text-only assistant. Return a single valid JSON object. Escape string newlines and double quotes. No tool calls.'});
    await fs.writeFile(moduleFile,presence,{flag:'wx',mode:0o600});
    const content=patch+'\n    - id: relay-presence\n      name: '+JSON.stringify(moduleFile)+'\n';
    await fs.writeFile(overlay,content,{flag:'wx',mode:0o600});
    signal.throwIfAborted();
    child=launch(node,[file,'--profile','sdk-minimal','--patch',overlay],
      {env,cwd:base,windowsHide:true,stdio:['pipe','pipe','ignore']});
    exit=new Promise(done=>child.once('close',done));
    const result=await rpc(child,{cwd:base,signal,opened,sent,beforeSend,prompt,check,allocation,receipt,session:'relay-'+randomUUID()});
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
