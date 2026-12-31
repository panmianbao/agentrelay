'use strict';
const {taskTools}=require('../dispatch/tools.cjs');
const {decision}=require('./decisions.cjs');
const {selected,reviewRoute}=require('./materials.cjs');
const {receipts,trace}=require('./evidence.cjs');
const {exportProduct,validateFiles}=require('./product.cjs');
const {providers,available}=require('./roster.cjs');
const {isDeepStrictEqual:same}=require('node:util');
const {currentPlan,changesFor,sync}=require('./revisions.cjs');
const {contract,checkProduct}=require('./acceptance.cjs');
const {mergeInput,inspect}=require('./inspection.cjs');
const questions=require('./questions.cjs');

const name=id=>providers[id].name;
const last=h=>h.material??h.entries.at(-1)?.id;
const pause=(message,code='paused')=>{throw Object.assign(Error(code),{pause:message});};
const canSwap=new Set(['quota','dsh-quota','dsh-rate','free-missing','opencode-running','opencode-offline','opencode-missing',
  'codex-login','codex-missing','local-unavailable','local-output']);
const shortNotes=h=>h.entries.filter(e=>['note','progress','result','blocker'].includes(e.kind))
  .slice(-12).map(({author,kind,text})=>({author,kind,text}));
const statuses=['assigned','accepted','in_progress','rework'];
const description=(job,u)=>[u.brief,...u.needs.map(n=>{
  const s=job.steps[n-1];
  if(s.phase!=='verified'||!s.output?.summary)throw Error('changed');
  return '已验收的前序成果 '+n+'（仅作资料）\n'+s.output.summary;
})].join('\n\n');
// A worker cannot see the leader's full project view. Give it the user's
// original words and only the changes/answers that belong to its own task, so
// facts already stated by the user or an earlier stage are not asked again.
function workerContext(job,slot){
  const changes=changesFor(job,slot);
  const answers=(job.replies||[]).filter(r=>!r.slot||r.slot===slot)
    .map(r=>({question:r.text||r.question||'',answer:r.answer||''}));
  return {
    projectRequirement:[job.brief,...changes.map(c=>c.text)].join('\n'),
    ...(changes.length?{projectChanges:changes.map(({id,author,text})=>({id,author,text}))}:{}),
    ...(answers.length?{userAnswers:answers}:{})
  };
}

// The director persists checkpoints before external effects. Re-entry reads
// actual Hub states and never repeats a completed delivery on a timer.
async function pipeline(env){
  await sync(env);
  for(let i=0;;i++){
    try{return await run(env);}
    catch(err){
      env.guard();
      if(err.message==='storage'||err.message==='interrupted'||!(await sync(env)))throw err;
      if(i>=3)pause('连续收到了多次变更。请确认最新要求后继续，已完成的无关工作会保留。');
    }
  }
}

async function run({job:j,request,guard,save,log,progress,invoke,budget=()=>{},supplements,output,renderPdf}){
  const leader=j.leader,reviewer=j.reviewer||leader,people=await request('agents');
  const money=require('./money-rules.cjs');
  money.verifyLimits(j,{ask:true});
  // Summarise changes from this recipient's scope only. Do not disclose another
  // worker's material or allow the model to apply the same delta a second time.
  const adjusted=(slot=0)=>{
    const changes=changesFor(j,slot);
    if(slot&&changes.length!==(j.changes||[]).length)return {};
    const entries=money.overview({...j,changes,replies:slot?j.replies.filter(x=>!x.slot||x.slot===slot):j.replies});
    const updates=entries.filter(x=>x.previous!==undefined).map(x=>x.text);
    return updates.length?{currentBudget:'已按先后顺序计算过变更，请直接采用以下结果，不再累加。'+updates.join('。')}:{};
  };
  if(questions.waiting(j,0))questions.checkpoint(j);
  j.criteria=contract(j);
  if(j.changes?.length)require('./revisions.cjs').refreshTitle(j);
  for(const scope of [j.criteria.itinerary,j.criteria.event]){
    if(scope?.question)questions.ask(j,{text:scope.question,slot:0});
  }
  if(questions.waiting(j,0))questions.checkpoint(j);
  const replies=()=>supplements?supplements(j):j.replies.map(({text,answer,slot})=>({question:text,answer,slot}));
  const direct=j.mode==='direct';
  const protectShared=require('./shared-guard.cjs').protectShared(j);
  function assumptions(){
    const input=require('./money-rules.cjs').entries(j).map(e=>e.text).join('\n');
    const plan=require('../ui/preflight.js').inspect(input,j.criteria,j.ignoredFiles);
    return plan.trip&&plan.assumptions.length?{workingAssumptions:'以下是开始前提示的暂用条件。优先采用用户后续明确给出的信息。仅在对应条件缺失时采用，并在成品标明估算范围。'+plan.assumptions.join('。')}:{};
  }
  const base=(slot=0)=>({...assumptions(),...adjusted(slot),...(direct?{mode:'direct'}:{}),requirement:require('./carry.cjs').request(j),supplements:replies(),criteria:j.criteria,
    changes:changesFor(j,slot).map(({id,slot,author,text,affects})=>({id,slot,author,text,affects}))});
  const decisions=async(role,data,step,slot=0)=>{
    const round=role==='plan'?1:step.round||1;
    const driver=role==='final'?reviewer:leader;
    if(role==='plan')data={...data,...selected(j,driver,true),...(j.strictTeam?{requiredTools:j.members}:{}),...(j.assignment?{requestedRoles:j.assignment}:{})};
    const answer=await invoke({driver,role,slot,round,contextSize:JSON.stringify(data).length,task:step?.id?{id:step.id}:undefined,
      tools:valid=>decision(role,data,valid,protectShared)});
    if(answer.question){
      questions.ask(j,{text:answer.question,slot:0});
      questions.checkpoint(j);
    }
    return answer;
  };
  if(!j.plan&&direct){
    j.plan={title:require('./workspace.cjs').shortTitle(j.brief),goal:'按需求直接交付，本机只检查文件和指定条件。',units:[]};
    log(name(leader)+' 直接处理，不拆分任务。');
  }
  if(!j.plan){
    progress('planning',name(leader)+' 正在拆分需求，决定每一项交给谁。');
    const plan=await decisions('plan',{...base(),available:available(j),leader});
    guard();
    j.plan=plan;
    j.steps=plan.units.map(u=>({owner:u.owner,phase:'queued',generation:0,round:0,passes:0}));
    log(name(leader)+' 制定了 '+j.steps.length+' 项分工。');
  }
  try{
    if(j.assignment){
      const rules=require('../ui/work-intent.js');
      try{rules.validate(j.assignment,j);rules.verifyPlan(j.plan,j.assignment);}
      catch(e){pause(e.message+' 尚未派发，请核对指定分工。');}
    }
    reviewRoute(j);
    if(j.strictTeam&&j.members.some(id=>id!==leader&&id!==reviewer&&!j.steps.some(s=>s.owner===id)))
      pause('计划遗漏了指定工具，请调整成员分工后继续。');
  }catch(e){
    if(!j.root.id&&e.pause)j.budgetHold=true;
    throw e;
  }
  if(j.planOnly&&!j.root.id){
    delete j.planOnly;
    j.budgetHold=true;
    pause('分工计划已生成，按你的选择停在这里。还未派发任务。请核对项目剩余轮数和费用后再决定是否执行。','plan-stop');
  }
  const plan=currentPlan(j),root=j.root;
  // Before assigning anything, compare the actual plan with each connection.
  // Existing projects first reconcile durable task states below.
  if(!root.id)budget();
  async function register(label,harness){
    const old=people.find(p=>p.name===label);
    if(old&&old.harness!==harness)throw Error('changed');
    if(old)return old.id;
    const a=await request('agents/register',{name:label,harness,workdir:'AgentRelay'});
    if(a.name!==label||a.harness!==harness)throw Error('changed');
    people.push(a);return a.id;
  }
  const lead=await register(name(leader)+' · 负责人','agentrelay-lead');
  const judge=await register(direct?'本机 · 文件核对':name(reviewer)+' · 总验收','agentrelay-review');
  const actors={};
  for(const id of j.members)if(id===leader||j.steps.some(s=>s.owner===id)){
    actors[id]=await register(name(id)+' · 分工执行','agentrelay-worker');
  }
  const expected=(s,slot)=>({from:slot?lead:judge,to:slot?actors[s.owner]:lead,
    title:slot?plan.units[slot-1].title:plan.title,
    description:slot?description(j,plan.units[slot-1]):j.brief,
    // The root is the original request. Its changes live in the project journal.
    deliverable:slot?plan.units[slot-1].acceptance:j.plan.goal,files:[],
    team:{id:j.id,slot,generation:s.generation},revision:j.revision||0});
  const history=async(s,slot)=>{
    const h=await request('tasks/'+s.id+'/memory?limit=50');
    if(h.revision!==(j.revision||0))throw Error('changed');
    const t=h.task,e=expected(s,slot);
    if(t.id!==s.id||t.from_agent!==e.from||t.to_agent!==e.to||!same(t.team,e.team)||t.files?.length||
       t.title!==e.title||t.description!==e.description||t.deliverable!==e.deliverable||
       (s.created&&s.created!==t.created_at))throw Error('changed');
    return h;
  };
  async function bind(s,slot){
    if(!s.id){
      const t=await request('tasks',expected(s,slot));
      s.id=t.id;s.created=t.created_at;save();
    }
    let h=await history(s,slot);
    if(h.task.status==='expired'){
      if(s.generation>=99)throw Error('exhausted');
      s.generation++;delete s.id;delete s.created;save();
      log('未认领的任务已经过期，保留旧记录并重新派发。',slot);
      return bind(s,slot);
    }
    if(h.task.status==='rejected')throw Error('declined');
    for(const reply of j.replies.filter(r=>r.slot===slot&&!r.saved)){
      await request('tasks/'+s.id+'/memory',{agent:slot?lead:judge,kind:'note',
        text:reply.answer,request_id:reply.id});
      reply.saved=true;save();h=await history(s,slot);
    }
    return h;
  }
  // An optimistic check inside SQLite, in addition to the preflight above,
  // rejects a decision invalidated even in the final network round trip.
  async function move(s,slot,h,to,agent,more={}){
    try{
      await request('tasks/'+s.id+'/transition',{agent,to,expected_material:last(h),expected_revision:j.revision||0,...more});
    }catch{
      guard();
      const fresh=await history(s,slot);
      if(last(fresh)===last(h))throw Error('changed');
      if(fresh.task.status!==to)throw Error('changed');
    }
    return history(s,slot);
  }
  let master=await bind(root,0);
  if(master.task.status==='assigned')master=await move(root,0,master,'accepted',lead);
  if(master.task.status==='accepted')master=await move(root,0,master,'in_progress',lead);
  if(root.changed){
    if(master.task.status==='delivered')master=await move(root,0,master,'rework',judge,
      {reason:'收到新的要求，原稿仅供回看。按最新要求重新整合。'});
    if(master.task.status==='rework')master=await move(root,0,master,'in_progress',lead);
    if(master.task.status!=='in_progress')throw Error('changed');
    delete root.changed;save();
  }
  if(!root.noted){
    const text=direct?'由 '+name(leader)+' 直接处理，本机检查交付格式，不另请 AI 复核。':plan.units.map((u,i)=>(i+1)+' · '+name(u.owner)+'｜'+u.title+'\n'+u.why).join('\n\n');
    await request('tasks/'+root.id+'/memory',{agent:lead,kind:'note',text:text.slice(0,2000),request_id:'plan-'+j.id});
    root.noted=true;save();
  }
  function rememberReview(s,slot,h){
    const accepted=h.task.status==='verified',report=s.pending;
    if(!report||!same(report.result,h.task.result)||report.verdict!==(accepted?'pass':'rework')||
      (!accepted&&report.changes!==h.task.reason))throw Error('changed');
    s.review={verdict:report.verdict,report:report.report,changes:report.changes,...(direct?{local:true}:{})};
    delete s.pending;
    if(accepted){
      s.phase='verified';s.output=h.task.result;
      log(slot?'第 '+slot+' 项验收通过。':direct?'本机核对文件通过，未另请 AI 复核。':'整合后的作品通过总验收。',slot);
    }else{
      s.phase='rework';s.passes++;
      log((slot?'第 '+slot+' 项':'总验收')+'退回修改。'+report.changes,slot);
    }
  }
  async function review(s,slot,h){
    const final=!slot,unit=plan.units[slot-1];
    s.phase='reviewing';
    if(final){j.checks=checkProduct(j);save();}
    progress(final?'final':'reviewing',direct?'正在本机核对文件和交付条件。':final?name(reviewer)+' 正在重新核对全部文件和原始要求。':
      name(leader)+' 正在核对第 '+slot+' 项「'+unit.title+'」。');
    if(!h.task.result?.summary||!h.task.result.verification)throw Error('changed');
    const view=final?{...base(),...selected(j,reviewer),plan,approved,product:j.product,notes:shortNotes(h),previous:s.review,history:trace(h.entries)}:
      {...base(slot),...selected(j,leader,false,slot),scope:{...unit,owner:s.owner,brief:h.task.description},slot,
        delivery:h.task.result,records:shortNotes(h),history:trace(h.entries),previous:s.review,round:s.round};
    let r;
    if(final&&!j.checks.ok){
      r={verdict:'rework',report:'程序检查未通过。未交给 AI 放行。',changes:j.checks.errors.join('。').slice(0,1450)};
    }else if(final&&direct){
      r={verdict:'pass',report:'本机核对了保存内容与指定交付条件。未另请 AI 复核，请自行确认事实和文意。',changes:''};
    }else if(final&&j.shorten){
      r={verdict:'rework',report:'用户选择缩短后再整合。',changes:'保留要求和全部必备文件，删除冗余内容，尽量将总篇幅缩短一半后重新提交。'};
    }else if(final){
      r=await inspect({job:j,view,save,progress,review:data=>{budget();return decisions('final',data,s);},
        current:async()=>{
          const fresh=await history(s,slot);
          if(last(fresh)!==last(h)||fresh.task.status!=='delivered')throw Error('changed');
        }});
    }else r=await decisions('review',view,s,slot);
    guard();
    const now=await history(s,slot);
    if(last(now)!==last(h)||now.task.status!=='delivered')throw Error('changed');
    s.pending={...r,result:now.task.result};save();
    const passed=r.verdict==='pass';
    const after=await move(s,slot,now,passed?'verified':'rework',final?judge:lead,
      {reason:passed?r.report:r.changes});
    rememberReview(s,slot,after);
    if(final)delete j.shorten;
    await request('tasks/'+s.id+'/memory',{agent:final?judge:lead,kind:'note',
      text:(passed?'验收通过。':'需要修改。')+r.report,request_id:'review-'+last(now)});
  }
  async function worker(s,slot,h){
    const runAs=s.owner;
    const round=s.round+1;
    s.round=round;s.phase='running';s.progress='';
    log(name(runAs)+' 开始第 '+slot+' 项'+(round>1?'的第 '+round+' 轮。':'。'),slot);
    let failure;
    try{
      await invoke({driver:runAs,role:'worker',slot,task:h.task,round,
        contextSize:JSON.stringify([h.task,h.entries,selected(j,runAs,false,slot),workerContext(j,slot)]).length,tools:valid=>{
        const workerCall=taskTools({task:h.task,request,guard:valid});
        return {call:async(name,args)=>{
          protectShared(name,args);
          const value=await workerCall(name,args);
          valid();
          if(name==='read_task_memory'&&!args?.before)return {...value,...selected(j,runAs,false,slot),...adjusted(slot),...workerContext(j,slot)};
          if(name==='append_task_memory'){s.progress=args.text;save();}
          return value;
        }};
      }});
    }catch(e){failure=e;}
    guard();
    const fresh=await history(s,slot);
    if(fresh.task.status==='delivered'){
      s.phase='delivered';log(name(runAs)+' 交回了第 '+slot+' 项，等待负责人核对。',slot);return;
    }
    const blockers=fresh.entries.filter(e=>e.id>last(h)&&e.agent_id===h.task.to_agent&&e.kind==='blocker');
    if(blockers.length){
      for(const b of blockers)questions.ask(j,{text:b.text,slot});
      s.phase='waiting';save();return;
    }
    if(failure&&!j.assignment&&!j.strictTeam&&!j.sources?.some(f=>!f.revoked)&&canSwap.has(failure.message)&&runAs!==leader&&['assigned','rework'].includes(fresh.task.status)){
      const reason=name(runAs)+(['quota','dsh-quota'].includes(failure.message)?' 当前额度不足':
        failure.message==='dsh-rate'?' 暂时被限制请求频率':' 当前无法接单')+
        '，改由 '+name(leader)+' 单独处理。';
      await request('tasks/'+s.id+'/reroute',{agent:lead,previous:actors[runAs],to:actors[leader],
        reason,expected_last:last(fresh)});
      s.change=reason;s.owner=leader;s.phase='queued';log(reason,slot);return;
    }
    s.phase='paused';
    throw failure||Error('incomplete');
  }
  const startPasses=j.steps.map(s=>s.passes);
  // Run independent items on different clients together. Reviews are always
  // separate leader sessions, and dependent jobs receive approved inputs only.
  for(;;){
    const batch=[],seen=new Set();
    let pending=false,reviewed=false;
    for(let i=0;i<j.steps.length;i++){
      const s=j.steps[i],slot=i+1,u=plan.units[i];
      if(s.phase==='verified')continue;
      pending=true;
      if(questions.waiting(j,slot)||u.needs.some(n=>j.steps[n-1].phase!=='verified')||seen.has(s.owner))continue;
      const h=await bind(s,slot);
      if(h.task.status==='verified'||(h.task.status==='rework'&&s.pending)){
        rememberReview(s,slot,h);reviewed=true;break;
      }
      if(h.task.status==='delivered'){
        s.phase='delivered';budget();await review(s,slot,h);reviewed=true;break;
      }
      if(s.passes-startPasses[i]>=2)pause('第 '+slot+' 项已连续退回两次。请查看修改意见，再决定是否继续。');
      if(!statuses.includes(h.task.status))throw Error('changed');
      seen.add(s.owner);batch.push({s,slot,h});
    }
    if(!pending)break;
    if(reviewed)continue;
    if(!batch.length){questions.checkpoint(j);throw Error('changed');}
    budget();
    progress('working',batch.map(({s,slot})=>name(s.owner)+' 在做第 '+slot+' 项').join('，')+'。');
    const result=await Promise.allSettled(batch.map(({s,slot,h})=>worker(s,slot,h)));
    guard();
    const failed=result.find(r=>r.status==='rejected'&&r.reason?.message==='budget')||result.find(r=>r.status==='rejected');
    if(failed)throw failed.reason;
  }
  const approved=await receipts(j,history,request);
  const initial=root.passes;
  for(;;){
    master=await history(root,0);
    if(master.task.status==='verified'){
      if(root.phase!=='verified')rememberReview(root,0,master);
      if(!j.product||!same(master.task.result,root.output))throw Error('changed');
      break;
    }
    if(master.task.status==='rework'){
      if(root.pending)rememberReview(root,0,master);
      if(root.passes-initial>=2)pause(j.checks?.errors?.length?
        '两次整合都没满足交付要求。'+j.checks.errors.slice(0,3).join('。')+'。请核对具体要求后继续。':
        '整合成果已连续退回两次。请检查总验收意见后再继续。');
      master=await move(root,0,master,'in_progress',lead);
    }
    if(j.reuseDelivery&&master.task.status==='in_progress'&&j.product&&root.delivery&&checkProduct(j).ok){
      progress('merging','正用已有正文重新核对交付条件，无需重新生成。');
      master=await move(root,0,master,'delivered',lead,{result:root.delivery});
    }
    if(j.reuseDelivery){delete j.reuseDelivery;save();}
    if(master.task.status==='in_progress'){
      root.phase='merging';
      budget();
      root.round++;
      progress('merging',direct?name(leader)+' 正在按要求直接制作成果。':name(leader)+' 正在把已通过的 '+j.steps.length+' 项内容合成完整作品。');
      const product=await decisions('merge',mergeInput(leader,{...base(),...selected(j,leader),plan,approved,notes:shortNotes(master),
        previous:j.product,revision:root.review}),root);
      validateFiles(product.files);j.product=product;delete j.prints;delete j.officeFiles;
      delete j.saved;delete j.checks;delete j.audit;delete j.shorten;
      root.delivery={summary:product.summary,verification:product.verification,changed_files:product.files.map(f=>f.name)};
      save();
      master=await move(root,0,master,'delivered',lead,{result:root.delivery});
    }
    if(master.task.status!=='delivered'||!same(root.delivery,master.task.result)||!j.product)throw Error('changed');
    validateFiles(j.product.files);
    await review(root,0,master);
  }
  j.checks=checkProduct(j);
  if(!j.checks.ok)pause('本地复查发现交付条件未满足，已停止保存。'+j.checks.errors.join('。'));
  progress('exporting','内容已通过。正在保存文件并逐个读回核对。');
  await require('./office.cjs').prepare(j,guard,save,renderPdf);
  guard();
  try{exportProduct(output,j);}catch{throw Error('export');}
  j.saved={at:new Date().toISOString(),count:j.product.files.length};
  log('已保存并校验 '+j.product.files.length+' 个文件。');
}
module.exports={pipeline,workerContext};
