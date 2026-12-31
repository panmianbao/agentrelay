'use strict';
// This queue belongs to the desktop main process. A task appearing on a
// shared Hub is not authorization to use an account. Enrollment is either
// for one task from the desktop, or for new AI assignments while armed.
const fs=require('node:fs');
const {join,dirname}=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {EventEmitter}=require('node:events');
const {taskTools}=require('./tools.cjs');
const {runCodex}=require('./codex.cjs');
const {runOpenCode,connected}=require('./opencode.cjs');
const {Channels,automatic,channelErrors}=require('./channels.cjs');
const {forProject,validateJob}=require('../team/tuning.cjs');
const {isDeepStrictEqual}=require('node:util');

const errors={
  ...channelErrors,
  'codex-login':'请先用 ChatGPT 账号登录 Codex，再点重试。不会改用 API 密钥。',
  'codex-missing':'没有找到 Codex。请安装桌面版或将 codex.exe 加入系统路径。',
  'codex-exit':'Codex 已退出。请检查登录状态和网络后重试。',
  'codex-turn':'Codex 本轮没有完成。请检查网络和账号后重试。',
  'opencode-missing':'没找到 OpenCode 的快捷方式。请恢复桌面或开始菜单里的 OpenCode 快捷方式。',
  'opencode-running':'OpenCode 已运行，但还没连接自动接单。请保存工作并正常退出 OpenCode，再点重试。',
  'opencode-offline':'OpenCode 未连接。请在「接入工具」里启动并连接，或点重试。',
  'opencode-turn':'OpenCode 本轮没有完成。请检查连接和免费额度后重试。',
  mcp:'OpenCode 未能连接这项任务，未授予其他权限。请检查客户端版本后重试。',
  'codex-prepare':'Codex 这次没能建立连接，任务尚未发出。请稍后重试，若反复出现，请检查登录和网络。',
  protocol:'未能确认 Codex 的受限会话能力，已停止。请检查客户端版本和连接后重试。',
  'free-missing':'当前没有可用的指定免费模型。没有改用付费模型。',
  'model-choice':'当前连接不能使用选定的模型或档位。请点击「AI 设置」重新选择，或恢复自动。',
  quota:'本次额度已用完或服务限流。请等额度恢复后重试，没有切换模型。',
  interrupted:'上次连接中断，已保留记录。请确认后再继续，避免重复执行。',
  incomplete:'这轮还没有交付或说明缺少的信息。可以查看记录后重试。',
  changed:'任务、成员或工作区已变化，已停止自动处理。',
  timeout:'等待 AI 回复超时。已保留进度，请检查后重试。',
  limit:'这项任务已连续处理多轮。请查看记录后再决定是否继续。',
  storage:'无法保存接单状态，已停止自动处理。请检查本机存储空间和权限。',
  unknown:'这次没有连接成功。请检查客户端和本机服务后重试。'
};
const drivers=['codex','opencode','qwenwork','dsh'];
const {allocation}=require('../team/limits.cjs');
const route=a=>drivers.includes(a?.harness?.toLowerCase())?a.harness.toLowerCase():null;
const open=t=>['assigned','accepted','in_progress','rework'].includes(t?.status);
const final=t=>['verified','expired','rejected'].includes(t?.status);
const isNote=(p,t,self)=>p?.kind==='note'&&(p.agent_id===t.from_agent||p.agent_id===self);
const matches=(j,t)=>!!t&&j.id===t.id&&j.to===t.to_agent&&j.from===t.from_agent&&j.created===t.created_at;
const validTask=t=>!!t&&!t.team&&/^task-[a-z0-9-]{1,64}$/.test(t.id)&&typeof t.created_at==='string'&&Array.isArray(t.files)&&!t.files.length;

function bind(file){
  const folder=dirname(file);
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  let jobs=new Map();
  if(fs.existsSync(file)){
    const saved=JSON.parse(fs.readFileSync(file,'utf8'));
    if(saved.version!==1||!Array.isArray(saved.jobs))throw Error('storage');
    for(const j of saved.jobs){
      if(!drivers.includes(j.driver)||!/^task-[a-z0-9-]{1,64}$/.test(j.id))continue;
      // Never replay a model call whose outcome is uncertain after a crash.
      try{validateJob({...j,members:[j.driver]});}
      catch{delete j.tuning;j.tuningRevision=0;j.state='failed';j.resume=false;j.error='model-choice';}
      if(j.state==='running'||(j.armed && !['closed','delivered','stopped'].includes(j.state))){
        j.state='failed';j.error='interrupted';
      }
      if(automatic(j.driver)&&j.resume&&!['closed','delivered','stopped'].includes(j.state)){
        j.state='failed';j.error='interrupted';
      }
      if(j.armed||automatic(j.driver))j.resume=false;
      jobs.set(j.id,j);
    }
  }
  const save=()=>{
    const temp=file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(temp, JSON.stringify({version:1,jobs:[...jobs.values()]}),{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(temp,file);
  };
  return {jobs,save};
}
class Pickup extends EventEmitter{
  constructor({hub,profile,runtime,executable,drivers:overrides={},timeout=210000,transports={}}){
    super();
    this.hub=hub;
    this.profile=profile;
    this.runtime=runtime;
    this.home=join(profile,'pickup');
    this.executable=executable;
    this.channels=new Channels({hub,profile,...transports,notify:()=>this.emit('changed'),
      closed:driver=>this.revoke(driver)});
    this.drivers={codex:runCodex,opencode:runOpenCode,
      qwenwork:opts=>this.channels.run('qwenwork',opts),dsh:opts=>this.channels.run('dsh',opts),...overrides};
    this.timeout=timeout;
    this.context=null;
    this.checking=false;
    this.active=new Map();
    this.reserved=new Set();
    this.status=s=>{if(s.phase==='ready')this.attach();else this.detach();};
    this.changed=()=>this.wake();
    hub.on('status',this.status);
    hub.on('changed',this.changed);
    if(hub.phase==='ready')this.attach();
  }
  attach(){
    this.detach();
    const {dir}=this.hub.config;
    const key=createHash('sha256').update(process.platform==='win32'?dir.toLowerCase():dir).digest('hex');
    try{
      const data=bind(join(this.profile,'handoffs',key+'.json'));
      this.context={...data,request:this.hub.connection(),arms:new Map(),permits:new Set(),cursor:0,dirty:false,
        scanning:false,problem:''};
      this.persist(this.context);
      this.wake();
    }catch{this.context=null;}
    this.emit('changed');
  }
  detach(){
    const ctx=this.context;
    if(!ctx)return;
    clearTimeout(ctx.tick);
    this.context=null;
    this.channels.clear();
    ctx.check?.abort();
    for(const run of this.active.values())if(run.ctx===ctx)run.controller.abort();
    for(const j of ctx.jobs.values()){
      if(j.state==='running'||(j.armed&&['queued','waiting'].includes(j.state))){
        j.state='failed';j.error='interrupted';
      }
      if(j.armed||automatic(j.driver))j.resume=false;
    }
    try{ctx.save();}catch{}
  }
  close(){
    this.hub.off('status',this.status);
    this.hub.off('changed',this.changed);
    this.detach();
    return Promise.allSettled([...this.active.values()].map(a=>a.promise));
  }
  persist(ctx){
    if(ctx!==this.context)return false;
    try{ctx.save();return true;}
    catch{
      ctx.problem=errors.storage;
      for(const r of this.active.values())if(r.ctx===ctx)r.controller.abort();
      this.emit('changed');
      return false;
    }
  }
  update(ctx,job,fields){
    if(ctx!==this.context)return false;
    Object.assign(job,fields,{updated:new Date().toISOString()});
    const ok=this.persist(ctx);
    if(ok)this.emit('changed');
    return ok;
  }
  require(){
    if(!this.context||this.context.problem)throw Error(errors.storage);
    return this.context;
  }
  revoke(driver){
    const ctx=this.context;
    if(!ctx)return;
    for(const [id,arm] of ctx.arms)if(arm.driver===driver)ctx.arms.delete(id);
    for(const job of ctx.jobs.values()){
      if(job.driver!==driver||!job.resume)continue;
      job.resume=false;
      if(['queued','waiting'].includes(job.state)){job.state='failed';job.error='channel-offline';}
    }
    this.persist(ctx);
  }
  permit(driver,{project=false,taskId}={}){
    try{
      const entry=this.channels.require(driver);
      if(entry?.shift){
        if(project){
          entry.shift.allows('new');
          const ctx=this.require();
          if([...ctx.arms.values()].some(a=>a.driver===driver)||
            [...ctx.jobs.values()].some(j=>j.driver===driver&&j.resume&&['running','queued','waiting'].includes(j.state)))
            throw Error('shift-scope');
        }else entry.shift.allows(null,taskId);
      }
      return entry?.stamp;
    }
    catch(e){throw Error(errors[e.message]||errors.unknown);}
  }
  describe(j,t={}){
    const {driver,round,session,model,updated}=j;
    const state=final(t)?'closed':t.status==='delivered'?'delivered':
      t.status==='rework'&&j.state==='delivered'?(j.resume?'queued':'stopped'):j.state;
    const problem=state==='failed'?(errors[j.error]||errors.unknown):'';
    return {state,driver,round,session,model,updated,problem,resume:j.resume,
      tuning:j.tuning,tuningRevision:j.tuningRevision||0,allocation:j.allocation};
  }
  async decorate(data){
    const ctx=this.context;
    const available=!!ctx&&!ctx.problem;
    const auto={available,problem:available?'':errors.storage,
      armed:ctx?[...ctx.arms].map(([id,v])=>({id,remaining:v.remaining})):[],
      channels:this.channels.status(),opencode:await connected(this.home)};
    if(!ctx)return {...data,auto};
    const tasks=data.tasks.map(t=>{
      const j=ctx.jobs.get(t.id);
      if(!j||!matches(j,t))return t;
      return {...t,pickup:this.describe(j,t)};
    });
    return {...data,auto,tasks};
  }
  wake(ms=40){
    const ctx=this.context;
    if(!ctx||ctx.problem)return;
    ctx.dirty=true;
    if(ctx.tick||ctx.scanning)return;
    ctx.tick=setTimeout(()=>{
      ctx.tick=null;
      this.scan(ctx).catch(()=>{if(ctx===this.context)this.wake(2000);});
    },ms);
    ctx.tick.unref?.();
  }
  enroll(ctx,t,a,{armed=false,launch=false,stamp,tuning}={}){
    if(!validTask(t)||!open(t)||!route(a)||t.to_agent!==a.id)throw Error('此任务暂不支持自动接单。');
    const j={id:t.id,to:t.to_agent,from:t.from_agent,created:t.created_at,name:a.name,driver:route(a),
      state:'queued',armed,resume:true,round:0,lastRead:0,marker:0,chain:0,stamp,tuning,tuningRevision:0};
    ctx.jobs.set(t.id,j);
    if(launch)ctx.permits.add(t.id);
    this.update(ctx,j,{state:'queued'});
    this.wake(0);
    return j;
  }
  async act(action,input={}){
    if(action==='connectChannel'||action==='disconnectChannel'){
      this.require();
      if(!automatic(input.driver))throw Error(errors['channel-offline']);
      if(action==='disconnectChannel'){
        this.channels.disconnect(input.driver);return {stopped:true};
      }
      try{return await this.channels.connect(input);}
      catch(e){throw Error(errors[e.message]||errors.unknown);}
    }
    if(action==='joinPickup'){
      const ctx=this.require();
      const name=typeof input.name==='string'?input.name.trim():'';
      if(!drivers.includes(input.driver)||!name||name.length>60||/[\x00-\x1f\x7f]/.test(name)||name==='桌面用户')
        throw Error('请检查接单成员名称。');
      const existing=(await ctx.request('agents')).find(a=>a.name===name);
      if(existing){
        if(route(existing)!==input.driver)throw Error('同名成员已登记，请换一个名称。');
        return existing;
      }
      return ctx.request('agents/register',{name,harness:input.driver,workdir:'AgentRelay'});
    }
    if(action==='assign'&&input.mode==='auto'){
      const ctx=this.require();
      const a=(await ctx.request('agents')).find(a=>a.id===input.to);
      if(!route(a))throw Error('请选择已支持自动接单的成员。');
      const stamp=this.permit(route(a));
      const {tuning:rules,...taskFields}=input;
      const tuning=forProject(rules,[route(a)]);
      if(input.files?.length)throw Error('自动接单仅处理文字。请清空相关文件或改选只放收件箱。');
      if(ctx!==this.context||!this.persist(ctx))throw Error('工作区发生变化或无法保存，请重试。');
      const task=await this.hub.act('assign',taskFields);
      // The task has already been created. Never tell the user to submit it
      // a second time just because local enrollment was interrupted.
      if(ctx!==this.context)return {...task,pickupError:true};
      this.enroll(ctx,task,a,{launch:true,stamp,tuning});
      return {...task,automatic:!ctx.problem,pickupError:!!ctx.problem};
    }
    if(!['retryPickup','stopPickup','armPickup','connectPickup','tunePickup'].includes(action))return this.hub.act(action,input);
    const ctx=this.require();
    if(action==='connectPickup'){
      if(this.checking||this.active.has('opencode')||this.reserved.has('opencode'))throw Error('OpenCode 正忙，请稍后再连接。');
      this.checking=true;
      ctx.check=new AbortController();
      try{
        await this.drivers.opencode({runtime:this.runtime,home:this.home,executable:this.executable,allowLaunch:true,
          signal:AbortSignal.any([ctx.check.signal,AbortSignal.timeout(55000)]),check:true,round:0,
          task:{id:'task-preflight'},call:async()=>{throw Error('cancelled');},opened:()=>{}});
        return {ready:true};
      }catch(e){throw Error(errors[e.message]||errors.unknown);}
      finally {this.checking=false;ctx.check=null;this.emit('changed');this.wake();}
    }
    if(action==='armPickup'){
      if(input.enabled!==true){
        ctx.arms.delete(input.id);
        for(const j of ctx.jobs.values()){
          if(j.to===input.id && j.armed && j.resume)this.stop(ctx,j);
        }
      }else{
        const data=await this.hub.snapshot(0);
        const a=data.agents.find(a=>a.id===input.id);
        if(!route(a)||ctx!==this.context)throw Error('请重新选择接单成员。');
        if(route(a)==='opencode'&&!await connected(this.home))throw Error(errors['opencode-offline']);
        const stamp=this.permit(route(a));
        if(automatic(route(a))&&[...ctx.arms.keys()].some(id=>id!==a.id&&ctx.arms.get(id).driver===route(a)))
          throw Error('此客户端已有自动接单人。请先停止原成员接单。');
        ctx.arms.set(a.id,{name:a.name,driver:route(a),stamp,after:data.events.at(-1)?.id||0,
          remaining:input.scope==='session'&&!automatic(route(a))?null:3});
      }
      this.emit('changed');this.wake();
      return {enabled:ctx.arms.has(input.id)};
    }
    const existing=ctx.jobs.get(input.id);
    if(action==='stopPickup'&&existing){this.stop(ctx,existing);return {stopped:true};}
    const data=await this.hub.snapshot(Number.MAX_SAFE_INTEGER);
    const t=data.tasks.find(t=>t.id===input.id);
    const a=data.agents.find(a=>a.id===t?.to_agent);
    if(action==='tunePickup'){
      if(ctx!==this.context||!existing||!matches(existing,t)||!validTask(t)||!open(t)||existing.driver!==route(a)||
        existing.name!==a.name||!['queued','running','waiting','failed','stopped'].includes(existing.state)||
        !['next','restart'].includes(input.apply)||input.revision!==(existing.tuningRevision||0)||!Object.hasOwn(input,'tuning'))
        throw Error('当前任务或 AI 设置已变化，请重新打开任务。');
      const tuning=forProject(input.tuning,[existing.driver]);
      const run=this.active.get(existing.driver),restart=input.apply==='restart';
      if(restart){
        if(run?.job!==existing||existing.state!=='running'||!existing.resume||run.controller.signal.aborted||
          !isDeepStrictEqual(input.turns,[[existing.driver,'worker',0,existing.round]]))
          throw Error('原来的轮次已经结束。请重新打开设置。');
        if(existing.chain>=5)throw Error(errors.limit);
        if(this.permit(existing.driver,{taskId:t.id})!==existing.stamp)throw Error(errors.changed);
      }
      if(!this.update(ctx,existing,{tuning,tuningRevision:input.revision+1,...(restart?{state:'queued'}:{})}))
        throw Error(errors.storage);
      if(restart)run.controller.abort();
      this.wake();
      return {id:t.id};
    }
    if(ctx!==this.context||action!=='retryPickup'||!route(a)||!open(t)||!validTask(t))throw Error('任务状态已变化，请刷新。');
    if([...this.active.values()].some(x=>x.job.id===t.id))throw Error('任务正在处理或停止中，请稍候。');
    const stamp=this.permit(route(a),{taskId:t.id});
    if(input.revision!==undefined&&input.revision!==(existing?.tuningRevision||0))throw Error('AI 设置已变化，请重新打开任务。');
    const tuning=forProject(Object.hasOwn(input,'tuning')?input.tuning:existing?.tuning,[route(a)]);
    if(!existing){
      if(t.status!=='assigned')throw Error('只能启动仍未认领的任务。');
      this.enroll(ctx,t,a,{launch:true,stamp,tuning});
    }else{
      const returned=t.status==='rework'&&existing.state==='delivered'&&!existing.resume;
      if(!matches(existing,t)||existing.name!==a.name||existing.driver!==route(a)||
        (!returned&&!['failed','stopped','waiting'].includes(existing.state)))throw Error('任务状态已变化，请刷新。');
      ctx.permits.add(t.id);
      this.update(ctx,existing,{state:'queued',armed:false,resume:true,error:null,chain:0,stamp,tuning,
        tuningRevision:(existing.tuningRevision||0)+(isDeepStrictEqual(tuning,existing.tuning)?0:1)});
      this.wake(0);
    }
    return {queued:true};
  }
  stop(ctx,j){
    const entry=this.active.get(j.driver);
    if(entry?.job===j)entry.controller.abort();
    ctx.permits.delete(j.id);
    this.update(ctx,j,{state:'stopped',resume:false,error:null});
  }
  async scan(ctx){
    if(this.context!==ctx||ctx.scanning||ctx.problem)return;
    if(!ctx.arms.size&&![...ctx.jobs.values()].some(j=>!['closed','stopped','failed'].includes(j.state))){
      ctx.dirty=false;return;
    }
    ctx.scanning=true;ctx.dirty=false;
    try{
      const data=await this.hub.snapshot(ctx.cursor);
      if(ctx!==this.context)return;
      const people=new Map(data.agents.map(a=>[a.id,a]));
      const tasks=new Map(data.tasks.map(t=>[t.id,t]));
      const self=data.agents.find(a=>a.harness==='agentrelay-desktop'&&a.name==='桌面用户')?.id;
      for(const e of data.events){
        ctx.cursor=e.id;
        if(e.type==='task.assigned'){
          const t=tasks.get(e.payload.id);
          const owner=people.get(t?.to_agent),from=people.get(t?.from_agent);
          const arm=ctx.arms.get(t?.to_agent);
          if(arm&&automatic(arm.driver)){
            try{this.channels.require(arm.driver,arm.stamp).shift?.allows(null,t.id);}
            catch{ctx.arms.delete(t.to_agent);this.emit('changed');continue;}
          }
          if(arm&&e.id>arm.after&&(arm.remaining===null||arm.remaining>0)&&t?.status==='assigned'&&validTask(t)&&
             !ctx.jobs.has(t.id)&&route(owner)===arm.driver&&owner.name===arm.name&&
             ['opencode','codex','qwenwork','dsh'].includes(from?.harness?.toLowerCase())){
            if(arm.remaining!==null)arm.remaining--;
            this.enroll(ctx,t,owner,{armed:true,stamp:arm.stamp});
          }
        }
      }
      for(const job of ctx.jobs.values()){
        if(this.context!==ctx||ctx.problem)return;
        const t=tasks.get(job.id);
        if(!matches(job,t)||job.state==='closed')continue;
        const a=people.get(job.to);
        if(final(t)){
          const current=this.active.get(job.driver);
          if(current?.job===job)current.controller.abort();
          this.update(ctx,job,{state:'closed',resume:false,error:null});
          continue;
        }
        if(t.status==='delivered'){
          if(job.state!=='delivered')this.update(ctx,job,{state:'delivered',error:null});
          continue;
        }
        if(!job.resume||job.state==='running'||job.state==='failed')continue;
        if(!validTask(t)||!open(t)||route(a)!==job.driver||a.name!==job.name){
          this.update(ctx,job,{state:'failed',error:'changed'});continue;
        }
        if((job.state==='waiting'&&this.hasReply(t,job,self,data.events))||
           (job.state==='delivered'&&t.status==='rework')){
          this.update(ctx,job,{state:'queued',error:null});
        }
        if(job.state!=='queued'||this.active.has(job.driver)||this.reserved.has(job.driver)||(this.checking&&job.driver==='opencode'))continue;
        if(job.chain>=5){this.update(ctx,job,{state:'failed',error:'limit'});continue;}
        // An outside client may have claimed an assignment while it waited.
        if(!job.round && t.status!=='assigned'){
          this.update(ctx,job,{state:'stopped',resume:false});continue;
        }
        this.start(ctx,job,t,self);
      }
    }finally{
      ctx.scanning=false;
      if(ctx===this.context&&ctx.dirty)this.wake();
    }
  }
  hasReply(t,job,self,events) {
    const latest=t.memory?.latest;
    return (latest?.id>job.lastRead&&isNote(latest,t,self))||
      events.some(e=>e.id>job.lastRead&&e.type==='memory.added'&&e.payload.task_id===t.id&&isNote(e.payload,t,self));
  }
  start(ctx,job,t,self){
    const policy=allocation({driver:job.driver,mode:this.channels.get(job.driver)?.mode,task:t,round:job.round+1,job});
    if(!this.update(ctx,job,{state:'running',round:job.round+1,chain:job.chain+1,error:null,
      session:null,model:null,allocation:policy,lastRead:0,marker:t.memory?.latest?.id||0}))return;
    const entry={ctx,job,controller:new AbortController()};
    this.active.set(job.driver,entry);
    entry.promise=this.run(entry,t,self).catch(()=>{
      if(this.context===ctx&&job.state==='running')this.update(ctx,job,{state:'failed',error:'unknown'});
    }).finally(()=>{
      if(this.active.get(job.driver)===entry)this.active.delete(job.driver);
      this.wake();
    });
  }
  async run({ctx,job,controller},task,self){
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(this.timeout)]);
    const guard=()=>{
      if(signal.aborted||this.context!==ctx||job.state!=='running'||ctx.problem)throw Error('cancelled');
    };
    const opened=({session,model})=>{
      guard();
      if(!/^[\w-]{5,120}$/.test(session))throw Error('protocol');
      this.update(ctx,job,{session,model:typeof model==='string'?model.slice(0,90):''});
    };
    const allowLaunch=ctx.permits.delete(job.id);
    const call=taskTools({task,request:ctx.request,guard,onRead:id=>{job.lastRead=id;}});
    let error;
    try{
      const policy=job.allocation;
      if(job.driver==='dsh'&&policy.manualModel&&this.channels.get('dsh')?.mode!=='native')throw Error('model-choice');
      await this.drivers[job.driver]({task,call,signal,opened,allowLaunch,round:job.round,home:this.home,stamp:job.stamp,
        allocation:policy,effort:policy.effort,
        runtime:this.runtime,folder:join(this.profile,'isolated'),executable:job.driver==='opencode'?this.executable:undefined});
    }catch(e){error=Object.hasOwn(errors,e.message)?e.message:'unknown';}
    // A client may resolve normally after acknowledging an abort.
    if(signal.aborted)error='timeout';
    if(this.context!==ctx||job.state!=='running'||controller.signal.aborted)return;
    const history=await ctx.request('tasks/'+job.id+'/memory?limit=50');
    if(this.context!==ctx||job.state!=='running'||controller.signal.aborted)return;
    const current={...history.task,memory:history.memory};
    if(!matches(job,current))error='changed';
    else if(current.status==='delivered')return this.update(ctx,job,{state:'delivered',error:null});
    else if(final(current))return this.update(ctx,job,{state:'closed',resume:false,error:null});
    else if(!error&&job.lastRead&&history.entries.some(e=>e.id>job.lastRead&&isNote(e,current,self))){
      return this.update(ctx,job,{state:'queued'});
    }else if(!error&&current.status==='rework'&&history.entries.some(e=>e.status==='rework'&&e.id>job.lastRead)){
      return this.update(ctx,job,{state:'queued'});
    }else if(!error&&history.entries.some(e=>e.id>job.marker&&e.agent_id===job.to&&['progress','blocker'].includes(e.kind))){
      return this.update(ctx,job,{state:'waiting'});
    }
    this.update(ctx,job,{state:'failed',error:error||'incomplete'});
  }
}
module.exports={Pickup,errors,route};
