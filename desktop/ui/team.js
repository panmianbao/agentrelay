'use strict';
// The setup form and the live view are separate. Incoming work never replaces
// a focused text area or re-enables a provider the user just turned off.
function createTeamBoard({modal,current,events,visible,sync,toast,problem,currentPage,openProject}){
  const stages={draft:['草稿','gray'],queued:['排队中','blue'],cancelled:['已取消','gray'],planning:['在做计划','blue'],working:['正在处理','blue'],reviewing:['正在检查','blue'],
    merging:['正在整合','blue'],final:['最后检查','blue'],exporting:['保存文件','blue'],
    done:['已完成','green'],failed:['需要关注','red'],paused:['已暂停','gold'],waiting:['等你补充','gold']};
  const phases={queued:'等待开始',running:'正在做',delivered:'等负责人检查',reviewing:'正在检查',
    verified:'已通过',waiting:'等你补充',rework:'退回修改',paused:'已暂停'};
  const badge=j=>pill(...(stages[j.stage]||['等候','gray']));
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
  const qList=j=>j.questions?.length?j.questions:j.question?[{...j.question,id:'legacy',slots:[j.question.slot]}]:[];
  const qKey=(id,q)=>id+'|'+q;
  function refreshList(){
    const holder=document.querySelector('.crew-history');
    if(!holder)return;
    const scroll=holder.scrollTop;
    holder.outerHTML=history(source().projects);
    const next=document.querySelector('.crew-history');
    if(next)next.scrollTop=scroll;
  }
  const daily=createDailyBoard({modal,toast,problem,choice:()=>options,pick,source,show,sync,remember,epoch:()=>epoch,
    render:()=>{
      const host=$('team-brief')?.closest('.team-create');
      if(!host)return;
      lastSetup='';expanded=false;
      host.outerHTML=setup(currentPage()==='home');showOptions();daily.list();
    },
    refresh:refreshList,
    edit:(j,apply)=>{
      if((brief.trim()||daily.dirty())&&daily.draft()!==j.id)throw Error('新建项目里还有未保存的需求。请先保存，以免覆盖。');
      if(daily.draft()===j.id){show('');return;}
      apply();options={leader:j.leader,reviewer:j.reviewer,members:[...j.members],models:{...j.models}};
      brief=j.brief;requirements={...j.requirements};catalog=null;lastSetup='';
      show('');$('team-brief')?.focus();
    }
  });
  function remember(){
    if($('team-brief')){
      brief=$('team-brief').value;
      for(const key of ['names','columns','numbers'])requirements[key]=$('team-'+key)?.value||'';
    }
    for(const el of document.querySelectorAll('[data-answer]'))
      replies.set(qKey(el.dataset.project,el.dataset.answer),el.value);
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
    const locked=daily.config(options).strictTeam;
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
          showOptions();readiness();
        }
      }
    }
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
    const c=catalog.find(c=>c.id===host.dataset.driver);
    host.innerHTML=c?TeamGuide.roster(c,true):'';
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
    const key=JSON.stringify([catalog,options,mode,source().busy,source().channels,source().problem,busy,open]);
    if(key===lastSetup&&box.querySelector('#team-leader'))return;
    lastSetup=key;
    box.innerHTML=TeamGuide.form(catalog,mode.settings,source(),busy,open,mode);daily.list();
    const config=box.querySelector('[data-act="team-config"]');
    config.setAttribute('aria-controls','team-advanced');
    config.setAttribute('aria-expanded',String(open));
  }
  function setup(home=false){
    return '<section class="panel team-create'+(home?' composer':'')+'"><div class="between"><div class="intro-line">'+
      (home?'<h1>想让 AI 做什么？</h1>':'<h2>想让 AI 做什么？</h2>')+
      '</div>'+
      (home?button('try-project','体验一次自动分工','play','try-offline'):'')+'</div>'+daily.bar(brief)+
      '<div class="brief-frame"><textarea rows="3" maxlength="10000" id="team-brief" aria-label="项目需求" aria-describedby="team-estimate" placeholder="例如，帮我安排读书会的座位，做一份入场通知和人数表。">'+esc(brief)+'</textarea>'+daily.helpers()+'</div><div id="chosen-materials" hidden></div>'+
      '<div id="team-options"></div>'+
      '<details class="crew-extra requirements"'+(Object.values(requirements).some(Boolean)?' open':'')+'><summary>指定交付要求（可选）</summary>'+
      '<p>只填需要的项目。'+(daily.mode()==='direct'?'程序检查文件和指定的数字。':'程序会先核对，再由 AI 检查内容。')+'请自行确认文风与资料真实性。</p>'+
      '<label>必须交付的文件<input id="team-names" maxlength="1400" value="'+esc(requirements.names||'')+'" placeholder="例如 notice.html，seats.csv"></label>'+
      '<label>同一份表格或数据文件的必备列<input id="team-columns" maxlength="500" value="'+esc(requirements.columns||'')+'" placeholder="例如 组别，人数，座位数"></label>'+
      '<label>核对数字（每行一项）<textarea rows="2" id="team-numbers" maxlength="700" placeholder="例如 总座位=8+6+5+2">'+esc(requirements.numbers||'')+'</textarea></label></details></section>';
  }
  function checks(j){
    if(!j.criteria&&!j.checks)return '';
    const c=j.criteria||{},report=j.checks,fail=report&&!report.ok;
    const rules=[...(c.names||[]),...(c.types||[]).filter(t=>!c.names?.some(n=>n.endsWith('.'+t))).map(t=>t.toUpperCase()),
      ...(c.columns?.length?['必备列 '+c.columns.join('、')]:[]),...(c.numbers||[]).map(n=>n.label+' = '+n.value)];
    return '<div class="delivery-checks"><div class="buttons">'+
      pill(report?(fail?'程序检查有问题':'程序检查通过'):'等待程序检查',report?(fail?'gold':'green'):'gray')+
      (j.mode==='direct'?pill('未另请 AI 复核'):pill(j.contentPassed?'内容已通过':label(j.reviewer||j.leader)+' 复核',j.contentPassed?'green':'gray'))+
      pill(j.saved?'已保存并读回 '+j.saved.count+' 个文件':'还没保存',j.saved?'green':'gray')+'</div>'+
      (rules.length?'<p>要核对的内容　'+esc(rules.join(' · '))+'</p>':'')+
      (report?'<details data-open="checks"'+(fail?' open':'')+'><summary>程序检查了什么</summary>'+
        report.items.map(x=>'<p>'+esc(x.ok?'已核对　'+x.label:'待修改　'+x.detail)+'</p>').join('')+'</details>':'')+
      (j.audit?'<details data-open="segments"><summary>分段复核已通过 '+j.audit.done.length+' / '+j.audit.total+' 段 · '+
        (j.audit.cross?'整体已核对':'等待整体核对')+'</summary>'+j.audit.done.map(p=>'<p><b>'+esc(p.name)+
        '　'+(p.start+1)+'–'+p.end+'</b><br>'+esc(p.report)+'</p>').join('')+'</details>':'')+
      '<small>请你确认文风和资料真实性。程序只核对列出的条件，不运行生成的代码。</small></div>';
  }
  const manifest=j=>'<details data-open="request" class="crew-extra"><summary>我的原始需求</summary><p class="team-pre">'+esc(j.brief)+'</p></details>';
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
    const stage=held&&s.phase==='running'?'已暂停':phases[s.phase]||'等待';
    const description=done?s.review?.report:fix?s.review.changes:s.phase==='queued'&&s.needs.length?
      '等第 '+s.needs.join('、')+' 项检查通过后开始。':s.progress||s.why;
    return '<article class="crew-unit'+(done?' done':fix?' fix':'')+'"><i>'+(done?icon('check',17):i+1)+'</i><div>'+
      '<div class="between"><h3>'+esc(s.title)+'</h3>'+pill(stage,done?'green':fix?'gold':s.phase==='queued'?'gray':'blue')+'</div>'+
      '<div class="crew-by">'+esc(label(s.owner))+a+'</div><p>'+esc(description)+'</p>'+
      '<div class="crew-links"><details data-open="unit'+i+'"><summary>为什么这样分</summary><p>'+esc(s.why)+'</p>'+
      '<b>怎样算做好</b><p>'+esc(s.acceptance)+'</p></details>'+
      (s.id?button('detail','看工作记录','right','link',s.id):'')+
      (s.previous?button('detail','查看变更前的版本','clock','link',s.previous):'')+
      (s.id&&j.stage!=='done'&&j.stage!=='exporting'?button('change','调整这项要求','note','link',s.id):'')+'</div>'+
      (s.passes?revisions(s.id,i):'')+'</div></article>';
  }
  function questionsFor(j){
    const all=qList(j);
    if(!all.length)return '';
    return '<div class="reply-card"><h3>'+all.length+' 个问题等你补充</h3>'+
      (all.length>1?'<p>可以一起提交，也可以先填知道的。只会继续资料齐全的分工。</p>':'')+
      all.map((q,i)=>{
        const where=q.slots.map(slot=>slot?'第 '+slot+' 项 · '+label(j.steps[slot-1]?.owner):'负责人 · '+label(j.leader)).join('，');
        return '<label><b>'+(i+1)+'．'+esc(q.text)+'</b><small>影响 '+esc(where)+'</small>'+
          '<textarea id="team-reply'+(i?'-'+i:'')+'" data-project="'+esc(j.id)+'" data-answer="'+esc(q.id)+'" rows="2" maxlength="2000" placeholder="在这里补充资料…">'+
          esc(replies.get(qKey(j.id,q.id))||'')+'</textarea></label>';
      }).join('')+'</div>';
  }
  function project(j){
    if(['draft','queued','cancelled'].includes(j.stage))return daily.parked(j,badge);
    const direct=j.mode==='direct';
    const done=j.stage==='done',held=['failed','paused','waiting'].includes(j.stage),inactive=source().busy&&source().busy!==j.id;
    const n=j.steps.filter(s=>s.phase==='verified').length;
    const count=done?5:j.contentPassed?4:!j.steps.length?0:n<j.steps.length?1:j.stage==='exporting'?4:j.stage==='final'?3:2;
    const total=j.steps.reduce((v,s)=>v+s.passes,0)+j.passes;
    const questions=qList(j);
    const showQuestions=held&&questions.length>0;
    const shortage=j.usage?.shortages?.length;
    const reviewer=j.reviewer||j.leader;
    const which=direct?'直接做 · 只在本机检查文件':reviewer===j.leader?'负责人分轮检查':label(reviewer)+' 单独复核';
    return '<section class="panel team-current"><div class="between"><div class="row">'+badge(j)+'<b>'+esc(label(j.leader))+' 负责</b>'+
      '<small>'+esc(which)+'</small></div><small>'+time(j.updated)+' 更新</small></div><h2>'+esc(j.title)+'</h2>'+
      (direct?'<div class="crew-track direct">'+chips(done?3:j.checks?.ok?2:j.checks?1:0,['制作成果','本机检查','保存文件'])+'</div>':
      '<div class="crew-track">'+chips(count,['安排分工','执行与检查','整合成果','最后检查','交付'])+'</div>')+
      '<div class="crew-notice'+(held?' held':'')+'">'+
      (showQuestions?questionsFor(j):'<div role="status">'+icon(held?'alert':done?'done':'activity',18)+esc(j.message)+'</div>')+
      (done||held&&j.contentPassed?'':held?button('team-resume',showQuestions?'补充并继续':j.audit?.canShorten?'继续分段检查':'继续处理','play','primary slim',j.id,busy||!!inactive||!!shortage&&!showQuestions)+
        (j.audit?.canShorten?button('team-shorten','缩短后重新整合','note','slim',j.id,busy||!!inactive):''):
        button('team-pause','暂停','pause','slim',j.id,busy))+'</div>'+
      (held&&!j.contentPassed?j.members.filter(id=>ChannelView.handles(id)&&!source().channels?.[id]?.ready&&
        (id===j.leader||id===reviewer||!j.steps.length||j.steps.some(s=>s.owner===id&&s.phase!=='verified')))
        .map(id=>button('channelSetup','重新连接 '+label(id),'connect','link',id)).join(''):'')+
      (held&&j.review?.changes?'<p>总验收意见　'+esc(j.review.changes)+'</p>':'')+
      daily.budget(j)+TeamGuide.usage(j,busy,source().channels)+
      (j.passes?revisions(j.root,'root'):'')+
      (j.changes?.length?'<details class="crew-extra" data-open="changes" open><summary>要求已更新 '+j.changes.length+' 次</summary>'+
        j.changes.map(x=>'<p><b>'+esc(x.author)+' · 影响第 '+esc(x.affects.join('、'))+' 项</b><br>'+esc(x.text)+'</p>').join('')+'</details>':'')+
      (!done&&j.root&&j.stage!=='exporting'&&!j.contentPassed?button('change','调整整个项目的要求','note','link',j.root):'')+'</section>'+
      TeamGuide.result(j,checksById.get(j.id),busy)+daily.references(j)+
      '<section class="panel crew-evidence">'+checks(j)+manifest(j)+TeamGuide.answers(j)+TeamGuide.people(j)+
      (done?'<div class="between">'+button('team-edition','按原要求新建一版','plus','link',j.id,busy)+
        button('team-day-archive',j.archived?'移出归档':'归档项目','archive','link',j.id,busy)+'</div>':'')+'</section>'+
      (j.steps.length?'<section class="panel">'+cap('大家在做什么','<b class="crew-count">'+n+' / '+j.steps.length+' 项已通过'+(total?'　退回修改 '+total+' 次':'')+'</b>')+
        j.steps.map((s,i)=>line(s,i,j)).join('')+'</section>':'')+
      '<section class="panel crew-log"><details data-open="history"><summary>'+(direct?'查看处理经过':'查看分工、验收和返工经过')+'</summary>'+
      (j.timeline.length?j.timeline.slice().reverse().map(e=>'<div>'+time(e.ts,'time')+'<span>'+esc(e.text)+'</span></div>').join(''):'<p>负责人正在准备计划。</p>')+
      (j.root?button('detail','查看项目总记录','right','link',j.root):'')+'</details>'+
      '<details data-open="sessions"><summary>哪些 AI 参与了这次工作</summary>'+
      j.recent.slice().reverse().map(t=>'<div>'+time(t.at,'time')+'<span>'+esc(label(t.driver))+' · '+esc(t.model||'正在连接')+
        ' · '+esc(t.label)+(t.slot?'（第 '+Number(t.slot)+' 项）':'')+' · '+
        ({completed:'已结束',failed:'未完成',interrupted:'已中断',running:'进行中'}[t.state]||'')+'</span></div>').join('')+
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
      (data.problem?'<div class="caution">'+esc(data.problem)+'</div>':'')+
      '<div class="team-grid'+(data.projects.length?'':' solo')+'"><div id="team-view">'+(j?project(j):setup())+'</div>'+
      history(data.projects)+'</div>';
    if(!j){expanded=true;showOptions();}
  }
  function update(){
    if(!visible()||last===JSON.stringify(source()))return;
    if(document.activeElement?.id==='project-search')return;
    if($('team-brief')){
      if(!busy&&!loading)showOptions();
      refreshList();last=JSON.stringify(source());
      return;
    }
    if(busy)return;
    const j=pick();
    if($('team-reply')&&j&&qList(j).length&&document.activeElement?.dataset?.answer){
      remember();
      // Channel changes must not destroy a draft or move the typing cursor.
      return;
    }
    remember();
    const expanded=[...document.querySelectorAll('#team-view details[open]')].map(d=>d.dataset.open);
    const scroll=$('body').scrollTop;
    mount();
    for(const el of document.querySelectorAll('#team-view details'))if(expanded.includes(el.dataset.open))el.open=true;
    $('body').scrollTop=scroll;
  }
  function change(el){
    if(daily.change(el)){
      if(el.id==='strict-team'){showOptions();$('strict-team')?.focus({preventScroll:true});}
      return;
    }
    if(!options||busy)return;
    const id=el.dataset.teamId,model=el.dataset.teamModel;
    if(el.id==='team-leader'){
      const local=catalog.find(c=>c.id===el.value)?.local;
      if(local&&!catalog.find(c=>c.id===owner())?.local)options.members=[];
      if(options.reviewer===options.leader&&!options.pendingReviewer)options.reviewer=el.value;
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
  async function act(key,id){
    if(busy)return;
    if(key.startsWith('team-day-'))return daily.act(key.slice(9),id);
    if(key==='team-new'||key==='team-show')return show(id);
    if(key==='team-filter'){
      tab=id;updateProgress();
      document.querySelector('.project-tabs [aria-pressed=true]')?.focus({preventScroll:true});return;
    }
    if(key==='team-config'||key==='team-collapse'){
      expanded=key==='team-config'&&!expanded;
      showOptions();
      if(expanded)$('team-advanced').scrollIntoView({block:'nearest'});
      else $('team-brief').focus();
      return;
    }
    if(key==='team-edition'){
      const j=pick();
      if(!j||j.id!==id||j.stage!=='done')throw Error('请先选中已完成的项目。');
      if(brief.trim()||daily.dirty())throw Error('新建项目里还有草稿，先保留或清空草稿后再试。');
      const next=[j.brief,...(j.changes||[]).map(x=>'后续更正　'+x.text)].join('\n');
      if(next.length>9900)throw Error('变更较多，请整理最终要求后新建。');
      daily.copy(j);brief=next+'\n';
      options={leader:j.leader,reviewer:j.reviewer,members:[...j.members],models:{...j.models}};catalog=null;
      if(j.sources?.length)toast('已复制要求，资料请重新选择并确认接收人。');
      requirements=j.criteria?{names:j.criteria.names.join('，'),columns:j.criteria.columns.join('，'),
        numbers:j.criteria.numbers.map(n=>n.label+'='+n.expression).join('\n')}:{...(j.requirements||{})};
      show('');$('team-brief').focus();return;
    }
    if(key==='team-example'){
      const el=$('team-brief');
      if(el.value.trim())throw Error('需求框已有内容，示例不会覆盖你的文字。');
      el.value='为周六 15 点的社区读书会做一张可打印的单页网页。地点在二楼阅览室，三组分别有 8、6、5 人，另留 2 个座位。请列出座位安排，写一份简短的入场通知。';
      daily.typed(el);el.focus();return;
    }
    if(key==='team-scan'){await scan();return;}
    if(key==='team-folder'||key==='team-copy'){
      try{await window.relay.team(key.slice(5),{id});}
      catch(e){
        if(key==='team-folder')await act('team-checkFiles',id);
        throw e;
      }
      if(key==='team-copy')toast('已复制正文。');
      return;
    }
    remember();
    const creating=['team-start','team-draft','team-enqueue'].includes(key);
    if(creating&&!brief.trim()){$('team-brief').focus();throw Error('先写下想要的成果。');}
    const submit=creating?daily.input(options,key==='team-draft'):null;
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
        checksById.set(id,check);
        refresh=true;
        toast(check.ok?'文件均与验收版一致。':'发现变化，原文件已保留。',!check.ok);
        return;
      }
      const answers=Object.fromEntries(qList(pick()||{}).map(q=>[q.id,replies.get(qKey(id,q.id))||'']).filter(([,v])=>v.trim()));
      const adjust={'team-combine':{combine:true},'team-restore':{restore:true},
        'team-owners':{owners:[...document.querySelectorAll('[data-owner]')].map(e=>e.value)}};
      const result=creating?await window.relay.team(key.slice(5),{...submit,brief,requirements}):
        Object.hasOwn(adjust,key)?await window.relay.team('adjust',{id,...adjust[key]}):
        await window.relay.team(key==='team-shorten'?'resume':key.slice(5),{id,answers,shorten:key==='team-shorten'});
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
        }else if(visible())showOptions();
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
  return {typed:daily.typed,currentId:()=>selected,mount,update,act,change,remember,reset,home,show,showOptions,readiness,updateProgress};
}
