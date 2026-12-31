'use strict';
const {EventEmitter}=require('node:events');
const {join}=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {errors}=require('../dispatch/queue.cjs');
const {discover,catalogue,settings}=require('./roster.cjs');
const {runLocal}=require('./local.cjs');
const {load,summary,now,running}=require('./store.cjs');
const {verifyExport,inspectExport,exportProduct}=require('./product.cjs');
const {destinations,localParent}=require('./destinations.cjs');
const {checkProduct,CHECK_REVISION}=require('./acceptance.cjs');
const {randomUUID}=require('node:crypto');
const {pipeline}=require('./pipeline.cjs');
const proConsent=require('./pro-consent.cjs');
const {automatic}=require('../dispatch/channels.cjs');
const workspace=require('./workspace.cjs');
const privacy=require('./privacy.cjs');
const templates=require('./templates.cjs');
const questions=require('./questions.cjs');
const {usage,checkBudget,adjust}=require('./usage.cjs');
const {allocation}=require('./limits.cjs');
const {meter}=require('./fees.cjs');
const {operations,configure,needsLocal}=require('./configure.cjs');
const {pause:choicePause}=require('./tuning.cjs');

const messages={...errors,
  'local-unavailable':'选中的本地模型未启动，请检查本地服务和模型名称后再继续。',
  'local-length':'这轮资料超出了本地模型的处理上限。请缩短需求或减少一次生成的内容。',
  'local-truncated':'本地模型没有写完，未交付。请减少一次生成的内容，再继续。',
  'local-output':'本地模型没有给出完整内容。请检查它是否支持结构化回答，或选其他负责人新建项目。',
  'no-decision':'负责人本轮没有提交完整决定。已保留现有结果，可以继续。',
  'print':'内容已通过，PDF 打印尚未完成。可重新保存一份，无需再次调用 AI。',
  'office':'文档或表格无法读回。请检查交付记录，重新保存一份。',
  'export':'内容已通过，文件还没保存好。检查可用空间或目录权限，再点「重新保存一份」。原文件会保留，无需再调用 AI。',
  'changed':'刚收到新记录，或任务状态已变化。为避免误验收，请核对记录后继续。',
  'exhausted':'已达到本轮处理上限。请查看修改意见后再继续。',
  'declined':'该分工已被拒绝。请核对任务要求后新建项目。',
  'storage':'项目记录无法保存。请检查存储空间和权限后重新连接工作区。',
  'interrupted':'连接中断，已保留进度。继续前会核对已完成的内容。'
};
const textFor=e=>Object.hasOwn(messages,e?.message)?messages[e.message]:messages.unknown;
const stages={plan:'拆分需求',worker:'处理任务',review:'检查交付',merge:'整合成果',final:'总验收'};
const {Materials,actions}=require('./materials.cjs');
const {Line,prepareProject}=require('./schedule.cjs');

// Only desktop IPC starts a run. Neither the Hub event stream nor a model's
// answer can create a new project, add a provider, or change the destination.
class Team extends EventEmitter{
  constructor({hub,pickup,profile=pickup.profile,output=join(profile,'成果'),detect=discover,
    timeout=240000,drivers={},renderPdf}){
    super();
    Object.assign(this,{hub,pickup,profile,output,detect,timeout});
    this.defaultOutput=output;
    this.renderPdf=renderPdf;
    this.drivers={...pickup.drivers,ollama:runLocal,lmstudio:runLocal,...drivers};
    this.line=new Line(this);
    this.active=null;this.ctx=null;this.starting=false;this.catalog=[];
    this.status=s=>s.phase==='ready'?this.attach():this.detach();
    hub.on('status',this.status);
    if(hub.phase==='ready')this.attach();
  }
  attach(){
    this.detach();
    try{
      const request=this.hub.connection(),dir=this.hub.config.dir;
      this.ctx={...load(this.profile,dir),materials:new Materials(),request,serial:this.hub.serial,dest:destinations(this.profile,dir)};
      this.output=this.ctx.local?join(dir,'成果'):this.defaultOutput;
    }
    catch{this.ctx=null;}
    this.emit('changed');
  }
  detach(intentional=false){
    this.line.clear();
    if(this.active){
      if(intentional)this.pause(this.active,'退出前已暂停。已完成的工作保留，点击继续后才会再发送。');
      else this.pause(this.active,'连接已断开。恢复连接后可以从上次进度继续。','connection');
    }
    this.ctx?.close();
    this.ctx=null;
  }
  async close(){
    this.hub.off('status',this.status);
    this.detach(true);
    await this.active?.promise;
  }
  require(){
    if(!this.ctx||this.ctx.broken)throw Error(messages.storage);
    return this.ctx;
  }
  async refresh(){
    const ctx=this.require();
    if(!ctx.refreshing)ctx.refreshing=Promise.all([this.detect(this.pickup),ctx.request('agents')])
      .then(([value,agents])=>catalogue(value,{agents,jobs:ctx.jobs.values()}))
      .finally(()=>{ctx.refreshing=null;});
    const catalog=await ctx.refreshing;
    if(ctx!==this.ctx)throw Error(messages.changed);
    this.catalog=catalog;
    return {catalog,prefs:settings(catalog,ctx.prefs)};
  }
  decorate(data,{project,overview}={}){
    const ctx=this.ctx;
    if(ctx&&Array.isArray(data.tasks))ctx.completed(data.tasks);
    const channels=data.auto?.channels||this.pickup.channels?.status();
    const projects=ctx?[...ctx.jobs.values()].sort((a,b)=>b.updated.localeCompare(a.updated)).map(job=>overview&&job.id!==project?overview(job):({
      ...(overview&&[job.root,...job.steps].some(s=>s.passes>0)?{proof:ctx.evidence(job.id)}:{}),...summary(job),proPending:proConsent.required(job),uncappedNeeded:proConsent.pending(job),usage:usage(job,channels),adjusted:!!job.initialPlan,supplements:ctx.supplements(job),
      location:job.stage==='done'||job.root.phase==='verified'?ctx.dest.folder(job,this.output):undefined
    })):[];
    return {...data,team:{projects,summaryCount:ctx?.prefs?.digests?.length||0,busy:this.active?.job.id,channels:data.auto?.channels,problem:!ctx||ctx.broken?messages.storage:
      data.teamVersion!==2?'当前服务版本较早，请升级本机服务后再使用自动分工。':ctx.problem}};
  }
  folder(id){
    const j=this.require().jobs.get(id);
    if(j?.stage!=='done')throw Error('验收通过后才能打开成果目录。');
    try{return verifyExport(this.ctx.dest.resolve(j,this.output),j);}
    catch{throw Error('原文件已移动或内容有变化。可以重新保存一份，原文件会保留。');}
  }
  inspect(job){
    if(!job?.product||job.stage==='ended'||!job.root.id||!(job.stage==='done'||job.root.phase==='verified'))throw Error('请先完成总验收。');
    const {dest}=this.require();
    try{return inspectExport(dest.resolve(job,this.output),job);}
    catch(e){
      return {folder:dest.folder(job,this.output),ok:false,files:job.product.files.map(f=>({
        name:f.name,status:e.code==='ENOENT'?'missing':'unsafe'
      }))};
    }
  }
  async saveAs(id,parent){
    const ctx=this.require();
    try{parent=localParent(parent);}catch{throw Error('请选择存在且可以访问的本机文件夹，请避开快捷方式或链接。');}
    return this.saveCopy(ctx,ctx.jobs.get(id),parent);
  }
  async saveCopy(ctx,job,parent){
    if(!job?.product||!job.root.id||!['done','failed','paused'].includes(job.stage))throw Error('请先完成总验收。');
    if(this.saving||this.active?.job===job||this.starting)throw Error('项目正在处理中，请稍后再试。');
    this.saving=true;
    try{return await this.recoverFiles(ctx,job,parent);}finally{this.saving=false;this.line.kick();}
  }
  async recoverFiles(ctx,job,parent){
    const root=(await ctx.request('tasks/'+job.root.id+'/memory?limit=1')).task;
    if(root.status!=='verified'||root.team?.id!==job.id||root.team.slot!==0||root.created_at!==job.root.created||
      root.result?.summary!==job.product.summary||ctx!==this.ctx)throw Error('请先核对项目总记录。');
    // Earlier verified projects retain their original criteria when saving a copy.
    if(job.criteria && !checkProduct(job,job.product,{legacy:!job.checks?.revision||job.checks.revision<4,saved:job.checks?.revision<CHECK_REVISION}).ok)throw Error('内容已发生变化，请先核对项目记录。');
    const updated=job.updated;
    const check=()=>{if(this.ctx!==ctx||job.updated!==updated||ctx.jobs.get(job.id)!==job)throw Error(messages.changed);};
    await require('./office.cjs').prepare(job,check,()=>{},this.renderPdf);
    check();
    const copyId=randomUUID().replaceAll('-','').slice(0,12);
    try{
      const copy={...job,copyId};
      exportProduct(parent?localParent(parent):this.output,copy);
      if(parent)ctx.dest.remember(copy,parent);
    }catch{throw Error(messages.export);}
    if(job.stage==='done')job.savedCopies=[{copyId:job.copyId||'',at:job.saved?.at||job.updated},...(job.savedCopies||[])].slice(0,12);
    job.copyId=copyId;job.stage='done';job.saved={at:now(),count:job.product.files.length};
    job.message='已另存并核对 '+job.saved.count+' 个文件，原文件保留。';
    job.events.push({ts:now(),text:job.message,slot:0});
    this.save(ctx,job);return {id:job.id};
  }
  save(ctx,j){
    if(ctx!==this.ctx||ctx.broken)throw Error('interrupted');
    const stamp=now();
    j.updated=j.updated>=stamp&&Number.isFinite(Date.parse(j.updated))?new Date(Date.parse(j.updated)+1).toISOString():stamp;
    try{ctx.save(j);}
    catch{ctx.broken=true;this.active?.controller.abort();this.emit('changed');throw Error('storage');}
    this.emit('changed');
  }
  pause(run,message,hold='parked'){
    const {ctx,job,controller}=run;
    controller.abort();
    if(ctx!==this.ctx||!running(job))return;
    job.stage='paused';job.hold=hold;job.message=message;
    for(const t of job.turns)if(!t.end){t.end=now();t.state='interrupted';}
    try{this.save(ctx,job);}catch{}
  }
  openMaterial(file){return this.require().materials.open(file);}
  async act(action,fields={},restart){
    const ctx=this.require();
    if(action==='catalog')return this.refresh();
    if(action==='costExample')return require('./fees.cjs').example(fields);
    if(action==='previewLimits'){
      if(typeof fields.brief!=='string'||fields.brief.length>20000)throw Error('需求过长，暂时无法预览预算。');
      return require('./money-rules.cjs').overview({brief:fields.brief});
    }
    const existing=ctx.jobs.get(fields.id);
    if(templates.actions.includes(action))return templates.act(ctx,action,fields);
    if(privacy.actions.includes(action))return privacy.act(this,ctx,existing,action,fields);
    if(action==='reviewFile')return require('./preview.cjs').inspect(this,ctx,existing,fields);
    if(action==='search')return workspace.search(ctx.jobs,fields);
    if(operations.includes(action))return configure(this,ctx,existing,action,fields);
    if(this.restarting&&this.restarting!==restart)throw Error('正在按新设置重新开始，请稍后再试。');
    if(['end','reopen'].includes(action))return workspace.finish(this,ctx,existing,action,fields);
    if(actions.includes(action))return ctx.materials.act(this,ctx,existing,action,fields);
    if(['archive','cancel','setLimit'].includes(action))return this.line.edit(ctx,existing,action,fields);
    if(action==='correctOutput'||action==='recheckOriginal'){
      const j=existing,original=action==='recheckOriginal';
      if(this.active||this.starting||this.saving||!j?.product||j.updated!==fields.updated||j.checks?.ok!==false||
        !['failed','paused'].includes(j.stage)||j.question||(!original&&!require('../ui/requests.js').correctionAllowed(j.changes))||!j.root.id||!j.root.delivery)throw Error('项目已变化，请重新核对。');
      const intent=require('../ui/requests.js');
      const permitted=intent.inferred(require('./carry.cjs').request(j),j.requirements?.names,(j.sources||[]).map(x=>x.name)).map(x=>x.key);
      // Apply edits only to automatically detected deliverables. Never
      // accept replacement field, amount or per-file rules from this dialog.
      const candidate={...j,requirements:{...j.requirements}};
      if(!original){
        const ignored=fields.ignoredFiles;
        if(!Array.isArray(ignored)||ignored.some(key=>!permitted.includes(key)))throw Error('只能移除从原文推测的交付项。');
        candidate.ignoredFiles=[...new Set(ignored)];
        const edits=intent.countEdits(fields.fileCounts??j.requirements?.fileCounts);
        const changed=JSON.stringify(edits)!==JSON.stringify(j.requirements?.fileCounts||{})||
          JSON.stringify(candidate.ignoredFiles)!==JSON.stringify(j.ignoredFiles||[]);
        if(!changed)throw Error('请修改需要的格式或份数，再在本机重检。');
        if(Object.keys(edits).length)candidate.requirements.fileCounts=edits;else delete candidate.requirements.fileCounts;
      }
      require('./money-rules.cjs').verifyLimits(candidate);
      const checks=checkProduct(candidate);
      if(!checks.ok)throw Error('还不能交付。'+checks.errors.slice(0,2).join('。'));
      const criteria=require('./acceptance.cjs').contract(candidate);
      j.requirements=candidate.requirements;j.ignoredFiles=candidate.ignoredFiles;j.criteria=criteria;j.checks=checks;
      j.reuseDelivery=true;delete j.audit;delete j.shorten;
      const direct=j.mode==='direct';
      j.message=direct?'已重新核对，正在保存。':'本机已重新核对。请确认后继续原定的 AI 复核。';
      j.stage=direct?'working':'paused';
      j.events.push({ts:now(),text:(original?'按原始要求和历次变更复查原稿。':'已确认交付清单和份数，复用本轮原稿。')+j.message,slot:0});
      this.save(ctx,j);
      if(direct){this.begin(ctx,j,{},false,true);await this.active.promise;}
      return {id:j.id};
    }
    if(action==='checkFiles')return require('./preview.cjs').changeSummary(this,existing,this.inspect(existing));
    if(action==='saveCopy')return this.saveCopy(ctx,existing);
    if(action==='pause'){
      if(!existing||existing!==this.active?.job)throw Error('这个项目已经停下来了。');
      this.pause(this.active,'已暂停，保留完成的部分。点击继续就能接着做。');return {id:existing.id};
    }
    const creating=['start','draft','enqueue'].includes(action);
    if(!creating&&!['resume','preferences','adjust'].includes(action))throw Error('未知项目操作。');
    if(this.starting||this.saving||((this.active||this.line.waiting.size&&!restart)&&!['preferences','draft','enqueue'].includes(action)))throw Error('还有一个项目正在运行或保存中，请稍后再试。');
    this.starting=true;
    try{
      const {catalog,prefs}=await this.refresh();
      if(action==='adjust'){
        adjust(existing,fields,catalog);
        existing.events.push({ts:now(),text:existing.message,slot:0});
        this.save(ctx,existing);
        return {id:existing.id};
      }
      const choice=action==='resume'?existing:fields.leader?fields:prefs;
      if(!choice)throw Error('找不到这个项目。');
      const blank=action==='draft'&&fields.unassigned===true;
      const options=action==='resume'?null:blank?{leader:'',members:[],reviewer:'',models:{}}:
        action==='draft'&&fields.assignment?require('./roster.cjs').draftSettings(catalog,choice):settings(catalog,choice,true);
      if(action==='draft'){
        const draft=prepareProject(ctx,fields,options,true);
        draft.stage='draft';draft.message='已存为草稿，尚未发送。';
        ctx.jobs.set(draft.id,draft);this.save(ctx,draft);return {id:draft.id};
      }
      if(action==='resume'&&existing.reviewer&&existing.reviewer!==existing.leader&&
        existing.root.phase!=='verified'&&!needsLocal(existing,existing.reviewer,catalog,'final'))
        throw Error('指定的复核工具当前不可用。请先重新连接它，原来的分工与成果仍然保留。');
      if(action==='resume'&&(existing.strictTeam||existing.assignment)&&existing.root.phase!=='verified'){
        const missing=existing.members.find(id=>
          (id===existing.leader||!existing.plan||existing.steps.some(s=>s.owner===id&&s.phase!=='verified'))&&
          !needsLocal(existing,id,catalog,id===existing.leader?(existing.plan||existing.mode==='direct'?'merge':'plan'):
            id===existing.reviewer&&!existing.steps.some(s=>s.owner===id&&s.phase!=='verified')?'final':'worker'));
        if(missing)throw Error('指定成员 '+(catalog.find(c=>c.id===missing)?.name||missing)+' 暂不可用。请先重新连接，再继续原分工。');
      }
      if(action==='preferences'){
        ctx.preferences(options);return options;
      }
      const state=await (this.hub.feed?this.hub.feed():this.hub.snapshot(Number.MAX_SAFE_INTEGER));
      if(ctx!==this.ctx)throw Error(messages.changed);
      if(state.teamVersion!==2)throw Error('请先升级本机服务。');
      // Bind this run to the current consent. A reconnect cannot silently
      // redirect documents to another account or another personal chat.
      const stamps={};
      for(const driver of (options||existing).members){
        if(!automatic(driver))continue;
        const needed=creating||driver===existing.leader||driver===existing.reviewer||
          !existing.plan||existing.steps.some(s=>s.owner===driver&&s.phase!=='verified');
        if(needed)stamps[driver]=this.pickup.permit(driver,{project:true});
        if(restart&&needed&&stamps[driver]!==restart.stamps[driver])throw Error('原来的连接已变化，请确认授权后再继续。');
      }
      let job,applyAnswers;
      if(creating){
        job=prepareProject(ctx,fields,options);
        proConsent.confirm(job,fields,{reset:true});
        if(job.mode!=='direct')ctx.preferences(options);
        if(action==='enqueue'){
          ctx.jobs.set(job.id,job);
          this.line.add(ctx,job,stamps);return {id:job.id};
        }
      }else{
        job=existing;
        if(!['paused','waiting','failed'].includes(job.stage))throw Error('该项目无需继续。');
        if(fields.shorten===true){
          if(job.audit?.mode!=='parts'||job.root.phase!=='reviewing'||job.question)throw Error('当前无需重新整合。');
        }
        if(fields.resumeAt&&fields.resumeAt!==job.updated)throw Error('项目设置已变化，请重新确认。');
        applyAnswers=questions.answers(job,fields);
        const replies=[fields.answer,...Object.values(fields.answers||{})];
        require('./rounds.cjs').checkReply(job,replies,fields.extend);
        const conflict=require('./fees.cjs').feeConflict(job,replies);
        if(conflict)throw Error(conflict.message);
        if(fields.extend!==undefined){
          const {from,to,updated}=fields.extend||{},remaining=usage(job,this.pickup.channels?.status());
          if(updated!==job.updated||from!==job.limit||!Number.isInteger(to)||to>120||
            !remaining.short||to!==from+remaining.short||remaining.shortages.length)
            throw Error('可用轮数或项目已变化，请核对后再继续。');
          const apply=applyAnswers;
          applyAnswers=()=>{
            apply();job.limit=to;require('./rounds.cjs').reviewed(job);
            job.events.push({ts:now(),slot:0,text:'已确认项目上限从 '+from+' 轮增加至 '+to+' 轮，金额上限和工具授权保持不变。'});
          };
        }
        proConsent.confirm(job,fields);
      }
      try{
        this.pickup.channels?.reserveProject(job.id,stamps);
        if(creating)ctx.jobs.set(job.id,job);
        else{
          applyAnswers();
          require('./rounds.cjs').apply(job,{running:true});
          delete job.budgetHold;delete job.hold;
          if(fields.shorten===true)job.shorten=true;
          job.stage=job.plan?'working':'planning';
        }
        job.message=job.plan?'正在核对上次的进度…':'负责人正在阅读你的需求…';
        this.save(ctx,job);
      }catch(e){
        this.pickup.channels?.finish(job.id);
        throw Error(textFor(e));
      }
      this.begin(ctx,job,stamps,!!restart?.queued);
      return {id:job.id};
    }finally{this.starting=false;this.line.kick();}
  }
  begin(ctx,job,stamps,queued=false,localOnly=false){
    const run={ctx,job,queued,localOnly,controller:new AbortController(),turns:0,stamps};
    this.active=run;
    run.promise=this.run(run).finally(()=>{
      this.pickup.channels?.finish(job.id);
      if(this.active===run)this.active=null;
      this.emit('changed');this.line.kick();
    });
  }
  async run(run){
    const {job,ctx,controller}=run;
    const guard=()=>{
      if(controller.signal.aborted||this.ctx!==ctx||this.hub.serial!==ctx.serial||ctx.broken||!running(job))
        throw Error('interrupted');
    };
    const request=async (...args)=>{
      guard();const result=await ctx.request(...args);guard();return result;
    };
    const save=()=>{guard();this.save(ctx,job);};
    const log=(text,slot=0)=>{
      guard();job.events.push({ts:now(),text,slot});save();
    };
    const progress=(stage,message)=>{
      guard();job.stage=stage;job.message=message;save();
    };
    const invoke=opts=>{
      require('./rounds.cjs').apply(job,{running:true});
      require('./money-rules.cjs').verifyLimits(job,{ask:true});
      if(run.localOnly)throw Object.assign(Error('changed'),{pause:'要求已有新变化，本次只做本机检查。请确认后再继续。'});
      return this.invoke(run,opts,guard,save);
    };
    try{
      const budget=()=>{guard();checkBudget(job,this.pickup.channels?.status());};
      await pipeline({job,request,guard,save,log,progress,invoke,budget,supplements:ctx.supplements,output:this.output,renderPdf:this.renderPdf});
      guard();job.stage='done';
      const game=job.product.files.some(f=>/\.html$/i.test(f.name))&&/贪吃蛇|网页游戏|小游戏|游戏.{0,8}(?:运行|游玩|试玩)/.test(job.brief);
      const code=!!job.checks?.code;
      job.message=game?'游戏文件已保存，尚未试玩。请确认来源，在隔离环境中检查玩法。':
        code?'文件已保存。代码已做语法和本地引用静态检查；没有运行代码或测试。'+(job.checks?.notes?.length?'请查看还需确认的内容。':''):
        job.checks?.notes?.length?'已保存成果。请查看本机检查和还需确认的内容。':job.mode==='direct'?'已保存并核对交付清单。未另请 AI 复核，请确认内容。':'成果已保存。可查看已核对的条件和下一步。';
      this.save(ctx,job);
    }catch(e){
      if(ctx!==this.ctx||controller.signal.aborted||ctx.broken)return;
      controller.abort();
      if(e.waiting){job.stage='waiting';job.message=e.waiting;}
      else{job.stage=e.pause?'paused':'failed';job.message=e.pause||textFor(e);}
      job.hold=workspace.reason(e,job);
      if(['budget','model-choice'].includes(e.message))job.events.push({ts:now(),text:job.message,slot:0});
      try{this.save(ctx,job);}catch{}
    }
  }
  async invoke(run,{driver,role,slot=0,task,round=1,contextSize,tools},guard,save){
    const {job,controller}=run,p=this.pickup;
    guard();
    if(!job.members.includes(driver)||!Object.hasOwn(this.drivers,driver))throw Error('changed');
    if(job.limit!=null&&usage(job).used>=job.limit)
      throw Object.assign(Error('budget'),{pause:'已达到本项目 '+job.limit+' 轮上限。请核对用量后决定是否增加。'});
    if(++run.turns>40)throw Error('exhausted');
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(this.timeout)]);
    while(p.active.has(driver)||p.reserved.has(driver)||(driver==='opencode'&&p.checking)){
      try{await delay(180,null,{signal});}catch{throw Error('timeout');}
    }
    guard();
    if(job.limit!=null&&usage(job).used>=job.limit)
      throw Object.assign(Error('budget'),{pause:'已达到本项目轮数上限。请核对用量后再继续。'});
    proConsent.guardCost(job,driver);
    const mode=p.channels?.get?.(driver)?.mode;
    const policy=allocation({job,task,driver,role,slot,round,contextSize,mode});
    p.reserved.add(driver);
    const turn={driver,role,label:job.mode==='direct'?'直接做':stages[role],round,slot,at:now(),state:'running',allocation:policy};
    job.turns.push(turn);
    let live=true;
    const valid=()=>{guard();if(!live||signal.aborted)throw Error('timeout');};
    const basis=job.revision||0;
    // This check must be synchronous. A process can spend seconds logging
    // in after a role was prepared. Only a confirmed unsent turn is free.
    const beforeSend=()=>{
      valid();
      if(!job.root.id||turn.sentAt)return;
      let current;
      try{current=run.ctx.latestChange(job.id);}
      catch{throw Object.assign(Error('storage'),{unsent:true});}
      if(current!==basis)throw Object.assign(Error('changed'),{unsent:true});
    };
    const sent=()=>{
      if(!live||turn.end||turn.sentAt)return;
      turn.sentAt=now();
      // A transport can acknowledge from an event handler. Never let a
      // storage error escape that handler. save() stops the run on failure.
      try{save();}catch{}
    };
    const opened=({session,model})=>{
      valid();
      if(!/^[\w-]{5,120}$/.test(session))throw Error('protocol');
      Object.assign(turn,{session,model:typeof model==='string'?model.slice(0,180):''});save();
    };
    try{
      if(driver==='dsh'&&mode!=='native'&&policy.manualModel)
        throw choicePause('聊天接班无法指定 Harness 模型。请先重新连接原生 Harness 或选择自动模型。');
      if(driver==='dsh')proConsent.guard(job,policy);
      const fees=meter(job,turn,{mode,save,guard:valid});
      save();
      const suite=tools(valid);
      beforeSend();
      await this.drivers[driver]({driver,stamp:run.stamps[driver],project:job.id,model:policy.model||job.models[driver],role,task:task||{id:'task-'+job.id.slice(5,13)},
        signal,opened,sent,beforeSend,allowLaunch:!run.queued,round,home:p.home,runtime:p.runtime,folder:join(this.profile,'isolated'),
        executable:driver==='opencode'?p.executable:undefined,effort:policy.effort,allocation:policy,fees,...suite});
      valid();
      const result=suite.result?.();
      if(role!=='worker'&&!result)throw Error('no-decision');
      turn.state='completed';
      return result;
    }catch(e){
      if(!turn.end){
        turn.state='failed';
        if(e.unsent&&!turn.sentAt){
          turn.localStop=true;
          if(turn.fee?.used==null)delete turn.fee;
          if(e.message==='changed'){
            turn.state='interrupted';turn.superseded=true;
            job.events.push({ts:now(),slot,text:'要求已经更新，已撤回未发送的旧请求，不计入已用轮次。'});
          }
        }
        if(Object.hasOwn(messages,e.message)||['model-choice','budget'].includes(e.message))turn.code=e.message;
        if(!turn.sentAt&&['model-choice','budget','local-length','local-unavailable','channel-limit','channel-offline','turn-size','codex-login','codex-missing',
          'opencode-missing','opencode-running','free-missing','dsh-login','dsh-version','shift-scope','shift-offline'].includes(e.message))
          turn.localStop=true;
      }
      if(signal.aborted)throw Error('timeout');
      if((policy.manualModel||policy.manualEffort||policy.manualLimit)&&
        ['quota','dsh-model','dsh-quota','dsh-rate','free-missing','opencode-running','opencode-offline','opencode-missing',
          'codex-login','codex-missing','local-unavailable','local-output'].includes(e.message))
        throw choicePause(textFor(e)+' 已保留你指定的 AI 设置。请检查工具或修改设置后继续。');
      if(run.queued&&driver==='opencode'&&['opencode-offline','opencode-missing','opencode-running'].includes(e.message)){
        turn.localStop=!turn.sentAt;
        throw Object.assign(Error('queue-offline'),{pause:'OpenCode 未连接。为避免自动弹出窗口，已暂停。请连接后点击继续。'});
      }
      throw e;
    }finally{
      live=false;
      p.reserved.delete(driver);p.wake();
      if(!turn.end){turn.end=now();save();}
    }
  }
}
module.exports={Team};
