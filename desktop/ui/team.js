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
  // Every warning applies to the current form only. Re-evaluate the remaining
  // checks on confirmation rather than reusing a stale request object.
  let pendingChoice;
  function promptChoice(title,body,choices){
    const snapshot=JSON.stringify([epoch,brief,requirements,options,daily.state().data]);
    pendingChoice={snapshot,choices};
    modal(title,body,button('dismiss','返回修改')+choices.map(([text],i)=>
      button('team-decide',text,'',i===choices.length-1?'primary':'slim',i)).join(''));
  }
  function previewRequest(){
    const box=$('output-preview');if(!box)return;
    const text=$('team-brief').value,names=$('team-names')?.value||'';
    const office=DeliveryIntent.office(text,names);
    const auto=DeliveryIntent.outputs(text);
    const expected=names.trim()?DeliveryIntent.list(names):auto.names;
    const kinds=auto.types.filter(t=>expected.filter(n=>n.toLowerCase().endsWith('.'+t)).length<(auto.counts[t]||1))
      .map(t=>t.toUpperCase()+(auto.counts[t]?' × '+auto.counts[t]:''));
    const files=[...expected,...kinds],parts=[];
    if(office.choices.length)parts.push('需要确认格式　暂不能直接生成 '+office.choices.map(c=>c.label).join('、')+'。可改用'+[...new Set(office.choices.map(c=>c.desc))].join('和')+'。');
    else if(files.length)parts.push('将核对　'+files.join('、'));
    const config=daily.config(options);
    if(!config.direct&&config.limit>0&&config.limit<7)parts.push('完整协作至少 7 轮。可以只生成分工计划，或调整上限。');
    box.hidden=!parts.length;
    box.classList.toggle('warning',!!office.choices.length||!config.direct&&config.limit<7);
    box.textContent=parts.join('　');
  }
  function preflight(key,submit,agreed){
    const office=DeliveryIntent.office(brief,requirements.names);
    if(office.choices.length){
      const names=office.choices.map(c=>c.label).join('、');
      promptChoice('请选择可交付的文件格式',
        '<p>当前不能直接生成 '+esc(names)+' 文件。可以改为以下格式，先确认再开始。</p>'+
        '<div class="choice-list">'+office.choices.map(c=>'<p><b>'+esc(c.label)+'</b>　→　'+esc(c.desc)+'（.'+c.suffix+'）</p>').join('')+'</div>'+
        '<p>需要交付　'+esc(office.nextNames)+'</p><small>此时未发送请求。返回修改会保留原文。改用建议格式后，可再检查文件名。</small>',
        [['改用建议格式',()=>{
          if(office.nextBrief.length>10000||office.nextNames.length>1400)throw Error('文字太长，请先精简需求或文件名。');
          $('team-brief').value=office.nextBrief;
          $('team-names').value=office.nextNames;
          $('team-names').closest('details').open=true;
          remember();previewRequest();daily.typed($('team-brief'));
          $('team-names').focus();toast('已改为可交付的文件，确认后再开始。');
        }]]);
      return true;
    }
    const next=extra=>act(key,'',{...agreed,...extra});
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
        '<p>只做计划会请求负责人 1 次，可能使用额度。生成计划后暂停，不下发任务。选择「返回修改」还可以改用「直接做」。</p>',
        [['存为草稿',()=>act('team-draft')],['只做计划 · 1 轮',()=>next({planOnly:true})],
          ['调整轮数',()=>{$('project-limit').focus();$('project-limit').select();}]]);
      return true;
    }
    const pro=ModelScope.proStages({...submit,planOnly:agreed.planOnly});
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
    const key=JSON.stringify([catalog,options,mode,source().busy,source().channels,source().problem,busy,open]);
    if(key===lastSetup&&box.querySelector('#team-leader'))return;
    lastSetup=key;
    box.innerHTML=TeamGuide.form(catalog,mode.settings,source(),busy,open,mode);daily.list();previewRequest();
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
    const rules=[...(c.names||[]),...(c.types||[]).filter(t=>c.counts?.[t]||!c.names?.some(n=>n.endsWith('.'+t))).map(t=>t.toUpperCase()+(c.counts?.[t]?' × '+c.counts[t]:'')),
      ...(c.columns?.length?['必备列 '+c.columns.join('、')]:[]),...(c.numbers||[]).map(n=>n.label+' = '+n.value)];
    return '<div class="delivery-checks"><div class="buttons">'+
      pill(report?(fail?'程序检查有问题':'程序检查通过'):'等待程序检查',report?(fail?'gold':'green'):'gray')+
      (j.mode==='direct'?pill('未另请 AI 复核'):pill(j.contentPassed?'内容已通过':label(j.reviewer||j.leader)+' 复核',j.contentPassed?'green':'gray'))+
      pill(j.saved?'已保存并读回 '+j.saved.count+' 个文件':'还没保存',j.saved?'green':'gray')+'</div>'+
      (rules.length?'<p>要核对的内容　'+esc(rules.join(' · '))+'</p>':'')+
      (report?.notes?.length?'<div class="check-notes"><b>请你确认</b>'+report.notes.map(n=>'<p>'+esc(n)+'</p>').join('')+'</div>':'')+
      (report?'<details data-open="checks"'+(fail?' open':'')+'><summary>已检查的内容与待修改项</summary>'+
        report.items.map(x=>'<p>'+esc(x.ok?'已核对　'+x.label:'待修改　'+x.detail)+'</p>').join('')+'</details>':'')+
      (j.audit?'<details data-open="segments"><summary>分段复核已通过 '+j.audit.done.length+' / '+j.audit.total+' 段 · '+
        (j.audit.cross?'整体已核对':'等待整体核对')+'</summary>'+j.audit.done.map(p=>'<p><b>'+esc(p.name)+
        '　'+(p.start+1)+'–'+p.end+'</b><br>'+esc(p.report)+'</p>').join('')+'</details>':'')+
      '<small>未核实　资料真实性、外部报价与实际执行效果。程序只检查列出的条件，不运行生成的代码。</small></div>';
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
    const action=more?(answer?'补充并调整轮数':'还需 '+more+' 轮 · 调整并继续'):
      pro.length?'确认模型后继续':answer?'补充并继续':j.audit?.canShorten?'继续分段检查':'继续处理';
    return button('team-resume',action,'play','primary slim',j.id,busy||!!inactive);
  }
  function confirmResume(j,key,agreed){
    const {more,pro}=resumeOptions(j);
    if(!more&&!pro.length)return false;
    if(agreed.resumeAt){
      if(agreed.resumeAt!==j.updated)throw Error('项目进度或设置已变化，请重新确认。');
      return false;
    }
    const to=j.limit+more;
    const still=j.feeFen==null?'本项目未设总金额上限':'AI 费用上限仍为 '+(j.feeFen/100).toFixed(2)+' 元';
    const id=j.id,update=j.updated;
    promptChoice(more?'确认调整后继续':'确认当前使用的模型',
      (more?'<p>还需至少 '+more+' 轮。将项目最多轮数从 <b>'+j.limit+'</b> 调整为 <b>'+to+'</b>，仅增加所需轮数。</p>':'')+
      (pro.length?'<p>这次分工可能在'+esc(ModelScope.caption(pro))+'使用单价较高的 V4 Pro，确认后才会调用。</p>':'')+
      '<p>'+still+'。不会自动增加金额或工具授权，继续会消耗相应额度。</p>'+
      (qList(j).length?'<small>返回修改会保留正在填写的答案，不会发送。</small>':''),
      [[more?'确认增加 '+more+' 轮并继续':'确认使用 Pro 并继续',()=>
        act(key,id,{resumeAt:update,confirmPro:!!pro.length,extend:more?{from:j.limit,to,updated:update}:undefined})]]);
    return true;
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
    const dsh=source().channels?.dsh;
    // An expired native grant can be renewed without losing the open project.
    // Only offer this path for a prior native session, never a chat handoff.
    const reconnect=held&&!showQuestions&&!j.contentPassed&&dsh?.mode==='off'&&dsh.installed==='installed'&&
      j.usage?.shortages?.some(r=>r.driver==='dsh')&&
      ['DeepSeek Harness · Flash','DeepSeek Harness · V4 Pro'].includes(j.recent?.findLast(t=>t.driver==='dsh'&&t.model)?.model);
    const reviewer=j.reviewer||j.leader;
    const which=direct?'直接做 · 只在本机检查文件':reviewer===j.leader?'负责人分轮检查':label(reviewer)+' 单独复核';
    return '<section class="panel team-current"><div class="between"><div class="row">'+badge(j)+'<b>'+esc(label(j.leader))+' 负责</b>'+
      '<small>'+esc(which)+'</small></div><small>'+time(j.updated)+' 更新</small></div><h2>'+esc(j.title)+'</h2>'+
      (direct?'<div class="crew-track direct">'+chips(done?3:j.checks?.ok?2:j.checks?1:0,['制作成果','本机检查','保存文件'])+'</div>':
      '<div class="crew-track">'+chips(count,['安排分工','执行与检查','整合成果','最后检查','交付'])+'</div>')+
      '<div class="crew-notice'+(held?' held':'')+'">'+
      (showQuestions?questionsFor(j):'<div role="status">'+icon(held?'alert':done?'done':'activity',18)+esc(j.message)+'</div>')+
      (reconnect?button('channelNative','重新连接 Harness','connect','primary slim','dsh',busy||dsh.busy):
        done||held&&j.contentPassed?'':held?continueButton(j,showQuestions,inactive)+
        (j.audit?.canShorten?button('team-shorten','缩短后重新整合','note','slim',j.id,busy||!!inactive):''):
        button('team-pause','暂停','pause','slim',j.id,busy))+'</div>'+
      (held&&!j.contentPassed?j.members.filter(id=>!(reconnect&&id==='dsh')&&ChannelView.handles(id)&&!source().channels?.[id]?.ready&&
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
    if(!j){expanded=true;showOptions();}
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
  async function act(key,id,agreed={}){
    if(busy)return;
    if(key==='team-decide'){
      const choice=pendingChoice;
      pendingChoice=null;
      remember();$('modal').close();
      if(!choice||choice.snapshot!==JSON.stringify([epoch,brief,requirements,options,daily.state().data]))
        throw Error('需求或分工已变化，请重新确认。');
      return choice.choices[Number(id)][1]();
    }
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
    if(creating&&key!=='team-draft'&&preflight(key,submit,agreed))return;
    if(creating&&agreed.planOnly)submit.planOnly=true;
    if(['team-resume','team-shorten'].includes(key)){
      const j=pick();
      if(!j||j.id!==id||j.compact)throw Error('项目已切换，请重新打开。');
      if(qList(j).length&&!qList(j).some(q=>replies.get(qKey(j.id,q.id))?.trim()))throw Error('请先补充至少一个问题的答案。');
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
        await window.relay.team(key==='team-shorten'?'resume':key.slice(5),{id,answers,confirmPro:!!agreed.confirmPro,extend:agreed.extend,resumeAt:agreed.resumeAt,shorten:key==='team-shorten'});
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
    daily.typed(el);
    if(['team-brief','team-names','project-limit'].includes(el.id))previewRequest();
  }
  return {typed,currentId:()=>selected,mount,update,act,change,remember,reset,home,show,showOptions,readiness,updateProgress};
}
