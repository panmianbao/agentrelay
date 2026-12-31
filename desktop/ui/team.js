'use strict';
// The setup form and the live view are separate. Incoming work never replaces
// a focused text area or re-enables a provider the user just turned off.
function createTeamBoard({modal,current,events,visible,sync,toast,problem,currentPage,openProject,onCatalog}){
  const stages={ended:['已结束','gray'],draft:['草稿','gray'],queued:['排队中','blue'],cancelled:['已取消','gray'],planning:['在做计划','blue'],working:['正在处理','blue'],reviewing:['正在检查','blue'],
    merging:['正在整合','blue'],final:['最后检查','blue'],exporting:['保存文件','blue'],
    done:['已完成','green'],failed:['需要关注','red'],paused:['已暂停','gold'],waiting:['等你补充','gold']};
  const phases={queued:'等待开始',running:'正在做',delivered:'等负责人检查',reviewing:'正在检查',
    verified:'已通过',waiting:'等你补充',rework:'退回修改',paused:'已暂停'};
  const holds={fee:['需调整费用','gold'],rounds:['需调整轮数','gold'],connection:['需检查连接','gold'],
    action:['需要处理','red'],parked:['暂时搁置','gray'],answer:['等我回答','gold']};
  const badge=j=>pill(...(j.stage==='done'?(j.checks?.notes?.length?['已保存 · 需确认','gold']:['文件已保存','green']):j.usage?.editable?['待确认分工','blue']:j.checks?.ok===false&&['paused','failed'].includes(j.stage)?['需修正交付','gold']:holds[j.attention]||stages[j.stage]||['等候','gray']));
  const label=TeamGuide.name;
  const source=()=>current()||{projects:[]};
  const pick=()=>source().projects.find(j=>j.id===selected);
  const chips=(count,items)=>items.map((it,i)=>'<span class="'+(count>i?'past':count===i?'here':'')+'"><i>'+
    (count>i?icon('check',13):i+1)+'</i>'+it+'</span>').join('');
  let selected='',newProject=false,brief='',loading=false,busy=false,options,catalog,epoch=0,last='';
  let channelKey='',tab='',expanded=false,requirements={},lastSetup='';
  let replies=new Map(),checksById=new Map();
  const links=()=>JSON.stringify([source().channels||{},source().busy||'',source().projects[0]?.updated]);
  const owner=()=>options?.leader;
  const reader=fileReader({pick,modal,epoch:()=>epoch,save:id=>act('team-saveCopy',id),
    showingBudget(j){
      const check=checksById.get(j.id);
      return check?.updated===j.updated&&check.files.some(f=>f.budget);
    },
    refreshFiles(j,status){
      if(pick()?.id!==j.id||pick().updated!==j.updated)return;
      checksById.set(j.id,{...status,updated:j.updated});
      last='';update();
    }});
  const qList=j=>j.questions?.length?j.questions:j.question?[{...j.question,id:'legacy',slots:[j.question.slot]}]:[];
  const qKey=(id,q)=>id+'|'+q;
  function refreshList(){
    const holder=document.querySelector('.crew-history');
    if(!holder)return;
    const scroll=holder.scrollTop,top=$('body').scrollTop;
    const template=document.createElement('template');
    template.innerHTML=history(source().projects);
    const next=template.content.firstElementChild;
    if(!next){holder.remove();return;}
    const filters=holder.querySelector('.history-filters');
    const input=$('project-search');
    if(filters&&input&&document.activeElement===input){
      // The original search input stays in the document. Recreating or
      // moving it cancels Chinese IME composition and selection ranges.
      holder.firstElementChild.replaceWith(next.firstElementChild);
      const nextFilters=next.querySelector('.history-filters');
      for(const select of nextFilters.querySelectorAll('select'))
        filters.querySelector('[data-filter="'+select.dataset.filter+'"]')?.replaceWith(select);
      while(filters.nextSibling)filters.nextSibling.remove();
      while(nextFilters.nextSibling)holder.append(nextFilters.nextSibling);
    }else holder.replaceChildren(...next.childNodes);
    holder.scrollTop=scroll;$('body').scrollTop=top;
  }
  function selectedFiles(input,state){
    if(!requirements.fileCounts&&!requirements.formats?.length&&!requirements.names?.trim()&&!state.ignoredFiles?.length&&!state.items.length&&!state.edition)return;
    const raw=DeliveryIntent.outputs(daily.carryText(input),state.items.map(f=>f.name));
    return DeliveryIntent.choices(raw,requirements.names,state.ignoredFiles,requirements.formats,requirements.fileCounts).current;
  }
  const daily=createDailyBoard({modal,toast,problem,selectedFiles,choice:()=>options,pick,source,show,sync,remember,epoch:()=>epoch,
    render:()=>{
      const host=$('team-brief')?.closest('.team-create');
      if(!host)return;
      lastSetup='';
      host.outerHTML=setup(currentPage()==='home');showOptions();daily.list();
    },
    refresh:refreshList,
    forget:(id,draft)=>{
      if(draft){brief='';requirements={};expanded=false;}
      for(const k of replies.keys())if(k.startsWith(id+'|'))replies.delete(k);
      checksById.delete(id);pendingChoice=null;last='';
    },
    edit:function load(j,apply,agreed=false){
      if(!agreed&&daily.draft()!==j.id&&confirmReplace(()=>load(j,apply,true)))return;
      if(daily.draft()===j.id){show('');return;}
      apply();options={leader:j.leader,reviewer:j.reviewer,members:[...j.members],models:{...j.models}};
      brief=j.settingsOnly?'':j.brief;requirements={...j.requirements};catalog=null;lastSetup='';
      show('');$('team-brief')?.focus();
    }
  });
  function dirty(){
    return !!(brief.trim()||Object.values(requirements).some(s=>Array.isArray(s)?s.length:typeof s==='string'?s.trim():!!s)||daily.dirty());
  }
  function confirmReplace(run){
    remember();
    if(!dirty())return false;
    promptChoice('保留当前的需求和设置吗？',
      '<p>新建区有未保存内容，包括手动选的成员、费用上限、资料或交付要求。返回可继续编辑。保存后会单独存为草稿，不会发给 AI。</p>',
      [['放弃未保存内容',run],['先存草稿再切换',async()=>{
        const snapshot=JSON.stringify([epoch,brief,requirements,options,daily.state().data]);
        await window.relay.team('draft',{...daily.input(options,true),brief,settingsOnly:!brief.trim(),requirements});
        if(snapshot!==JSON.stringify([epoch,brief,requirements,options,daily.state().data]))throw Error('内容有变化，已保留当前编辑。');
        await run();await sync();
      }]]);
    return true;
  }
  function templateSource(id){
    const j=id?pick():null;
    if(id&&(!j||j.id!==id||j.compact))throw Error('请先打开项目再另存模板。');
    const old=daily.state().data;
    const prefs=j||daily.config(options).settings||{};
    const team=prefs.leader&&prefs.reviewer&&!prefs.pendingReviewer?
      {leader:prefs.leader,reviewer:prefs.reviewer,members:[...prefs.members],strictTeam:!!(j||old).strictTeam}:null;
    const rules=j?.criteria?{names:j.criteria.names.join('，'),columns:j.criteria.columns.join('，'),
      numbers:j.criteria.numbers.map(n=>n.label+'='+n.expression).join('\n')}:{...(j?.requirements||requirements)};
    return {project:!!j,mode:j?.mode||daily.mode(),team,requirements:rules,
      busy:!!(brief.trim()||old.items.length||old.edition||old.draftId||Object.values(requirements).some(v=>Array.isArray(v)?v.length:typeof v==='string'?v.trim():!!v)),
      configured:daily.dirty()||old.feeFen!=null||old.harnessFen!=null||old.limit!==40||old.directLimit!==1};
  }
  const templates=createTaskTemplates({modal,epoch:()=>epoch,catalog:()=>catalog||[],remember,initial:templateSource,toast,
    apply:(entry,team)=>{
      remember();
      const host=$('team-brief')?.closest('.team-create');
      if(!host||templateSource('').busy)throw Error('当前需求已变化，模板不会覆盖已有内容。');
      const models={};
      for(const c of catalog||[])if(c.local&&c.ready)models[c.id]=c.models[0];
      daily.fromTemplate(entry.mode,team.strictTeam);
      brief=entry.brief;requirements=entry.requirements;
      options={leader:team.leader,members:[...team.members],reviewer:team.reviewer,models};
      expanded=false;lastSetup='';pendingChoice=null;
      $('modal').close();host.outerHTML=setup(currentPage()==='home');showOptions();daily.list();
      $('team-brief').focus();
      toast('模板已填入，尚未发送。请确认本次资料、成员和 AI 费用。');
    }});
  function remember(){
    if($('team-brief')){
      brief=$('team-brief').value;
      for(const key of ['names','columns','numbers'])requirements[key]=$('team-'+key)?.value||'';
    }
    for(const el of document.querySelectorAll('[data-answer]')){
      const j=source().projects.find(x=>x.id===el.dataset.project);
      const saved=j?.unsent?.find(r=>r.question===el.dataset.answer)?.value||'';
      const key=qKey(el.dataset.project,el.dataset.answer);
      if(j&&!j.compact&&!qList(j).some(q=>q.id===el.dataset.answer))continue;
      if(el.value===saved&&!j?.compact)replies.delete(key);
      else if(el.value||saved)replies.set(key,el.value);
    }
    return {daily:daily.state(),selected,newProject,brief,answers:[...replies],options,requirements,expanded,tab};
  }
  function reset(saved){
    ++epoch;daily.reset(saved?.daily);
    last=lastSetup=channelKey='';
    selected=saved?.selected||'';newProject=!!saved?.newProject;brief=saved?.brief||'';
    options=saved?.options;requirements=saved?.requirements||{};catalog=null;loading=busy=false;
    replies=new Map(saved?.answers||[]);checksById=new Map();tab=saved?.tab||'';expanded=!!saved?.expanded;
  }
  function reconcile(info){
    if(!options||!options.members)return info.prefs;
    const ready=id=>catalog.some(c=>c.id===id&&c.ready&&(!c.local||c.models.includes(options.models?.[id])));
    // A required member is part of this request. Losing a connection or
    // local model must not turn a two-tool draft into a single-tool run.
    const locked=daily.config(options).strictTeam||daily.state().data.assignment||daily.state().data.manualTeam;
    if(!locked&&!options.leader&&!options.members.length&&!options.pendingReviewer&&!daily.state().data.draftId)return info.prefs;
    const leader=locked||ready(options.leader)?options.leader:'';
    const members=locked?[...options.members]:options.members.filter(ready);
    const proposed=options.pendingReviewer||options.reviewer;
    const independent=proposed&&proposed!==options.leader;
    const pendingReviewer=independent&&(!members.includes(proposed)||!ready(proposed))?proposed:'';
    const models={...info.prefs.models};
    for(const c of catalog)if(c.local&&(ready(c.id)||locked&&members.includes(c.id)))models[c.id]=options.models?.[c.id];
    return {leader,members,models,reviewer:pendingReviewer?'':independent?proposed:leader,pendingReviewer};
  }
  async function scan(){
    if(loading||busy||!window.relay.team)return;
    loading=true;
    channelKey=links();
    const mark=epoch;
    try{
      const info=await window.relay.team('catalog');
      if(mark!==epoch||!info?.catalog)return;
      catalog=info.catalog;
      options=reconcile(info);
    }catch(e){if(mark===epoch){catalog=[];problem(e);}}
    finally{
      if(mark===epoch){
        loading=false;
        if(visible()&&($('team-options')||$('auto-readiness'))){
          if(links()!==channelKey&&!source().busy)catalog=null;
          else catalog??=[];
          showOptions();readiness();if(catalog)onCatalog?.();
        }
      }
    }
  }
  function picker(catalog){
    const el=$('connection-picker');if(!el)return;
    const ready=catalog.filter(c=>c.ready).sort((a,b)=>Number(b.connected)-Number(a.connected));
    const html=(ready.length?'<div class="link-list">'+ready.map(c=>
      '<div><strong>'+esc(c.name)+'</strong><span>'+esc(c.connected?'可以自动处理':'启动时核对连接')+' · '+esc(c.cost)+'</span>'+
      button('use-tool','用 '+c.name,'right','slim',c.id)+'</div>').join('')+'</div>':
      '<p>还没有可自动工作的 AI。下方选择你用过的工具，按说明连接。也可启动 Ollama 或 LM Studio，加载模型并开启本机服务，然后重新检测。</p>')+
      '<details class="protocol"><summary>其他工具如何连接？</summary>'+
      catalog.filter(c=>!c.ready).map(c=>'<p><b>'+esc(c.name)+'</b>　'+esc(c.next||c.hint)+' '+esc(c.cost)+'</p>').join('')+
      '<p>仅投到收件箱时，需要回到聊天里请 AI 查收。发邀请让聊天接班后，这条聊天保持在线就能自动接收任务。</p></details>';
    if(el.dataset.rendered!==html){el.innerHTML=html;el.dataset.rendered=html;}
  }
  function chooseTool(id){
    const tool=catalog?.find(c=>c.id===id&&c.ready);
    if(!tool)throw Error('连接状态已变化，请重新检测。');
    const d=daily.state().data;
    if(d.assignment||d.items.length||d.manualTeam||d.draftId||d.strictTeam||options?.pendingReviewer){
      if(options?.leader!==id)throw Error('已有分工或附件。请返回需求，在“谁来负责”里手动选择并核对资料权限。');
      return;
    }
    options={leader:id,members:[id],reviewer:id,models:{...(options?.models||{}),...(tool.local?{[id]:tool.models[0]}:{})}};
    d.manualTeam=true;lastSetup='';
  }
  function readiness(id){
    const host=$('auto-readiness');
    if(!host)return;
    if(id)host.dataset.driver=id;
    if(!window.relay.team)return;
    if(!catalog||channelKey!==links()){
      host.textContent='正在确认自动分工状态…';
      scan();return;
    }
    picker(catalog);
    const c=catalog.find(c=>c.id===host.dataset.driver);
    host.innerHTML=c?TeamGuide.roster(c,true):
      '<div class="panel padded"><h3>通用聊天工具</h3><p>可以用收件箱手动查收，不能在这里带队或自动接单。</p></div>';
    for(const r of catalog){
      const tile=$('registered-'+r.id);
      if(tile)tile.textContent=r.ready?(r.registered?'项目可用 · 已登记':'项目可用'):r.registered?'已登记 · 待连接':'需连接';
    }
  }
  // Every warning applies to the current form only. Re-evaluate the remaining
  // checks on confirmation rather than reusing a stale request object.
  let pendingChoice;
  function promptChoice(title,body,choices,validate){
    const snapshot=JSON.stringify([epoch,brief,requirements,options,daily.state().data]);
    pendingChoice={snapshot,choices,validate};
    modal(title,body,button('dismiss','返回修改')+choices.map(([text],i)=>
      button('team-decide',text,'',i===choices.length-1?'primary':'slim',i)).join(''));
  }
  let quoteTimer,quoteVersion=0;
  function quote(config,text){
    clearTimeout(quoteTimer);
    const version=++quoteVersion;
    const el=$('fee-example');if(!el)return;
    el.hidden=true;
    const lead=config.settings?.leader==='dsh';
    quoteTimer=setTimeout(async()=>{
      try{
        const q=await window.relay.team('costExample',{brief:text,direct:config.direct,lead,tuning:config.tuning});
        if(version!==quoteVersion||!el.isConnected||!q?.reserve)return;
        el.textContent=(lead?'第一轮示例':'若分给 Harness')+'　'+(q.model==='pro'?'Pro':'Flash')+' 以 '+q.bytes+' 字节请求、输出上限 '+q.maxTokens+
          ' 估算，'+ProjectCosts.reserve(q.reserve)+'。发前按实际内容重算。';
        el.hidden=false;
      }catch{ /* The estimate is optional. Dispatch always checks the real amount. */ }
    },200);
  }
  function planDetails(text,names,raw,state){
    const criteria=DeliveryIntent.selected(raw,state.ignoredFiles,requirements.formats,requirements.fileCounts);
    if(names?.trim())criteria.names=DeliveryIntent.list(names);
    return ProjectChecklist.inspect(text,criteria,state.ignoredFiles);
  }
  function checklistNotice(plan){
    const {questions,assumptions,recommendation}=plan;
    const known=plan.known;
    const facts=[plan.route&&'往返路线　'+plan.route.from+' ↔ '+plan.route.to,known?.people&&known.people+' 人',known?.days&&known.days+' 天',known?.nights&&known.nights+' 晚'].filter(Boolean);
    const route=facts.length?'<div class="brief-terms">已识别'+esc(facts.join(' · '))+'</div>':'';
    return route+(questions.length?'<div class="brief-check need"><span>还需补充　'+esc(questions.map(q=>q.label).join('、'))+'</span>'+
        button('team-fillBrief','一起补充','note','slim')+'</div>':'')+
      (assumptions.length?'<div class="brief-terms">'+(questions.length?'若先估算':'暂用条件')+'　'+esc(assumptions.join('，'))+'</div>':'')+
      (recommendation?'<div class="brief-check"><span>想自己改价？可加一份自动合计的 Excel 预算表。</span>'+
        button('team-addBudget','加预算表','files','slim')+'</div>':'');
  }
  function appendConditions(extra){
    const el=$('team-brief'),state=daily.state().data;
    if(!el||!extra)return;
    const next=el.value.trimEnd()+'\n'+extra;
    if(next.length>10000)throw Error('需求超过 10000 字，请精简后再补充。');
    // Preserve explicit opt-outs while adding unrelated facts locally.
    const ignored=state.ignoredFiles;
    el.value=next;remember();typed(el);
    if(ignored){
      const allowed=DeliveryIntent.inferred(daily.carryText(next),requirements.names,state.items.map(f=>f.name)).map(f=>f.key);
      state.ignoredFiles=ignored.filter(key=>allowed.includes(key));
    }
    previewRequest();el.focus();el.setSelectionRange(next.length,next.length);
    toast('已更新这次需求。');
  }
  function fillBrief(plan){
    if(!plan.questions.length)return previewRequest();
    const save=estimate=>{
      const answers=plan.questions.map(q=>ProjectChecklist.answer(q.id,$('fill-'+q.id)?.value||'')).filter(Boolean);
      if(estimate)answers.push(ProjectChecklist.estimateOption);
      if(!answers.length){$('team-brief').focus();return;}
      appendConditions(answers.map(a=>a.replace(/[。；]+$/,'')+'。').join(''));
    };
    const validate=()=>{
      for(const q of plan.questions.filter(x=>x.required)){
        const field=$('fill-'+q.id);
        const answer=ProjectChecklist.answer(q.id,field.value);
        if(q.id==='people'&&!ProjectChecklist.facts([answer]).people){
          field.setCustomValidity('你希望先确认人数。请填实际人数，如 4 人，再确认。');
          field.oninput=()=>field.setCustomValidity('');
          field.focus();field.reportValidity();return false;
        }
      }
      return true;
    };
    const optional=plan.questions.some(q=>!q.required);
    promptChoice(plan.trip?'补充旅行信息':'确认参与人数',
      '<p>'+(plan.questions.some(q=>q.required)?'你要求先确认人数，请填写后再开始。':'只填确定的就好。')+'内容会先写回需求，确认后才会发给 AI。</p><div class="fill-brief">'+
      plan.questions.map(q=>'<label for="fill-'+q.id+'">'+esc(q.label)+
        '<input maxlength="80" autocomplete="off" id="fill-'+q.id+'" '+(q.required?'required aria-required="true" ':'')+'placeholder="'+esc(q.example)+'">'+
        '<small>'+(q.required?'请填实际总人数，未确认不会发送':('留空估算时，'+esc(q.fallback)))+'</small></label>').join('')+
      '</div>'+(plan.trip?'<p class="brief-terms">旅行预算只用于计算旅费，不会改动 AI 费用设置。</p>':''),
      [...(optional?[['其余先按估算',()=>save(true)]]:[]),['补充到需求',()=>save(false)]],validate);
  }
  function latestTerms(c){
    if(!c)return '';
    const items=[],trip=c.itinerary,event=c.event;
    if(trip?.question)items.push(trip.question);
    else if(trip?.start)items.push(trip.start+'至'+trip.end+'，'+trip.days+' 天'+(trip.nights!=null?' '+trip.nights+' 晚':''));
    if(event?.question)items.push(event.question);
    else if(event){
      const when=[event.date,event.time,event.place].filter(Boolean).join(' ');
      if(when)items.push(when);
      if(event.groups?.length&&event.groups.length<=6)items.push(event.groups.map(g=>g.name+' '+g.count+' 人').join('、'));
      if(event.restoredSteps?.length)items.push('已恢复'+event.restoredSteps.join('、'));
      if(event.checkinLimit!=null)items.push('最多签到 '+event.checkinLimit+' 人');
      else if(event.people!=null)items.push('参加 '+event.people+' 人');
      if(event.reserve!=null)items.push('预留 '+event.reserve+' 席');
      if(event.total!=null)items.push('共 '+event.total+' 席');
      if(event.removedSteps?.length)items.push('取消'+event.removedSteps.join('、'));
      if(event.removedGroups?.length)items.push(event.removedGroups.join('、')+'不参加');
    }
    const names={docx:'Word',xlsx:'Excel',pptx:'PPT',html:'网页',md:'Markdown'};
    const omitted=[...(c.excludedNames||[]),...(c.excludedTypes||[]).map(t=>names[t]||t.toUpperCase()),...Object.values(c.excludedTitles||{})];
    if(omitted.length)items.push('不再交付 '+omitted.join('、'));
    if(c.onlyListed)items.push('只交清单内的文件');
    else if(c.reducedTypes?.length){
      const kept=c.reducedTypes.filter(t=>c.types.includes(t)).map(t=>(names[t]||t.toUpperCase())+' 改为 '+(c.counts?.[t]||1)+' 份');
      if(kept.length)items.push(kept.join('、'));
    }
    return items.join(' · ');
  }
  function workingList(j){
    if(!j.criteria||j.stage==='done'||j.stage==='ended')return '';
    const rows=DeliveryIntent.items(j.criteria);
    if(!rows.length)return '';
    const owners=j.steps.filter(s=>s.phase!=='verified').map(s=>label(s.owner)+' · '+s.title);
    const lead=label(j.leader);
    const message=j.usage?.editable?'待确认分工':!j.steps.length?(j.mode==='direct'?lead+' 负责制作':lead+' 负责安排分工'):
      owners.length?owners.join('　'):j.stage==='exporting'?'正在保存到本机':lead+' 负责汇总，'+label(j.reviewer||j.leader)+' 复核';
    const missing=(j.checks?.errors||[]).filter(t=>/缺少指定文件|缺少.*（\.|只收到/.test(t));
    const terms=j.changes?.length?latestTerms(j.criteria):'';
    return '<div class="working-files"><div><b>交付清单</b>　'+esc(rows.map(r=>r.label).join('、'))+'</div>'+
      (terms?'<div><b>按最新要求</b>　'+esc(terms)+'</div>':'')+
      '<small>'+esc(message)+'</small>'+(missing.length?'<strong>尚未交齐　请对照上方缺失项核对。补交会再次调用 AI。</strong>':'')+'</div>';
  }
  function formatBar(rows,items,manual){
    const total=items.reduce((n,r)=>n+r.quantity,0);
    const focus=rows.find(r=>!r.locked&&r.type===document.activeElement?.dataset.quick)||rows.find(r=>!r.locked);
    return '<div class="choose-files" role="group" aria-label="选择需要交付的成品，左右键移动，空格勾选" title="按左右方向键切换，空格勾选"><b>想收到什么</b>'+
      rows.map(({type,label,locked,count})=>'<label'+(locked?' class="fixed" title="已指定文件名，可在更多设置里更改"':'')+'>'+
        '<input type="checkbox" id="quick-'+type+'" data-quick="'+type+'" tabindex="'+(focus?.type===type?0:-1)+'"'+(count?' checked':'')+(locked||busy?' disabled':'')+'>'+
        '<span>'+esc(label)+(count>1?' × '+count:'')+'</span></label>').join('')+
      '<small aria-live="polite">'+(total?'共 '+total+' 份':'按需求决定')+'</small></div>'+
      (manual?'<small class="formats-hint">已指定文件名的格式请在「更多设置」修改。</small>':'');
  }
  function focusQuick(el){
    if(!el)return;
    for(const box of document.querySelectorAll('#quick-outputs [data-quick]'))box.tabIndex=box===el?0:-1;
    el.focus({preventScroll:true});
  }
  function toggleFile(el){
    if(busy)return;
    remember();
    const type=el.dataset.quick,state=daily.state().data;
    const raw=DeliveryIntent.outputs(daily.carryText(brief),state.items.map(t=>t.name));
    const {ignored,formats}=DeliveryIntent.toggle(raw,requirements.names,state.ignoredFiles,requirements.formats,type,el.checked);
    if(!el.checked&&requirements.fileCounts){
      delete requirements.fileCounts[type];
      if(!Object.keys(requirements.fileCounts).length)delete requirements.fileCounts;
    }
    if(formats.length)requirements.formats=formats;else delete requirements.formats;
    if(ignored.length)state.ignoredFiles=ignored;else delete state.ignoredFiles;
    if(daily.recommend($('team-brief')))showOptions();
    previewRequest();
    focusQuick($('quick-'+type));
  }
  // Preview only the typed request on this computer, using the same
  // calculation as delivery. A slow response must not replace newer input.
  let amountTimer;
  function previewLimits(box,text){
    clearTimeout(amountTimer);
    if(!/(?:预算|上限|经费|至多|限额|不超|[元块¥￥]|封顶|最多|追加|费用)/.test(text))return;
    const target=document.createElement('div');
    target.className='brief-terms';target.hidden=true;
    box.append(target);
    amountTimer=setTimeout(async()=>{
      if(!target.isConnected)return;
      try{
        const limits=await window.relay.team('previewLimits',{brief:text});
        if(!target.isConnected||!limits?.length)return;
        target.textContent='本机识别的预算　'+limits.map(v=>v.text).join(' · ')+'。AI 使用费另计。';
        target.hidden=false;box.hidden=false;
      }catch{/* A disconnected preview never starts or approves a project. */}
    },130);
  }
  function previewRequest(){
    const box=$('output-preview');if(!box)return;
    const text=daily.carryText($('team-brief').value),names=$('team-names')?.value||'';
    const state=daily.state().data;
    roleHint(text,state);
    const sources=state.items.map(f=>f.name);
    const office=DeliveryIntent.office(text,names,sources);
    const raw=DeliveryIntent.outputs(text,sources);
    const inferred=DeliveryIntent.editable(raw,names,requirements.formats,requirements.fileCounts);
    if(requirements.fileCounts){
      const keep=inferred.filter(row=>row.type&&!state.ignoredFiles?.includes(row.key)).map(row=>row.type);
      for(const type of Object.keys(requirements.fileCounts))if(!keep.includes(type))delete requirements.fileCounts[type];
      if(!Object.keys(requirements.fileCounts).length)delete requirements.fileCounts;
    }
    const {current:items,rows}=DeliveryIntent.choices(raw,names,state.ignoredFiles,requirements.formats,requirements.fileCounts);
    const quick=$('quick-outputs');
    const render=formatBar(rows,items,!!names.trim());
    if(quick&&quick.renderedChoices!==render){
      quick.innerHTML=render;quick.renderedChoices=render;
      quick.onkeydown=e=>{
        const items=[...quick.querySelectorAll('input:not(:disabled)')],index=items.indexOf(e.target);
        if(index<0||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
        const pos={ArrowRight:index+1,ArrowLeft:index-1,Home:0,End:items.length-1}[e.key];
        if(!Number.isInteger(pos))return;
        e.preventDefault();focusQuick(items[(pos+items.length)%items.length]);
      };
    }
    const note=checklistNotice(planDetails(text,names,raw,state));
    const parts=[];
    if(office.choices.length)parts.push('需要确认格式　暂不能直接生成 '+office.choices.map(c=>c.label).join('、')+'。可改用'+[...new Set(office.choices.map(c=>c.desc))].join('和')+'。');
    const target=DeliveryIntent.pageTarget(text);
    if(target&&rows.find(r=>r.type==='pptx')?.count)parts.push(target.exact?'PPT 将核对含封面的实际页数。多份演示请分别确认。':'PPT 页数含封面，按内容自动排版，实际页数可能变化。');
    if(items.length)parts.push('将核对 '+items.reduce((n,v)=>n+v.quantity,0)+' 份成品　'+items.map(v=>v.label).join('、'));
    for(const change of DeliveryIntent.substitutions(state.substitutions))parts.push(change.text);
    const config=daily.config(options);
    quote(config,text);
    const rule=DeliveryIntent.rounds(text);
    if(rule.unknown)parts.unshift(DeliveryIntent.roundWarning);
    else if(rule.max!=null){
      config.limit=Math.min(config.limit,rule.max);
      parts.unshift('需求最多 '+rule.max+' 轮，按需求与设置中较低的上限执行，实际最多 '+config.limit+' 轮。');
    }
    const caution=DeliveryIntent.feeGuard(text,config.feeFen);
    if(caution)parts.unshift(caution.message);
    if(!config.direct&&config.limit>0&&config.limit<7)parts.push('完整协作至少 7 轮。可以只生成分工计划，或调整上限。');
    box.classList.toggle('warning',rule.unknown||!!caution||!!office.choices.length||!!state.substitutions?.length||!config.direct&&config.limit<7);
    if(requirements.fileCounts)parts.push('份数按你的修改核对。');
    if(state.ignoredFiles?.length)parts.push('按勾选后的清单验收，手动填写的文件名仍有效。');
    box.hidden=!parts.length&&!inferred.length&&!sources.length&&!note;
    box.innerHTML=(sources.length?'<span>输入资料　'+esc(sources.join('、'))+'</span><br>':'')+esc(parts.join('　'))+
      (inferred.length?button('team-editFiles','调整交付项','settings','link'):'')+note;
    previewLimits(box,text);
  }
  function editOutput(j){
    remember();
    const cfg=j||daily.state().data;
    const req=j?j.requirements||{}:requirements;
    const raw=DeliveryIntent.outputs(daily.carryText(j?.brief||brief,j?.edition),(j?.sources||cfg.items||[]).map(x=>x.name));
    const inferred=DeliveryIntent.editable(raw,req.names,req.formats,req.fileCounts);
    if(!inferred.length)throw Error('没有可调整的成品。手动填写的文件名请在更多设置里核对。');
    const checked=i=>$('keep-auto-'+i)?.checked;
    const edits=onlyText=>{
      const ignored=[],fileCounts={};
      inferred.forEach((row,i)=>{
        if(!row.locked&&(onlyText||!checked(i))){ignored.push(row.key);return;}
        if(!row.type)return;
        const n=$('count-'+row.type).valueAsNumber;
        if(n!==row.initial)fileCounts[row.type]=n;
      });
      return {ignored,fileCounts};
    };
    const save=async onlyText=>{
      const {ignored,fileCounts}=edits(onlyText);
      if(!j){
        daily.state().data.ignoredFiles=ignored;
        if(Object.keys(fileCounts).length)requirements.fileCounts=fileCounts;
        else delete requirements.fileCounts;
        if(daily.recommend($('team-brief')))showOptions();previewRequest();return;
      }
      const r=await window.relay.team('correctOutput',{id:j.id,updated:j.updated,ignoredFiles:ignored,fileCounts});
      if(r?.id===j.id){last='';await sync();update();toast('已用本轮内容重新核对，没有发起新请求。');}
    };
    const measure=()=>{
      let count=DeliveryIntent.list(req.names||'').length,invalid;
      inferred.forEach((row,i)=>{
        const input=row.type&&$('count-'+row.type);
        if(input)input.disabled=!checked(i);
        if(!checked(i))return;
        if(input&&(!input.validity.valid||!Number.isInteger(input.valueAsNumber)))invalid||=input;
        count+=input?input.valueAsNumber:row.quantity;
      });
      const summary=$('edit-count-info');
      summary.textContent=invalid?'份数请填 1 到 12 的整数。':count>12?'共 '+count+' 份，最多交付 12 份。':
        count?'按清单至少交付 '+count+' 份。各份文件名需不同。':'不再要求自动识别的附件，保留手动指定的条件。';
      summary.classList.toggle('invalid',!!invalid||count>12);
      return {count,invalid};
    };
    const validate=id=>{
      if(id==='0'&&allowText)return true;
      const {count,invalid}=measure();
      if(invalid){invalid.focus();invalid.reportValidity();return false;}
      if(count>12)return false;
      return true;
    };
    const allowText=!inferred.some(x=>x.locked)&&!req.names?.trim()&&!req.fileRules?.length&&!req.summaryName;
    promptChoice(j?'用已有内容重新核对':'确认你需要的成品',
      '<p>修改份数，或取消不需要的自动识别项。手动指定的文件名、列和数字仍会核对。</p>'+
      inferred.map(({key,label,type,locked,quantity},i)=>'<div class="output-option"><label class="fee-remove"><input type="checkbox" id="keep-auto-'+i+'"'+
        (locked?' checked disabled':cfg.ignoredFiles?.includes(key)?'':' checked')+'><span>'+esc(label)+'</span></label>'+
        (type?'<label class="output-quantity"><input type="number" id="count-'+type+'" aria-label="'+esc(label)+'份数" inputmode="numeric" min="1" max="12" step="1" required value="'+quantity+'">份</label>':'')+'</div>').join('')+
      '<p id="edit-count-info" role="status" aria-live="polite"></p>'+
      (j?'<p>只在本机重新检查，不调用 AI，不覆盖已有文件。多人协作仍须完成原定复核。</p>':''),
      [...(allowText?[['只要正文',()=>save(true)]]:[]),[j?'本机重新检查':'确定交付项',()=>save(false)]],validate);
    for(const input of $('modal').querySelectorAll('.output-option input'))input.addEventListener('input',measure);
    measure();
  }
  function roleHint(text,state){
    const el=$('role-prompt');if(!el)return;
    const requested=WorkIntent.roles(text),chosen=state.assignment;
    const changed=chosen&&requested&&WorkIntent.caption(chosen)!==WorkIntent.caption(requested);
    const label=chosen?'已确认　'+WorkIntent.caption(chosen):requested?'建议分工　'+WorkIntent.caption(requested):'';
    const html=label?'<b>'+esc(label)+'</b>'+
      (chosen?button('team-unassign','解除点名分工','close','link'):'')+
      (changed?'<span>需求中还写了 '+esc(WorkIntent.caption(requested))+'，请重新核对。</span>':'')+
      (requested&&(!chosen||changed)?button('team-assign','应用分工','users','slim'):''):'';
    el.hidden=!html;
    if(html!==el.innerHTML)el.innerHTML=html;
  }
  function confirmRoles(){
    remember();
    const a=WorkIntent.roles(brief);
    if(!a||!catalog)throw Error('请先写明谁起草、谁复核。');
    const primary=WorkIntent.participants(a);
    const leader=a.leader||options?.leader||a.worker||a.reviewer;
    const reviewer=a.reviewer||leader;
    const members=[...new Set([...primary,leader,reviewer,...(daily.state().data.strictTeam?options?.members||[]:[])])];
    const unavailable=members.filter(id=>!catalog.some(c=>c.id===id&&c.ready));
    const scope=daily.state().data.items;
    const apply=()=>{
      options={leader,reviewer,members,models:{...options?.models}};
      daily.assign(a);lastSetup='';expanded=false;
      for(const el of document.querySelectorAll('[data-act="team-day-mode"]'))el.setAttribute('aria-pressed',String(el.dataset.value==='team'));
      if($('project-limit'))$('project-limit').value=daily.config(options).limit;
      showOptions();
      $('role-prompt')?.scrollIntoView({block:'nearest'});
    };
    promptChoice('确认这次分工','<p>负责人　'+esc(label(leader))+'</p>'+
      (a.worker?'<p>'+esc(a.work)+'　'+esc(label(a.worker))+'</p>':'')+
      '<p>最终复核　'+esc(label(reviewer))+'</p>'+
      '<p>本次成员　'+esc(members.map(label).join('、'))+'</p>'+
      (members.length===1?'<p>同一工具分轮处理，无法提供独立的第二款工具。</p>':'')+
      (scope.length?'<p>保留资料的原接收范围，需另行确认新成员的权限。</p>':'')+
      (unavailable.length?'<p>待连接　'+esc(unavailable.map(label).join('、'))+'。连接前只可保留分工，不会派发。</p>':'')+
      '<p>会切换为多人协作，不改变费用上限。确认分工不会自动开始。</p>',[['确认并应用',apply]]);
  }
  const tableOptions={'':'根据需求判断，不确定时分别核对',joint:'共同计入总预算',alternative:'互为备选，分别核对',summary:'一总多明细，汇总表不重复计入'};
  function selectedNames(){
    const input=daily.carryText(brief);
    return [...new Set(requirements.names?.trim()?DeliveryIntent.list(requirements.names):
      DeliveryIntent.adjusted(DeliveryIntent.outputs(input,daily.state().data.items.map(f=>f.name)),daily.state().data.ignoredFiles).names)];
  }
  function ruleText(){
    const {tableMode,summaryName,fileRules}=requirements;
    return [(tableMode?tableOptions[tableMode]+(summaryName?' · '+summaryName:''):''),...(fileRules||[]).map(r=>r.name+'：'+
      [r.columns?'需有 '+r.columns:'',r.numbers?.replace(/\n/g,'、'),r.sameAs?'与 '+r.sameAs+' 同稿':''].filter(Boolean).join('，'))].filter(Boolean).join('　');
  }
  function editRules(){
    remember();
    const names=selectedNames(),prev=requirements.fileRules||[];
    const {tableMode='',summaryName=''}=requirements;
    const stale=prev.filter(r=>!names.includes(r.name)).map(r=>r.name);
    const opts=(values,current,empty)=>'<option value="">'+esc(empty)+'</option>'+values.map(v=>'<option value="'+esc(v)+'"'+(current===v?' selected':'')+'>'+esc(v)+'</option>').join('');
    const data=names.filter(x=>/\.(?:xlsx|csv|tsv|json)$/i.test(x));
    const originals=names.filter(x=>/\.(?:docx|md|txt)$/i.test(x));
    modal('逐份核对文件与预算', '<p>只填想核对的条件。留空则沿用通用要求。换文件名后，在这里重新指定。</p>'+
      (stale.length?'<p class="caution">文件名已变。保存后移除这些旧条件，请将仍需要的条件填到新文件下。'+esc(stale.join('、'))+'</p>':'')+
      '<label>多份金额表怎么算<select id="table-mode">'+Object.entries(tableOptions).map(([k,t])=>'<option value="'+k+'"'+(tableMode===k?' selected':'')+'>'+esc(t)+'</option>').join('')+'</select></label>'+
      '<label id="summary-wrap"'+(tableMode==='summary'?'':' hidden')+'>哪份是汇总表<select id="table-summary">'+opts(data,summaryName,'按唯一汇总文件名判断')+'</select></label>'+
      '<p>各表先单独复算。币种、税率和表间关系不明确时会提示你核对。</p>'+
      (names.length?names.map((n,i)=>{
        const row=prev.find(r=>r.name===n);
        return '<fieldset class="file-requirement" data-rule="'+i+'"><legend>'+esc(n)+'</legend>'+
          (data.includes(n)?'<label>必备列<input maxlength="500" data-cols placeholder="部门，人数" value="'+esc(row?.columns||'')+'"></label>':'')+
          '<label>核对数字，每行一项<textarea rows="2" maxlength="700" data-num placeholder="人数=20+20">'+esc(row?.numbers||'')+'</textarea></label>'+
          (/\.pdf$/i.test(n)?'<label>同稿来源<select data-same>'+opts(originals,row?.sameAs,'按文字要求判断')+'</select></label>':'')+'</fieldset>';
      }).join(''):'<p>先在“必须交付的文件”填入文件名，就能给每一份单独指定列、数字或同稿来源。</p>'),
      button('dismiss','取消')+button('team-confirmRules','保存核对要求','check','primary'));
    const sel=$('table-mode');
    sel.addEventListener('change',()=>{$('summary-wrap').hidden=sel.value!=='summary';});
  }
  function applyRules(){
    const names=selectedNames();
    const rules=[...document.querySelectorAll('[data-rule]')].map(el=>{
      const read=k=>el.querySelector('[data-'+k+']')?.value.trim()||'';
      return {name:names[Number(el.dataset.rule)],columns:read('cols'),numbers:read('num'),sameAs:read('same')};
    }).filter(r=>r.columns||r.numbers||r.sameAs);
    if(rules.some(r=>!r.name))throw Error('交付文件已变化，请重新打开。');
    const mode=$('table-mode').value;
    delete requirements.summaryName;delete requirements.tableMode;delete requirements.fileRules;
    if(mode)requirements.tableMode=mode;
    if(mode==='summary'&&$('table-summary').value)requirements.summaryName=$('table-summary').value;
    if(rules.length)requirements.fileRules=rules;
    $('modal').close();$('rule-note').textContent=ruleText();
    previewRequest();toast('已更新本次核对要求。');
  }
  function preflight(key,submit,agreed){
    const names=selectedNames();
    if(requirements.fileRules?.some(r=>!names.includes(r.name)||r.sameAs&&!names.includes(r.sameAs))||
        requirements.summaryName&&!names.includes(requirements.summaryName)){
      promptChoice('文件名已变化','<p>请将逐份核对的要求重新指定到新文件，再开始。</p>',[['重新核对',editRules]]);return true;
    }
    const suggestion=WorkIntent.roles(brief);
    if(suggestion&&WorkIntent.caption(submit.assignment)!==WorkIntent.caption(suggestion)&&!agreed.skipRoles){
      promptChoice('核对点名分工','<p>需求中写了 '+esc(WorkIntent.caption(suggestion))+'。当前设置未采用这组分工。</p>',
        [['仅按当前设置执行',()=>act(key,'',{...agreed,skipRoles:true})],['应用分工',confirmRoles]]);
      return true;
    }
    const text=daily.carryText(brief);
    const rule=DeliveryIntent.rounds(text);
    if(rule.unknown)throw Error(DeliveryIntent.roundWarning);
    if(rule.max!=null)submit.limit=Math.min(submit.limit,rule.max);
    const guard=DeliveryIntent.feeGuard(text,submit.feeFen);
    if(guard){
      promptChoice('先确认 AI 费用上限','<p>'+esc(guard.message)+'</p><p>套餐内仍会占用额度。0 元会拦住可能扣余额或无法估价的连接。文字不会开启付费权限。</p>',[
        ['仅存草稿',()=>act('team-draft')],['核对设置',()=>daily.act('fees')],
        ...(guard.max===0?[['按 0 元限制',()=>{daily.restrict(0);previewRequest();toast('已设 0 元。核对参与者后再开始。');}]]:[])]);
      return true;
    }
    const duplicates=DeliveryIntent.overlaps(daily.state().data.items);
    if(duplicates.length){
      if(!agreed.duplicateRows){
        promptChoice('同一张表选到了重复行',duplicates.map(g=>'<p>'+esc(g.caption)+'</p>').join('')+
          '<p>只按同一文件版本、工作表、列、接收人和原行号处理。同名的不同人仍会保留。</p>',
          [['修改范围',()=>daily.selectAll(duplicates[0].index,false)],['保留重复行',()=>act(key,'',{...agreed,duplicateRows:'keep'})],
           ['只发一次',()=>act(key,'',{...agreed,duplicateRows:'once'})]]);
        return true;
      }
      submit.duplicateRows=agreed.duplicateRows;
    }
    const office=DeliveryIntent.office(brief,requirements.names,daily.state().data.items.map(f=>f.name));
    if(office.choices.length){
      const names=office.choices.map(c=>c.label).join('、');
      promptChoice('请选择可交付的文件格式',
        '<p>当前不能直接生成 '+esc(names)+' 文件。选择替代后不会收到原格式文件。</p>'+
        '<div class="choice-list">'+office.choices.map(c=>'<p><b>'+esc(c.label)+'</b>　→　'+esc(c.desc)+'（.'+c.suffix+'）</p>').join('')+'</div>'+
        '<p>需要交付　'+esc(DeliveryIntent.items(DeliveryIntent.outputs(office.nextBrief,daily.state().data.items.map(f=>f.name)),office.nextNames).map(x=>x.label).join('、'))+'</p><small>此时未发送请求。返回修改会保留原文。改用建议格式后，可再检查文件名。</small>',
        [['改用建议格式',()=>{
          if(office.nextBrief.length>10000||office.nextNames.length>1400)throw Error('文字太长，请先精简需求或文件名。');
          const config=daily.state().data;
          config.substitutions=[...new Set([...(config.substitutions||[]),...office.choices.map(c=>c.key)])];
          $('team-brief').value=office.nextBrief;
          $('team-names').value=office.nextNames;
          $('team-names').closest('details').open=true;
          expanded=true;remember();typed($('team-brief'));showOptions();
          $('team-names').focus();toast('已改为可交付的文件，确认后再开始。');
        }]]);
      return true;
    }
    const next=extra=>act(key,'',{...agreed,...extra});
    const state=daily.state().data;
    const check=planDetails(text,requirements.names||'',DeliveryIntent.outputs(text,state.items.map(f=>f.name)),state);
    if(check.questions.length){fillBrief(check);return true;}
    if(!requirements.tableMode&&!agreed.separate&&DeliveryIntent.askBudget(daily.carryText(brief),names,state.items.map(t=>t.name),state.ignoredFiles,requirements.formats,requirements.fileCounts)){
      promptChoice('这些预算需要相加吗？',
        '<p>交通和餐费都要支付时，选「共同计入」。多套方案只采用一套，选「互为备选」。另有汇总表，选「一总多明细」。</p>'+
        '<p>只逐表核对时，程序不会把各表相加判断是否超出总预算。</p>',
        [['只逐表核对并继续',()=>next({separate:true})],['选择计算方式',editRules]]);
      return true;
    }
    const partial=daily.partial();
    const asksAll=/(?:全部|全员|全表|全体|完整|所有人|所有行|所有记录|所有数据|每一行|每位|整份|全名单|整张|全量|每个人|所有名单)/.test(brief)||
      [...brief.matchAll(/(\d+)\s*(?:人|名|行|条)/g)].some(m=>partial.some(p=>p.total===Number(m[1])));
    if(partial.length&&!agreed.partial&&asksAll){
      promptChoice('这次还没有选全',
        '<p>需求可能需要完整资料，以下内容只选择了一部分。</p><div class="choice-list">'+
        partial.map(r=>'<p>'+esc(r.name)+'　'+esc(r.text)+'</p>').join('')+'</div>'+
        '<p>选择全部行只会回到范围预览，仍需你确认列和接收人。也可以明确选择只发已选部分。</p>',
        [['只发已选部分',()=>next({partial:true})],['选择全部行',()=>daily.selectAll(partial[0].index)]]);
      return true;
    }
    if(submit.mode!=='direct'&&submit.limit<7&&!agreed.planOnly){
      promptChoice('要先看分工计划吗？',
        '<p>当前最多 '+submit.limit+' 轮。完整协作至少要 7 轮，包含拆分、两项执行与检查、整合和总验收。实际分工较多或返工时还会增加。</p>'+
        '<p>只做计划会请求负责人 1 次，可能使用额度。生成计划后暂停，不下发任务。'+
        (rule.max!=null&&rule.max<7?'要增加轮数，请同时修改需求里的限制。':'')+
        (submit.assignment?'改为直接做前，请先解除点名分工。':'改为直接做只会切换模式，核对后再开始。')+'</p>',
        [['存为草稿',()=>act('team-draft')],['只做计划 · 1 轮',()=>next({planOnly:true})],
          ...(!submit.assignment?[['改为直接做',()=>daily.act('mode','direct')]]:[]),
          ['调整轮数',()=>{
            if(rule.max!=null&&rule.max<7){$('team-brief').focus();return;}
            expanded=true;showOptions();$('project-limit').focus();$('project-limit').select();
          }]]);
      return true;
    }
    const scoped={...submit,planOnly:!!agreed.planOnly};
    const stopped=ProjectCosts.affected(scoped.planOnly?{...scoped,members:[scoped.leader]}:scoped,source().channels);
    if(stopped.length&&agreed.costScope!==stopped.join('|')){
      promptChoice('这些成员会在发送前暂停',
        '<p><b>'+esc(stopped.join('、'))+'</b></p><p>受当前金额上限限制，这些成员不能发出请求。其他成员仍可能先工作并消耗额度。你可以返回修改成员或上限。</p>',
        [['保留上限并继续',()=>next({costScope:stopped.join('|')})]]);
      return true;
    }
    const pro=ModelScope.proStages(scoped),unbounded=ModelScope.uncapped(scoped);
    if(unbounded.length&&!agreed.confirmUncapped){
      const when=key==='team-enqueue'?'排队':'开始';
      promptChoice('本项目未设 AI 费用上限',
        '<p><b>'+esc(unbounded.map(label).join('、'))+'</b> 可能扣费，项目最多 '+submit.limit+' 轮。轮数不能限定金额。'+
        (scoped.planOnly?'这次只请求负责人 1 轮，生成计划后暂停。':'')+'</p>'+
        (pro.length?'<p>同时确认在'+esc(ModelScope.caption(pro))+'使用单价较高的 V4 Pro。</p>':'')+
        '<p>确认只对本项目当前授权有效。设为 0 元会阻止可能扣余额或无法估价的请求，修改后不会自动开始。</p>',
        [['确认不设金额上限'+(pro.length?'并使用 Pro':'')+'并'+when,()=>next({confirmUncapped:true,confirmPro:!!pro.length})],
          ['按 0 元限制',()=>{daily.restrict(0);previewRequest();toast('已设 0 元。请核对参与者后再开始。');}],
          ['设置费用上限',()=>daily.act('fees')]]);
      return true;
    }
    if(unbounded.length&&agreed.confirmUncapped)submit.confirmUncapped=true;
    if(pro.length&&!submit.confirmPro&&!agreed.confirmPro){
      promptChoice('当前分工会用到 V4 Pro',
        '<p>当前选择可能在'+esc(ModelScope.caption(pro))+'使用单价较高的 V4 Pro。'+
        (submit.feeFen==null?'项目未设总金额上限。':'项目 AI 费用上限为 '+(submit.feeFen/100).toFixed(2)+' 元。')+
        '如不希望使用 Pro，可返回修改 AI 设置。</p>',
        [['确认使用 Pro 并'+(key==='team-enqueue'?'排队':'开始'),()=>next({confirmPro:true})]]);
      return true;
    }
    if(agreed.confirmPro)submit.confirmPro=true;
    return false;
  }
  function showOptions(){
    const box=$('team-options');
    if(!box)return;
    if(!window.relay.team){box.innerHTML=jump('connect','接入 AI 工具','connect');return;}
    if(!catalog||(!busy&&channelKey!==links()&&!source().busy)){
      if(!box.innerHTML)box.innerHTML='<p role="status">正在检查这台电脑上的 AI…</p>';
      scan();return;
    }
    options??={leader:'',members:[],models:{},reviewer:''};
    const mode=daily.config(options);
    const open=expanded||(!mode.direct&&!!options.pendingReviewer);
    if($('project-more'))$('project-more').hidden=!open;
    const key=JSON.stringify([catalog,options,mode,source().busy,source().channels,source().problem,busy,open]);
    if(key===lastSetup&&box.querySelector('#team-leader'))return;
    lastSetup=key;
    box.innerHTML=TeamGuide.form(catalog,mode.settings,source(),busy,open,mode);daily.list();previewRequest();
    const config=box.querySelector('[data-act="team-config"]');
    config.setAttribute('aria-controls','team-advanced project-more');
    config.setAttribute('aria-expanded',String(open));
    if($('mode-tip'))$('mode-tip').textContent=daily.hint($('team-brief')?.value||'');
  }
  function setup(home=false){
    return '<section class="panel team-create'+(home?' composer':'')+'"><div class="between"><div class="intro-line">'+
      (home?'<h1>替我完成一个需求</h1>':'<h2>替我完成一个需求</h2>')+'<small class="key-note">Ctrl + N 写需求</small>'+
      '</div>'+
      (home?'<div class="buttons">'+button('new','发给指定的 AI','right','link')+'</div>':'')+'</div>'+
      (home?'<div class="first-example">'+button('try-project','免登录体验一次','play','try-offline')+'<span>看读书会如何补回漏算的两席，拿到入场通知和人数表。<small>本机预设示例，不发需求，不用 AI 额度。</small></span></div>':'')+daily.bar(brief)+
      (home?'<label for="team-brief" class="brief-label">写需求 <span>说清想做的事、要几份文件和预算限制</span></label>':'')+
      '<div class="brief-frame"><textarea rows="3" maxlength="10000" id="team-brief" aria-label="项目需求" aria-keyshortcuts="Control+N" aria-describedby="team-estimate" placeholder="例如，帮我安排读书会的座位，做一份入场通知和人数表。">'+esc(brief)+'</textarea></div><div id="role-prompt" class="role-prompt" role="status" hidden></div><div id="chosen-materials" hidden></div>'+
      '<div id="quick-outputs"></div><div id="team-options"></div>'+daily.helpers()+'<div id="project-more" hidden>'+daily.advanced()+
      '<small>上限只用于此项目。调低轮数可能让协作提前暂停。</small>'+
      '<details class="crew-extra requirements"'+(Object.values(requirements).some(Boolean)?' open':'')+'><summary>指定交付要求（可选）</summary>'+
      '<p>只填需要的项目。'+(daily.mode()==='direct'?'程序检查文件和指定的数字。':'程序会先核对，再由 AI 检查内容。')+'可交付 Word（.docx）、可编辑 PowerPoint（.pptx）、Excel（.xlsx）、PDF、CSV、网页和文本。请自行确认文风与资料真实性。</p>'+
      '<label>必须交付的文件<input id="team-names" maxlength="1400" value="'+esc(requirements.names||'')+'" placeholder="例如 活动方案.docx，汇报.pptx，预算.xlsx"></label>'+
      '<label>通用必备列（指定一种表格时只核对该类型，否则任一表须包含全部列）<input id="team-columns" maxlength="500" value="'+esc(requirements.columns||'')+'" placeholder="例如 组别，人数，座位数"></label>'+
      '<label>核对数字（每行一项）<textarea rows="2" id="team-numbers" maxlength="700" placeholder="例如 总座位=8+6+5+2">'+esc(requirements.numbers||'')+'</textarea></label>'+
      '<div>'+button('team-fileRules','逐份核对文件与预算','settings','slim')+'<p id="rule-note" aria-live="polite">'+esc(ruleText())+'</p></div></details><div class="close-more">'+button('team-collapse','收起并返回需求','back','slim')+'</div></div></section>';
  }
  function formatNotice(j){
    const list=DeliveryIntent.substitutions(j.substitutions||[]);
    if(!list.length)return '';
    return '<aside class="format-history"><strong>文件格式有变更</strong>'+list.map(x=>
      '<p>'+esc(x.text)+(j.result&&!j.result.files.some(f=>f.toLowerCase().endsWith('.'+x.suffix))?' 未在成品中找到该替代格式。':'')+'</p>').join('')+'</aside>';
  }
  function projectMoney(j){
    const limits=j.limits||[],values=j.checks?.finance;
    const limit=limits.find(x=>x.name==='总额');
    if(!values&&!limits.length)return '';
    const cash=n=>n==null?'未注明':(n/100).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
    const cell=(k,v)=>'<div><dt>'+k+'</dt><dd>'+esc(cash(v))+'</dd></div>';
    const delta=values?.limit!=null&&values.sum!=null?values.limit-values.sum:null;
    const variation=delta==null||j.checks?.revision<13&&values.limit!==limit?.amount||!j.checks?.ok||values.missing?.length?'':(delta===0?'正好达到'+(values.hard?'上限':'目标'):(delta<0?'高出':'低于')+(values.hard?'上限 ':'目标 ')+cash(Math.abs(delta)));
    const detail=values?
      (j.checks.ok?'':'有不一致，待更正。')+(j.checks.revision<13?'这是当时的验收结果，以上条件按新版识别。':'')+'依据 '+values.source+' 复算，AI 服务费另计。'+
        (values.reserve!=null?'预备金已计入合计。':'')+(values.paid!=null?'已付只作记录，不重复相加。':'未注明不等于 0 元。')+
        (values.missing?.length?' 还需核对 '+values.missing.join('、')+'。':''):
      (j.checks?.revision&&j.checks.revision<5?'历史项目仅展示当前规则对原始要求的解读，文件保持原验收记录。':'这是项目预算，AI 服务费另计。');
    return '<section class="project-money"><div class="between"><strong>'+esc(limit?.hard?'预算上限':'项目预算')+'</strong>'+(variation?pill(variation,delta<0?'gold':'green'):'')+'</div>'+
      limits.map(r=>'<p>'+esc(r.text)+' <small>（'+esc(r.source)+'）</small></p>').join('')+
      (values?'<dl>'+cell('计划开销',values.planned)+cell('预备金',values.reserve)+cell('费用合计',values.sum)+cell('已付金额',values.paid)+'</dl>':'')+
      '<small>'+esc(detail)+'</small></section>';
  }
  function confirmation(j){
    const files=j.result?.files||j.checks?.files?.map(f=>f.name)||[];
    const task=[j.brief,...(j.changes||[]).map(x=>x.text)].join(' ');
    const game=/贪吃蛇|[小网]游戏|小游戏|网页游戏|互动游戏|做.{0,10}游戏/.test(task)&&files.some(f=>/\.(?:html|js|py)$/i.test(f));
    const web=files.some(f=>/\.(?:html|js|py|ts|go|rs|cpp|java)$/i.test(f));
    const trip=/旅行|旅游|出游|游玩|[一二三四五六七八九十\d]+日游|旅程|攻略/.test(task);
    const capacity=web&&j.criteria?.event?.checkinLimit;
    const gaps=capacity?'签到只核对了能识别的文字和代码，尚未运行网页。':game?'操作、计分和重新开始还没有实玩验证。程序不会自动运行生成的代码。':
      trip?'没有联网核实实时票价、房价、余票或临时闭馆安排。':
      j.checks?.finance?'没有核实报价、付款凭证或实际执行情况。':
      web?'程序只做静态检查，未运行代码或测试实际操作。':'资料真实性和实际执行效果需要另行确认。';
    const next=capacity?'在可信的测试环境连续签到 '+capacity+' 人，再多点一次，确认人数不再增加。试一下撤销和清零。':game?'先检查源码，确认可信后在隔离环境试玩，检查转向、计分、结束和重开。':
      trip?'先确认出行年份，再到官方渠道查票价、开放日和住宿条件，按实价更新预算。':
      j.checks?.finance?'用实际报价核对数量、单价和预备金。变更后请同步更新配套文档。':
      web?'请先检查源码，再在隔离环境测试主要操作。':'对照原始资料确认关键事实和文件内容。';
    return '<div class="check-guidance"><p><b>尚待确认</b>　'+esc(gaps)+'</p><p><b>下一步</b>　'+esc(next)+'</p></div>';
  }
  function checks(j){
    if(!j.checks&&(j.stage==='ended'||!j.criteria))return '';
    const c=j.criteria||{},report=j.checks,fail=report&&!report.ok;
    const rules=[...DeliveryIntent.items({names:c.names||[],types:c.types||[],counts:c.counts}).map(x=>x.label),
      ...(c.columns?.length?[(c.columnScope?.name||c.columnScope?.type?.toUpperCase()||'任一表')+' 必备列 '+c.columns.join('、')]:[]),...(c.numbers||[]).map(n=>n.label+' = '+n.value),
      ...((c.fileRules||[]).map(r=>r.name+'　'+[r.columns?.join('、'),...r.numbers.map(n=>n.label+' = '+n.value),r.sameAs&&'与 '+r.sameAs+' 同稿'].filter(Boolean).join(' · '))),
      ...(c.tableMode?[tableOptions[c.tableMode]+(c.summaryName?' · '+c.summaryName:'')]:[])];
    return '<div class="delivery-checks"><div class="buttons">'+
      pill(report?(fail?'程序检查有问题':report.notes?.length?'已检查列出条件，仍有待确认项':'列出的检查已通过'):'等待程序检查',report?(fail||report.notes?.length?'gold':'green'):'gray')+
      (j.mode==='direct'?pill('未另请 AI 复核'):pill(j.contentPassed?'内容已通过':label(j.reviewer||j.leader)+' 复核',j.contentPassed?'green':'gray'))+
      (report?.code?pill(report.code.ok?'语法已检查':'代码静态检查有问题',report.code.ok?'blue':'gold')+pill('未运行测试','gray'):'')+
      pill(j.saved?'已保存并读回 '+j.saved.count+' 个文件':'还没保存',j.saved?'green':'gray')+'</div>'+
      (j.changes?.length&&['done','ended'].includes(j.stage)&&latestTerms(c)?'<p><b>按最新要求</b>　'+esc(latestTerms(c))+'</p>':'')+
      (rules.length?'<p>要核对的内容　'+esc(rules.join(' · '))+'</p>':'')+
      (report?.notes?.length?'<div class="check-notes"><b>需你确认</b>'+report.notes.map(n=>'<p>'+esc(n)+'</p>').join('')+'</div>':'')+
      (report?'<details data-open="checks"'+(fail?' open':'')+'><summary>已检查的内容与待修改项</summary>'+
        report.items.map(x=>'<p>'+esc(x.ok?'已核对　'+x.label:'待修改　'+x.detail)+'</p>').join('')+'</details>':'')+
      (j.audit?'<details data-open="segments"><summary>分段复核已通过 '+j.audit.done.length+' / '+j.audit.total+' 段 · '+
        (j.audit.cross?'整体已核对':'等待整体核对')+'</summary>'+j.audit.done.map(p=>'<p><b>'+esc(p.name)+
        '　'+(p.start+1)+'–'+p.end+'</b><br>'+esc(p.report)+'</p>').join('')+'</details>':'')+
      (report?confirmation(j):'')+'</div>';
  }
  const manifest=j=>'<details data-open="request" class="crew-extra"><summary>我的原始需求</summary><p class="team-pre">'+esc(j.brief)+'</p>'+
    (j.substitutions?.length?formatNotice(j):'')+
    (j.edition?.terms?.length?'<strong>上版补充条件</strong>'+j.edition.terms.map(t=>'<p>'+esc(t.source+' · '+(t.status==='use'?'已沿用　'+t.text:t.status==='skip'?'不会带入':'待选择'))+'</p>').join(''):'')+
    (j.limits?.length?'<strong>活动及项目金额</strong>'+j.limits.map(r=>'<p>'+esc(r.text)+' · '+esc(r.source)+'</p>').join(''):'')+
    '<p>AI 费用上限　'+(j.feeFen==null?'未设置':esc(j.feeFen/100)+' 元')+'</p></details>';
  function revisions(id,index){
    if(!id)return '';
    const records=(pick()?.proof||events()).filter(e=>e.type==='memory.added'?e.payload.task_id===id:e.payload.id===id&&e.type.startsWith('task.'));
    const changes=records.filter(e=>e.type==='task.rework');
    if(!changes.length)return '';
    const labels={'task.delivered':'交回','task.rework':'退回','task.verified':'通过'};
    const steps=records.filter(e=>Object.hasOwn(labels,e.type)).map(e=>'<span>'+time(e.ts,'time')+' '+labels[e.type]+'</span>').join('');
    return '<details class="crew-revisions" data-open="fix'+index+'"><summary>为什么退回，后来怎么改了</summary>'+
      '<div class="crew-steps">'+steps+'</div>'+changes.map((change,i)=>{
        const report=records.find(e=>e.id>change.id&&e.id<(changes[i+1]?.id??Infinity)&&e.type==='memory.added'&&e.payload.agent_id===change.payload.by&&
          e.payload.text?.startsWith('需要修改。'));
        const resubmitted=records.find(e=>e.id>change.id&&e.type==='task.delivered');
        return '<b>第 '+(i+1)+' 次退回的原因</b><p>'+esc(report?.payload.text.slice('需要修改。'.length)||change.payload.reason)+'</p>'+
          (report?'<b>让它怎么改</b><p>'+esc(change.payload.reason)+'</p>':'')+
          (resubmitted?'<b>修改后交回的结果</b><p class="team-pre">'+esc(resubmitted.payload.result?.summary)+'</p>':'<p>正在等新的交付。</p>');
      }).join('')+'</details>';
  }
  function line(s,i,j){
    const done=s.phase==='verified',fix=s.review?.verdict==='rework'&&!done;
    const a=s.passes>0?' · 退回过 '+s.passes+' 次':'';
    const held=['paused','failed','waiting'].includes(j.stage);
    const stage=j.stage==='ended'&&!done?'已停止':held&&s.phase==='running'?'已暂停':phases[s.phase]||'等待';
    const description=done?s.review?.report:fix?s.review.changes:s.phase==='queued'&&s.needs.length?
      '等第 '+s.needs.join('、')+' 项检查通过后开始。':s.progress||s.why;
    return '<article class="crew-unit'+(done?' done':fix?' fix':'')+'"><i>'+(done?icon('check',17):i+1)+'</i><div>'+
      '<div class="between"><h3>'+esc(s.title)+'</h3>'+pill(stage,done?'green':fix?'gold':s.phase==='queued'?'gray':'blue')+'</div>'+
      '<div class="crew-by">'+esc(label(s.owner))+a+'</div><p>'+esc(description)+'</p>'+
      '<div class="crew-links"><details data-open="unit'+i+'"><summary>为什么这样分</summary><p>'+esc(s.why)+'</p>'+
      '<b>怎样算做好</b><p>'+esc(s.acceptance)+'</p></details>'+
      (s.id?button('detail','看工作记录','right','link',s.id):'')+
      (s.previous?button('detail','查看变更前的版本','clock','link',s.previous):'')+
      (s.id&&!['ended','done','exporting'].includes(j.stage)?button('change','调整这项要求','note','link',s.id):'')+'</div>'+
      (s.passes?revisions(s.id,i):'')+'</div></article>';
  }
  const attached=(j,q)=>j.sources?.filter(f=>!f.revoked&&f.responseTo===q.id)||[];
  const replyText=(j,id)=>replies.get(qKey(j.id,id))??j.unsent?.find(r=>r.question===id)?.value??'';
  const response=(j,q)=>replyText(j,q.id).trim()||(attached(j,q).length?'已补充经确认的文件片段，请按选定范围读取并核对，不要推测缺失项。':'');
  function questionsFor(j){
    const all=qList(j);
    if(!all.length)return '';
    return '<div class="reply-card"><h3>'+all.length+' 个问题等你补充</h3>'+
      (all.length>1?'<p>可以一起提交，也可以先填知道的。只会继续资料齐全的分工。</p>':'')+
      all.map((q,i)=>{
        const where=q.slots.map(slot=>slot?'第 '+slot+' 项 · '+label(j.steps[slot-1]?.owner):'负责人 · '+label(j.leader)).join('，');
        return '<label><b>'+(i+1)+'．'+esc(q.text)+'</b><small>影响 '+esc(where)+'</small>'+
          '<textarea id="team-reply'+(i?'-'+i:'')+'" data-project="'+esc(j.id)+'" data-answer="'+esc(q.id)+'" rows="2" maxlength="2000" placeholder="在这里补充资料…">'+
          esc(replyText(j,q.id))+'</textarea></label>'+
            '<div class="reply-file">'+button('team-day-attach','补充文件','files','slim',q.id)+
            (attached(j,q).length?'<div><b>已附 '+esc(attached(j,q).map(f=>f.name+' · '+f.hash.slice(0,8)).join('，'))+'</b>'+
              '<small>点击继续才会发送，可以只附文件。已验收的其他分工保留。</small></div>':'<small>可选文字或表格片段，预览后再确认。</small>')+'</div>';
      }).join('')+'</div>';
  }
  function resumeOptions(j){
    const u=j.usage||{},funds=u.fees||{},last=j.recent?.at(-1);
    const needed=last?.localStop&&last.allocation?.revision===(j.tuningRevision||0)?last.requiredFee:0;
    const fee=needed>0&&[funds.left,funds.harnessLeft].some(x=>x!=null&&x<needed);
    const approx=u.short||0,more=approx&&j.limit+approx<=120?approx:0;
    const pro=j.proPending||[];
    return {fee,more,pro,blocked:approx&&!more,channel:u.shortages?.[0]?.driver};
  }
  function continueButton(j,answer,inactive){
    const {fee,more,blocked,pro,channel}=resumeOptions(j);
    if(channel&&ChannelView.handles(channel)){
      const ready=source().channels?.[channel]?.ready;
      return button('channelSetup',(ready?'调整授权 · ':'重新连接 ')+label(channel),'connect','primary slim',channel,busy);
    }
    if(fee)return button('team-day-limit','调整费用上限','settings','primary slim',j.id,busy);
    if(blocked)return '<small>所需轮数超过项目上限 120 轮，请先精简要求或分工。</small>';
    const canFix=!!(j.checks?.ok===false&&!j.question&&j.canCorrect);
    const action=canFix&&more?'请 AI 补交 · 增加 '+more+' 轮':more?(answer?'补充并调整轮数':'还需 '+more+' 轮 · 调整并继续'):
      pro.length?'确认模型后继续':answer?'补充并继续':canFix?'请 AI 补交':j.audit?.canShorten?'继续分段检查':'继续处理';
    return button('team-resume',action,'play','primary slim',j.id,busy||!!inactive);
  }
  function confirmResume(j,key,agreed){
    const {more,pro}=resumeOptions(j);
    const stopped=ProjectCosts.affected(j,source().channels);
    const unbounded=more?ModelScope.uncapped(j):j.uncappedNeeded||[];
    if(!more&&!pro.length&&!stopped.length&&!unbounded.length)return false;
    if(agreed.resumeAt){
      if(agreed.resumeAt!==j.updated)throw Error('项目进度或设置已变化，请重新确认。');
      return false;
    }
    const to=j.limit+more;
    const still=j.feeFen==null?'本项目未设总金额上限':'AI 费用上限仍为 '+(j.feeFen/100).toFixed(2)+' 元';
    const id=j.id,update=j.updated;
    promptChoice(unbounded.length?'本项目未设 AI 费用上限':more?'确认调整后继续':'确认当前使用的模型',
      (unbounded.length?'<p><b>'+esc(unbounded.map(label).join('、'))+'</b> 可能扣费。本项目最多 '+to+' 轮，轮数不能限定金额。可返回设置 0 元或其他金额上限。</p>':'')+
      (more?'<p>还需至少 '+more+' 轮。将项目最多轮数从 <b>'+j.limit+'</b> 调整为 <b>'+to+'</b>，仅增加所需轮数。</p>':'')+
      (pro.length?'<p>这次分工可能在'+esc(ModelScope.caption(pro))+'使用单价较高的 V4 Pro，确认后才会调用。</p>':'')+
      (stopped.length?'<p>当前金额限制会让 '+esc(stopped.join('、'))+' 在发送前暂停。其他成员仍可能先使用额度。</p>':'')+
      '<p>'+still+'。不会自动增加金额或工具授权，继续会消耗相应额度。</p>'+
      (qList(j).length?'<small>返回修改会保留正在填写的答案，不会发送。</small>':''),
      [...(unbounded.length?[['设置费用上限',()=>daily.act('limit',j.id)]]:[]),
        [unbounded.length?'确认不设金额上限'+(more?'并增加 '+more+' 轮':'')+'并继续':
          more?'确认增加 '+more+' 轮并继续':pro.length?'确认使用 Pro 并继续':'保留上限并继续',()=>
          act(key,id,{resumeAt:update,confirmPro:!!pro.length,confirmUncapped:!!unbounded.length,extend:more?{from:j.limit,to,updated:update}:undefined})]]);
    return true;
  }
  function fileState(j){
    const record=checksById.get(j.id);
    return record?.updated===j.updated?record:undefined;
  }
  function localRemedy(j){
    return !!(j.canCorrect&&(j.requirements?.formats?.length||DeliveryIntent.inferred(daily.carryText(j.brief,j.edition||{}),j.requirements?.names,(j.sources||[]).map(x=>x.name)).length)&&
      j.checks?.errors?.some(t=>/缺少指定文件|缺少.*（\.|只收到/.test(t)));
  }
  function issue(j){
    if(!['failed','paused'].includes(j.stage)||j.question||!j.checks?.errors?.length)return '';
    const errors=j.checks.errors.join(' ');
    if(/缺少指定文件|缺少.*（\.|只收到/.test(errors))return '交付要求有待核对';
    if(/只有占位|空提纲|缺少.*正文|操作逻辑/.test(errors))return '内容待补充';
    return /元|金额|预算|单价|超支|合计/.test(errors)?'金额待核对':'交付条件待核对';
  }
  function attention(j,inactive){
    const check=fileState(j),errors=j.checks?.errors||[],notes=j.checks?.notes||[];
    const changed=check?.files?.filter(f=>f.status!=='intact')||[];
    const missing=errors.filter(t=>/缺少指定文件|缺少.*（\.|只收到/.test(t));
    const priority=missing.map(t=>t.replace('缺少可编辑 PowerPoint 演示文稿（.pptx）','缺少 PPT（PowerPoint · .pptx）').replace('缺少Word 文档（.docx）','缺少 Word（.docx）').replace('缺少Excel 表格（.xlsx）','缺少 Excel（.xlsx）').replace('缺少网页（.html）','缺少 HTML（.html）'));
    const reasons=[...priority,...changed.map(f=>f.name+({missing:' 已移动或缺失',damaged:' 已损坏或无法读取，请另存原稿',changed:' 已被修改',unsafe:' 目前无法核实'}[f.status]||' 需要核实')),...errors,...notes];
    if(!reasons.length||!['done','paused','failed','waiting'].includes(j.stage))return '';
    const canEdit=localRemedy(j);
    const verb=errors.length?(missing.length?'待补交 · 文件未收齐':(issue(j)||'交付条件未满足')+' · 需修正'):changed.length?'本机文件有变化':j.saved?'文件已保存':'尚未保存';
    return '<aside class="result-alert" role="status"><b>'+esc(verb)+(errors.length?'':' · 还有 '+reasons.length+' 项请确认')+'</b>'+
      '<p>'+esc(priority.length?priority.join('、'):reasons[0])+'</p>'+
      (missing.length?'<p>'+esc(j.usage?.needed?'请 AI 补交还需至少 '+j.usage.needed+' 轮，确认后才会继续。':'请 AI 补交会使用新一轮额度。')+
        (canEdit?' 识别有误可先改份数或清单，在本机重检，不调用 AI。':'')+'</p>':'')+
      (j.canRecheck?'<p>可用当前规则复查旧稿。不会增加轮数，也不改变原要求。'+(j.mode==='direct'?'通过后保存到本机。':'通过后等你确认再交给 AI 复核。')+'</p>'+
        button('team-recheckOriginal','按原要求本机重检','shield','primary slim',j.id,busy||!!inactive):'')+
      (canEdit?button('team-editFiles','识别有误 · 本机重检','settings','slim',j.id,busy||!!inactive):'')+
      (canEdit||j.canRecheck?continueButton(j,false,inactive):'')+
      (changed.length?button('team-viewFile','查看有变化的文件','files','slim',j.result.files.indexOf(changed[0].name)):
        notes.length||errors.length?button('team-risks','查看全部核对结果','shield','slim',j.id):'')+
      '<small>'+esc(j.checks?.ok?'本机核对已完成':'本机核对待修正')+' · '+esc(j.mode==='direct'?'未另请 AI 复核':j.contentPassed?'AI 已复核':'等待 AI 复核')+' · 事实内容由你确认</small></aside>';
  }
  function progressCard(j){
    const done=j.stage==='done',stop=['paused','failed','waiting'].includes(j.stage);
    const verified=j.steps.filter(s=>s.phase==='verified').length;
    const planning=j.usage?.editable;
    const last=j.recent?.at(-1);
    const from=last?.driver?label(last.driver):label(j.leader);
    const names=j.participation?.filter(x=>x.roles.length).map(x=>label(x.driver))||[];
    const game=j.result?.files?.some(n=>/\.html?$/i.test(n))&&/贪吃蛇|网页游戏|小游戏|游戏.{0,8}(?:运行|游玩|试玩)/.test(j.brief);
    const expected=j.criteria?.names&&j.criteria?.types?DeliveryIntent.items(j.criteria).reduce((n,x)=>n+x.quantity,0):0;
    const state=done?(fileState(j)?.ok===false?'此前已保存，当前文件有变化':game?'文件已保存 · 尚未试玩':'文件已保存 · 内容待确认'):j.stage==='ended'?'已结束':j.question?'等你补充信息':
      issue(j)?issue(j):planning?'分工计划已生成，尚未派发':
      stop?({fee:'受费用上限限制',connection:'连接中断',rounds:'轮数不足',parked:'已暂停'})[j.attention]||'已停下，等待处理':
      from+' · '+stages[j.stage]?.[0];
    const remaining=j.usage?.needed;
    const suggested=/贪吃蛇|网页游戏/.test(j.brief)?'先检查源码，再在隔离环境试玩，程序未运行游戏':
      /旅行|旅游|游玩|攻略/.test(j.brief)?'出行前请核实票价、房价和开放时间':'打开成果，核对事实与文意';
    const next=done?(fileState(j)?.ok===false?'检查本机文件变化':game?'确认源码后在隔离环境试玩，程序未运行游戏':j.checks?.notes?.length?'查看待确认项和成品':suggested):
      j.stage==='ended'?'如需接着做，请先恢复进度':j.question?'在下方回答，确认后才会发送':
      j.canRecheck?'先按原要求本机重检，不增加轮数':
      localRemedy(j)?'缺文件可继续补交。识别有误可在本机重检，不增加调用':
      issue(j)==='金额待核对'?'先核对总额、分项和单价上限。需要时可调整项目要求，再决定是否补做':
      issue(j)==='内容待补充'?'先查看缺少的内容，确认后可请 AI 补交':
      j.contentPassed&&stop?'重新保存已有成果，不用重新生成':
      planning?'核对负责人、资料和费用，再决定是否执行':
      stop?j.attention==='connection'?'重新连接，确认后从中断处继续':
        j.attention==='fee'?'先核实工具和额度，调整后自行继续':
        '核对下方原因，再决定是否继续'+(remaining?'（预计至少 '+remaining+' 轮）':''):
      '暂时不用操作，需要补充时会停下';
    const kept=done?((expected?'清单要求 '+expected+' 份，':'')+'已保存 '+j.result.files.length+' 份文件'+(j.checks?.ok?'，清单已核对':'')+(j.mode==='direct'?'，未另请 AI 复核':'，已完成复核')):
      j.contentPassed?'内容已通过验收':planning?j.steps.length+' 项分工，已保存在本机':
      j.steps.length?'分工通过 '+verified+' / '+j.steps.length+(j.checks?.ok===false?'，最终交付还需修正':'，已有记录保留'):
      j.product||j.checks?'已有原稿，未覆盖磁盘文件':'需求已保留';
    const row=(key,value)=>'<div><dt>'+key+'</dt><dd>'+esc(value)+'</dd></div>';
    const needsFix=stop&&j.checks?.ok===false&&j.checks.errors?.length>0;
    const focus=fileState(j)?.ok===false?'文件已被修改、移走或无法读取，请先核对本机文件。':
      j.checks?.notes?.find(n=>/待核实|尚未核对/.test(n))||j.checks?.notes?.[0]||suggested;
    const detail=done?row('已完成',kept)+row('需你确认',game?suggested:focus):
      (needsFix?row(issue(j)==='交付要求有待核对'?'待补交':'需修正',j.checks.errors[0]):'')+
      row('下一步',next)+row(verified?'已完成':'已有结果',kept);
    return '<dl class="where-now'+(needsFix?' needs-work':done?' has-results':'')+'">'+row('现在',state)+detail+
      (names.length?row('已参与',names.join('、')):'')+'</dl>'+
      (done?'<div class="goto-delivery">'+button('team-delivery','查看成果和文件','files','primary slim',j.id)+'</div>':'');
  }
  function pendingPlan(j){
    return '<section class="plan-map"><div class="between"><strong>分工预览</strong>'+
      button('team-planDetails','查看理由和调整分工','users','link',j.id)+'</div>'+
      j.steps.map((s,i)=>'<div><b>'+esc(label(s.owner))+'</b><span>'+esc(i+1)+'　'+esc(s.title)+'</span></div>').join('')+
      '<p>复核　'+esc(label(j.reviewer||j.leader))+'　·　预计再用至少 '+j.usage.needed+' 轮　·　'+(j.feeFen==null?'未设 AI 费用上限':'AI 费用上限 '+esc(j.feeFen/100)+' 元')+'</p>'+
      ((j.sources||[]).some(f=>!f.revoked)?j.sources.filter(f=>!f.revoked).map(f=>'<p>'+esc(f.name)+' → '+esc(f.allow.map(label).join('、'))+'</p>').join(''):'<p>这次没有附加资料。</p>')+'</section>';
  }
  function project(j){
    if(['draft','queued','cancelled'].includes(j.stage))return daily.parked(j,badge);
    const direct=j.mode==='direct';
    const ended=j.stage==='ended',done=j.stage==='done',held=['failed','paused','waiting'].includes(j.stage),inactive=source().busy&&source().busy!==j.id;
    const n=j.steps.filter(s=>s.phase==='verified').length;
    const count=done?5:j.contentPassed?4:!j.steps.length?0:n<j.steps.length?1:j.stage==='exporting'?4:j.stage==='final'?3:2;
    const total=j.steps.reduce((v,s)=>v+s.passes,0)+j.passes;
    const questions=qList(j);
    const showQuestions=held&&questions.length>0;
    const dsh=source().channels?.dsh;
    // An expired native grant can be renewed without losing the open project.
    // Only offer this path for a prior native session, never a chat handoff.
    const reconnect=held&&!showQuestions&&!j.contentPassed&&dsh?.mode==='off'&&dsh.installed==='installed'&&
      j.usage?.shortages?.some(r=>r.driver==='dsh')&&
      ['DeepSeek Harness · Flash','DeepSeek Harness · V4 Pro'].includes(j.recent?.findLast(t=>t.driver==='dsh'&&t.model)?.model);
    const reviewer=j.reviewer||j.leader;
    const which=TeamGuide.reviewed(j);
    return '<section class="panel team-current">'+daily.modelBar(j,!done&&!ended&&!held&&!j.contentPassed&&j.stage!=='exporting',busy)+attention(j,inactive)+progressCard(j)+workingList(j)+formatNotice(j)+projectMoney(j)+'<div class="between"><div class="row">'+badge(j)+'<b>'+esc(label(j.leader))+' 负责</b>'+
      '<small>第 '+esc(j.editionNo||1)+' 版 · '+esc(which)+'</small></div><small>'+time(j.updated)+' 更新</small></div>'+
      (j.assignment&&!j.usage?.editable?'<p class="roles-confirmed">约定分工　'+esc(WorkIntent.caption(j.assignment))+'</p>':'')+
      (j.usage?.editable?pendingPlan(j):ended?'<p>结束时已通过 '+n+' / '+j.steps.length+' 项分工。'+esc(j.endedFrom?.message||'')+'</p>':direct?'<div class="crew-track direct">'+chips(done?3:j.checks?.ok?2:j.checks?1:0,['制作成果','本机检查','保存文件'])+'</div>':
      '<div class="crew-track">'+chips(count,['安排分工','执行与检查','整合成果','最后检查','交付'])+'</div>')+
      '<div class="crew-notice'+(held?' held':'')+'">'+
      (showQuestions?questionsFor(j):j.usage?.editable&&j.attention==='parked'?'<div>确认后才会派发。也可以结束并保留计划。</div>':
        '<div role="status">'+icon(held?'alert':done?'done':'activity',18)+esc(ProjectCosts.message(j))+'</div>')+
      (ended?button('team-day-reopen','恢复进度，不自动发送','back','slim',j.id,busy):reconnect?button('channelNative','重新连接 Harness','connect','primary slim','dsh',busy||dsh.busy):
        done||held&&(j.contentPassed||localRemedy(j)||j.canRecheck)?'':held?continueButton(j,showQuestions,inactive)+
        (j.audit?.canShorten?button('team-shorten','缩短后重新整合','note','slim',j.id,busy||!!inactive):''):
        '')+'</div>'+
      (held&&!j.contentPassed?j.members.filter(id=>!(reconnect&&id==='dsh')&&ChannelView.handles(id)&&!source().channels?.[id]?.ready&&
        (id===j.leader||id===reviewer||!j.steps.length||j.steps.some(s=>s.owner===id&&s.phase!=='verified')))
        .map(id=>button('channelSetup','重新连接 '+label(id),'connect','link',id)).join(''):'')+
      (held?button('team-day-end','结束并保留记录','archive','link',j.id,busy):'')+
      (held&&j.review?.changes?'<p>总验收意见　'+esc(j.review.changes)+'</p>':'')+
      daily.budget(j)+TeamGuide.usage(j,busy,source().channels)+
      (j.passes?revisions(j.root,'root'):'')+
      (j.changes?.length?'<details class="crew-extra" data-open="changes"'+(done?'':' open')+'><summary>要求已更新 '+j.changes.length+' 次</summary>'+
        j.changes.map(x=>'<p><b>'+esc(x.author)+' · '+(x.affects?.length?'影响第 '+esc(x.affects.join('、'))+' 项':j.mode==='direct'?'更新本次交付':'影响整个项目')+'</b><br>'+esc(x.text)+'</p>').join('')+'</details>':'')+
      (!done&&!ended&&j.root&&j.stage!=='exporting'&&!j.contentPassed?button('change','调整整个项目的要求','note','link',j.root):'')+'</section>'+
      (ended?'':TeamGuide.result(j,fileState(j),busy))+daily.references(j)+
      '<section class="panel crew-evidence">'+checks(j)+manifest(j)+TeamGuide.answers(j)+TeamGuide.people(j)+
      (done||ended?'<div class="between">'+button('team-edition','按原要求新建一版','plus','link',j.id,busy)+
        button('team-template-project','另存任务模板','note','link',j.id,busy)+
        button('team-day-archive',j.archived?'移出归档':'归档项目','archive','link',j.id,busy)+'</div>':'')+'</section>'+
      (j.steps.length?'<section class="panel">'+cap('大家在做什么','<b class="crew-count">'+n+' / '+j.steps.length+' 项已通过'+(total?'　退回修改 '+total+' 次':'')+'</b>')+
        j.steps.map((s,i)=>line(s,i,j)).join('')+'</section>':'')+
      '<section class="panel crew-log"><details data-open="history"><summary>'+(direct?'查看处理经过':'查看分工、验收和返工经过')+'</summary>'+
      (j.timeline.length?j.timeline.slice().reverse().map(e=>'<div>'+time(e.ts,'time')+'<span>'+esc(e.text)+'</span></div>').join(''):'<p>负责人正在准备计划。</p>')+
      (j.root?button('detail','查看项目总记录','right','link',j.root):'')+'</details>'+
      '<details data-open="sessions"><summary>哪些 AI 参与了这次工作</summary>'+
      j.recent.slice().reverse().map(t=>'<div>'+time(t.at,'time')+'<span>'+esc(label(t.driver))+' · '+esc(t.model||(t.localStop?'本机拦下':'正在连接'))+
        ' · '+esc(t.label)+(t.slot?'（第 '+Number(t.slot)+' 项）':'')+' · '+
        ({completed:'已结束',failed:'未完成',interrupted:'已中断',running:'进行中'}[t.state]||'')+daily.allocation(t)+'</span></div>').join('')+
      '</details></section>';
  }
  function history(items){return daily.history(items,selected,badge);}
  function mount(){
    const data=source();
    if(!newProject&&!pick())selected=data.busy||data.projects.find(x=>!x.archived&&x.stage!=='cancelled')?.id||'';
    const j=pick();
    last=JSON.stringify(data);
    if(j?.compact){
      $('body').innerHTML='<div class="begin" role="status">正在读取这个项目…</div>';
      sync();return;
    }
    $('body').innerHTML=title(j?'项目进度':'自动分工',j?'查看正在做的事、需要补充的资料和最终成果。':'提出一个需求，负责人会分配工作、检查并整合。',
      j?button('team-new','新建项目','plus','primary'):'')+
      '<div id="team-problem" class="caution"'+(data.problem?'':' hidden')+'>'+esc(data.problem||'')+'</div>'+
      '<div class="team-grid'+(data.projects.length?'':' solo')+'"><div id="team-view">'+(j?project(j):setup())+'</div>'+
      history(data.projects)+'</div>';
    if(!j)showOptions();
  }
  function update(){
    if(!visible()||last===JSON.stringify(source()))return;
    if($('team-brief')){
      if(!busy&&!loading)showOptions();
      refreshList();last=JSON.stringify(source());
      return;
    }
    if(busy)return;
    const j=pick();
    if($('team-reply')&&j&&qList(j).length&&document.activeElement?.dataset?.answer){
      remember();
      // Defer just the editor, not the progress list. The feed may be
      // unchanged on the next poll, so flush deferred edits on focusout.
      refreshList();return;
    }
    remember();
    const expanded=[...document.querySelectorAll('#team-view details[open]')].map(d=>d.dataset.open);
    const scroll=$('body').scrollTop;
    const view=$('team-view');
    if(view&&j&&!j.compact&&document.querySelector('.crew-history')){
      last=JSON.stringify(source());
      view.innerHTML=project(j);
      const problemBox=$('team-problem');
      if(problemBox){problemBox.hidden=!source().problem;problemBox.textContent=source().problem||'';}
      refreshList();
    }else mount();
    for(const el of document.querySelectorAll('#team-view details'))if(expanded.includes(el.dataset.open))el.open=true;
    $('body').scrollTop=scroll;
  }
  function change(el){
    if(el.dataset.quick){toggleFile(el);return;}
    if(daily.change(el)){
      if(el.id==='strict-team'){showOptions();$('strict-team')?.focus({preventScroll:true});}
      return;
    }
    if(!options||busy)return;
    const id=el.dataset.teamId,model=el.dataset.teamModel;
    const assigned=daily.state().data.assignment;
    if(assigned&&(id&&WorkIntent.participants(assigned).includes(id)&&!el.checked||
        el.id==='team-reviewer'&&assigned.reviewer&&el.value!==assigned.reviewer||
        el.id==='team-leader'&&assigned.leader&&el.value!==assigned.leader)){
      lastSetup='';showOptions();toast('此人已被点名。要换人，请先解除点名分工。');return;
    }
    if(id||model||el.id==='team-reviewer'||el.id==='team-leader')daily.lock();
    if(el.id==='team-leader'){
      const local=catalog.find(c=>c.id===el.value)?.local;
      if(local&&!assigned&&!catalog.find(c=>c.id===owner())?.local)options.members=[];
      if(assigned?.reviewer){options.reviewer=assigned.reviewer;delete options.pendingReviewer;}
      else if(options.reviewer===options.leader&&!options.pendingReviewer)options.reviewer=el.value;
      else if(options.reviewer===el.value&&options.leader!==el.value){
        options.pendingReviewer=el.value;
        options.reviewer='';
      }
      options.leader=el.value;
      options.members=[...new Set([...options.members,el.value].filter(Boolean))];
      if(local)expanded=true;
    }else if(el.id==='team-reviewer'){
      options.reviewer=el.value;
      delete options.pendingReviewer;
    }else if(id){
      options.members=options.members.filter(a=>a!==id);
      if(el.checked)options.members.push(id);
    }else if(model)options.models[model]=el.value;
    else return;
    if(options.reviewer&&!options.members.includes(options.reviewer)){
      options.pendingReviewer=options.reviewer;options.reviewer='';
    }
    if(options.pendingReviewer&&options.members.includes(options.pendingReviewer)&&options.pendingReviewer!==owner()&&
      catalog.some(c=>c.id===options.pendingReviewer&&c.ready&&(!c.local||c.models.includes(options.models[c.id])))){
      options.reviewer=options.pendingReviewer;delete options.pendingReviewer;
    }
    showOptions();
    if(el.id)$(el.id)?.focus({preventScroll:true});
    else document.querySelector(model?'[data-team-model="'+model+'"]':'[data-team-id="'+id+'"]')?.focus({preventScroll:true});
  }
  function show(id){
    remember();newProject=!id;selected=id||'';
    mount();$('body').scrollTop=0;
  }
  async function act(key,id,agreed={}){
    if(busy)return;
    if(key==='team-decide'){
      const choice=pendingChoice;
      if(choice?.validate&&!choice.validate(String(id)))return;
      pendingChoice=null;
      remember();$('modal').close();
      if(!choice||choice.snapshot!==JSON.stringify([epoch,brief,requirements,options,daily.state().data]))
        throw Error('需求或分工已变化，请重新确认。');
      return choice.choices[Number(id)][1]();
    }
    if(key.startsWith('team-template-'))return templates.act(key.slice(14),id);
    if(key==='team-fileRules')return editRules();
    if(key==='team-confirmRules')return applyRules();
    if(key==='team-assign')return confirmRoles();
    if(key==='team-unassign'){daily.assign(undefined);lastSetup='';showOptions();toast('已解除点名要求，可以自行选择分工。');return;}
    if(key==='team-plan'){
      if(daily.mode()!=='team'||source().busy)throw Error('当前不能生成新分工，请先检查项目和工作方式。');
      return act('team-start','',{planOnly:true});
    }
    if(key==='team-fillBrief'||key==='team-addBudget'){
      remember();
      const state=daily.state().data,text=daily.carryText(brief);
      const plan=planDetails(text,requirements.names||'',DeliveryIntent.outputs(text,state.items.map(f=>f.name)),state);
      if(key==='team-fillBrief')return fillBrief(plan);
      if(plan.recommendation)return appendConditions(ProjectChecklist.sheetOption);
      return previewRequest();
    }
    if(key==='team-editFiles')return editOutput(id?pick():null);
    if(key==='team-recheckOriginal'){
      const j=pick();
      if(!j?.canRecheck||id!==j.id)throw Error('项目已更新，请重新打开。');
      await window.relay.team('recheckOriginal',{id:j.id,updated:j.updated});
      last='';await sync();update();toast('已按原要求重新核对，未向 AI 发送请求。');return;
    }
    if(key==='team-delivery'||key==='team-planDetails'){
      if(id!==pick()?.id)throw Error('项目已切换，请重新打开。');
      const node=document.querySelector(key==='team-delivery'?'.team-result':'.adjust-plan');
      if(node){node.tabIndex=-1;node.focus({preventScroll:true});node.scrollIntoView({block:'start'});}
      return;
    }
    if(key==='team-launchOffice'){
      const j=pick(),index=Number(id);
      if(!j||j.stage!=='done'||!Number.isInteger(index)||!j.result?.files[index])throw Error('请重新选择已完成的文件。');
      try{await window.relay.team('openOffice',{id:j.id,updated:j.updated,index});}
      catch(e){if(pick()?.id===j.id)await act('team-checkFiles',j.id);throw e;}
      return;
    }
    if(key==='team-risks'){
      const block=document.querySelector('.delivery-checks');
      if(block){const details=block.querySelector('details');if(details)details.open=true;block.tabIndex=-1;block.focus();block.scrollIntoView({block:'center'});}
      return;
    }
    if(key==='team-viewModels'){
      const j=pick();
      if(!j||j.id!==id||!(j.contentPassed||['done','ended','exporting'].includes(j.stage)))throw Error('项目进度已更新，请重新打开。');
      return daily.modelHistory(j);
    }
    if(key.startsWith('team-view'))return reader.act(key,id);
    if(key.startsWith('team-day-'))return daily.act(key.slice(9),id);
    if(key==='team-new'||key==='team-show')return show(id);
    if(key==='team-filter'){
      tab=id;updateProgress();
      document.querySelector('.project-tabs [aria-pressed=true]')?.focus({preventScroll:true});return;
    }
    if(key==='team-config'||key==='team-collapse'){
      expanded=key==='team-config'&&!expanded;
      showOptions();
      if(expanded){
        const first=$('team-advanced').querySelector('button:not(:disabled)')||$('project-limit');
        first.focus({preventScroll:true});$('team-advanced').scrollIntoView({block:'start'});
      }
      else $('team-brief').focus();
      return;
    }
    if(key==='team-edition'||key==='team-newTuning'){
      if($('modal').open)$('modal').close();
      const j=pick();
      if(!j||j.id!==id||!['done','ended'].includes(j.stage))throw Error('请先选中已完成或结束的项目。');
      if(!agreed.replace&&confirmReplace(()=>act(key,id,{replace:true})))return;
      const next=j.brief;
      if(next.length>9900)throw Error('变更较多，请整理最终要求后新建。');
      daily.copy(j);brief=next+'\n';
      options={leader:j.leader,reviewer:j.reviewer,members:[...j.members],models:{...j.models}};catalog=null;
      if(j.sources?.some(s=>!s.revoked))toast('已复制要求。请逐份确认上版资料。');
      requirements=structuredClone(j.requirements||{});
      show('');$('team-brief').focus();
      if(key==='team-newTuning')return daily.act('ai','');
      return;
    }
    if(key==='team-example'){
      const el=$('team-brief');
      if(el.value.trim())throw Error('需求框已有内容，示例不会覆盖你的文字。');
      el.value='为周六 15 点的社区读书会做一张可打印的单页网页。地点在二楼阅览室，三组分别有 8、6、5 人，另留 2 个座位。请列出座位安排，写一份简短的入场通知。';
      typed(el);el.focus();return;
    }
    if(key==='team-scan'){await scan();return;}
    if(key==='team-folder'||key==='team-copy'){
      try{
        if(key==='team-folder'&&pick()?.id===id)await window.relay.team('browseFolder',{id,updated:pick().updated});
        else await window.relay.team(key.slice(5),{id});
      }
      catch(e){
        if(key==='team-folder')await act('team-checkFiles',id);
        throw e;
      }
      if(key==='team-copy')toast('已复制正文。');
      return;
    }
    remember();
    const creating=['team-start','team-draft','team-enqueue'].includes(key);
    if(creating&&!brief.trim()&&(key!=='team-draft'||!dirty())){$('team-brief').focus();throw Error('先写下想要的成果。');}
    const submit=creating?daily.input(options,key==='team-draft'):null;
    if(creating&&!brief.trim())submit.settingsOnly=true;
    if(creating&&key!=='team-draft'&&preflight(key,submit,agreed))return;
    if(creating&&agreed.planOnly)submit.planOnly=true;
    if(creating&&$('toast')?.textContent==='已更新这次需求。')$('toast').hidden=true;
    if(['team-resume','team-shorten'].includes(key)){
      const j=pick();
      if(!j||j.id!==id||j.compact)throw Error('项目已切换，请重新打开。');
      if(qList(j).length&&!qList(j).some(q=>response(j,q)))throw Error('请先回答至少一个问题，或补充对应的文件。');
      const textGuard=j.feeConflict||DeliveryIntent.feeGuard(qList(j).map(q=>response(j,q)).join('\n'),j.feeFen);
      if(textGuard){
        promptChoice('先核对项目的 AI 上限','<p>'+esc(textGuard.message)+'</p><p>旧回答和未发送内容会保留。修改设置不会自动继续。</p>',
          [['核对设置',()=>daily.act('limit',j.id)],...(textGuard.max===0?[[ '按 0 元限制',async()=>{
            await window.relay.team('setLimit',{id:j.id,limit:j.limit,feeFen:0});
            await sync();toast('已设 0 元。请核对成员后再继续。');
          }]]:[])]);
        return;
      }
      if(confirmResume(j,key,agreed))return;
    }
    const mark=epoch,submitted=brief;
    busy=true;
    if($('team-options'))showOptions();
    let refresh=false,arrive=false;
    try{
      if(key==='team-save'){
        await window.relay.team('preferences',options);toast('下次建项目会沿用这组选择。');return;
      }
      if(key==='team-checkFiles'){
        const check=await window.relay.team('checkFiles',{id});
        if(mark!==epoch)return;
        checksById.set(id,{...check,at:new Date().toISOString(),updated:pick()?.updated}); last='';
        refresh=true;
        toast(check.ok?'文件均与验收版一致。':'发现变化，原文件已保留。',!check.ok);
        return;
      }
      const answers=Object.fromEntries(qList(pick()||{}).map(q=>[q.id,response(pick(),q)]).filter(([,v])=>v.trim()));
      const adjust={'team-combine':{combine:true},'team-restore':{restore:true},
        'team-owners':{owners:[...document.querySelectorAll('[data-owner]')].map(e=>e.value)}};
      const result=creating?await window.relay.team(key.slice(5),{...submit,brief,requirements}):
        Object.hasOwn(adjust,key)?await window.relay.team('adjust',{id,...adjust[key]}):
        await window.relay.team(key==='team-shorten'?'resume':key.slice(5),{id,answers,confirmPro:!!agreed.confirmPro,confirmUncapped:!!agreed.confirmUncapped,extend:agreed.extend,resumeAt:agreed.resumeAt,shorten:key==='team-shorten'});
      if(mark!==epoch||!result)return;
      selected=result.id;newProject=false;
      if(creating){
        brief='';requirements={};daily.clear();tab='';expanded=false;arrive=true;
        if(key==='team-draft')toast('已保存在本机，尚未发送。');
        if(key==='team-enqueue')toast('已加入排队，可以在开始前取消。');
      }
      if(key==='team-resume')for(const q of Object.keys(answers))replies.delete(qKey(id,q));
      if(key==='team-saveCopy'||key==='team-saveAs'){
        checksById.delete(id);toast('已保存并核对新副本，原文件保留。');
      }
      refresh=true;
      await sync();
    }finally{
      if(mark===epoch){
        busy=false;
        if(refresh&&currentPage()==='home'&&arrive){
          // Drop only the submitted draft before navigating away.
          if($('team-brief')?.value===submitted){
            $('team-brief').value='';
            for(const key of ['names','columns','numbers'])if($('team-'+key))$('team-'+key).value='';
          }
          openProject(selected);
        }else if(refresh&&currentPage()==='team'){
          mount();
          if(key==='team-checkFiles')document.querySelector('.checked-files')?.scrollIntoView({block:'nearest'});
          else $('body').scrollTop=0;
        }else if(visible()){showOptions();if(currentPage()==='team')update();}
      }
    }
  }
  function updateProgress(){
    const host=$('home-projects');
    if(!host)return;
    const html=TeamGuide.progress(source().projects,tab,badge);
    if(host.innerHTML!==html)host.innerHTML=html;
  }
  function home(){
    const data=source();
    return (data.problem?'<div class="caution">'+esc(data.problem)+'</div>':'')+setup(true)+'<div id="home-projects"></div>';
  }
  document.addEventListener('focusout',event=>{
    if(event.target.id!=='project-search'&&!event.target.dataset?.answer)return;
    const mark=epoch;
    setTimeout(()=>{if(mark===epoch&&currentPage()==='team'&&visible())update();},0);
  });
  function typed(el){
    // Replacing a brief must not silently carry a previous opt-out.
    // Keep controls when appending context or filling missing information.
    if(el.id==='team-brief'&&brief.trim()&&el.value!==brief&&!el.value.includes(brief.trim())){
      const prev=brief.trim(),next=el.value.trim();
      let left=0,right=0;
      while(left<Math.min(prev.length,next.length)&&prev[left]===next[left])left++;
      while(right<Math.min(prev.length,next.length)-left&&prev.at(-1-right)===next.at(-1-right))right++;
      if(!next||(left+right)<Math.min(prev.length,next.length)*.75){
        const state=daily.state().data;
        delete state.ignoredFiles;delete requirements.formats;delete requirements.fileCounts;
      }
    }
    if(['team-brief','team-names'].includes(el.id))remember();
    if(daily.typed(el)&&['team-brief','team-names'].includes(el.id))showOptions();
    if(['team-brief','team-names','project-limit'].includes(el.id))previewRequest();
  }
  function closePatch(){
    remember();
    const pending={replies:[...replies].map(([key,value])=>{const [id,question]=key.split('|');return {id,question,value};})};
    if(busy)return {busy:true};
    if(dirty()){
      try{pending.draft={...daily.input(options,true),brief,settingsOnly:!brief.trim(),requirements};}
      catch(e){pending.error=e.message;}
    }
    return pending;
  }
  return {typed,chooseTool,closePatch,scan,readyFor:id=>catalog?.some(c=>c.id===id&&c.ready),currentId:()=>selected,mount,update,act,change,remember,reset,home,show,showOptions,readiness,updateProgress};
}
