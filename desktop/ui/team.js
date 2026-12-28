'use strict';
// The setup form and the live view are separate. Incoming work never replaces
// a focused text area or re-enables a provider the user just turned off.
function createTeamBoard({current,events,visible,sync,toast,problem}){
  const labels={codex:'Codex',opencode:'OpenCode',ollama:'Ollama',lmstudio:'LM Studio',
    qwenwork:'千问办公',dsh:'DeepSeek Harness'};
  const stages={planning:['在做计划','blue'],working:['正在处理','blue'],reviewing:['正在检查','blue'],
    merging:['正在整合','blue'],final:['最后检查','blue'],exporting:['保存文件','blue'],
    done:['已完成','green'],failed:['需要关注','red'],paused:['已暂停','gold'],waiting:['等你补充','gold']};
  const phases={queued:'等待开始',running:'正在做',delivered:'等负责人检查',reviewing:'正在检查',
    verified:'已通过',waiting:'等你补充',rework:'退回修改',paused:'已暂停'};
  const badge=j=>pill(...(stages[j.stage]||['等候','gray']));
  const label=k=>labels[k]||'未选择';
  const source=()=>current()||{projects:[]};
  const pick=()=>source().projects.find(j=>j.id===selected);
  const chips=(count,items)=>items.map((it,i)=>'<span class="'+(count>i?'past':count===i?'here':'')+'"><i>'+
    (count>i?icon('check',13):i+1)+'</i>'+it+'</span>').join('');
  let selected='',newProject=false,brief='',answer='',loading=false,busy=false,options,catalog,epoch=0,last='';
  let channelKey='';
  let requirements={};
  const links=()=>JSON.stringify(source().channels||{});
  const owner=()=>options?.leader;
  function remember(){
    if($('team-brief')){
      brief=$('team-brief').value;
      for(const key of ['names','columns','numbers'])requirements[key]=$('team-'+key)?.value||'';
    }
    if($('team-reply'))answer=$('team-reply').value;
    return {selected,newProject,brief,answer,options,requirements};
  }
  function reset(saved){
    ++epoch;
    last='';selected=saved?.selected||'';newProject=!!saved?.newProject;brief=saved?.brief||'';
    answer=saved?.answer||'';options=saved?.options;requirements=saved?.requirements||{};catalog=null;loading=false;busy=false;
  }
  async function scan(force=false){
    if(loading)return;
    loading=true;
    channelKey=links();
    const mark=++epoch;
    try{
      const info=await window.relay.team('catalog');
      if(mark!==epoch)return;
      catalog=info.catalog;
      if(!options||force)options=info.prefs;
      else{
        const ready=id=>catalog.some(c=>c.id===id&&c.ready);
        if(!ready(options.leader))options.leader='';
        options.members=options.members.filter(ready);
        options.models={...info.prefs.models,...options.models};
      }
    }catch(e){if(mark===epoch){catalog=[];problem(e);}}
    finally{
      if(mark===epoch){
        loading=false;
        if(visible()&&$('team-options')){
          if(links()!==channelKey)catalog=null;
          showOptions();
        }
      }
    }
  }
  function showOptions(){
    const box=$('team-options');
    if(!box)return;
    if(!busy&&links()!==channelKey)catalog=null;
    if(!catalog){
      box.innerHTML='<p role="status">正在检查这台电脑上的 AI…</p>';
      scan();return;
    }
    const member=id=>options?.members?.includes(id);
    const ready=catalog.filter(c=>c.ready);
    if(!member(options.reviewer))options.reviewer=owner();
    const opts=catalog.map(c=>'<option value="'+esc(c.id)+'"'+(owner()===c.id?' selected':'')+
      (c.ready?'':' disabled')+'>'+esc(c.name)+(c.ready?'':' · 未就绪')+'</option>').join('');
    box.innerHTML='<div class="crew-lead"><label>谁来负责<select id="team-leader" aria-label="谁来负责">'+
      (!owner()?'<option value="">请选择负责人</option>':'')+opts+'</select></label><div class="crew-help">'+
      '<b>负责人会拆分任务、检查结果，最后交给你。</b><p>需要修改时，它会自动退回给原来的成员。</p></div></div>'+
      '<div class="between"><b>允许谁参与</b>'+button('team-scan',loading?'检查中':'重新检测','refresh','link','',loading)+'</div>'+
      '<div class="crew-list">'+catalog.map(c=>{
        const chosen=c.ready&&member(c.id),lead=owner()===c.id;
        return '<div class="crew-card'+(chosen?' allowed':'')+(c.ready?'':' off')+'"><label>'+
          '<input type="checkbox" data-team-id="'+esc(c.id)+'"'+(chosen?' checked':'')+(lead||!c.ready?' disabled':'')+'>'+
          '<span><strong>'+esc(c.name)+'</strong>'+ (lead?pill('负责人','green'):'')+'<small>'+esc(c.hint)+'</small></span></label>'+
          (!c.ready&&ChannelView.handles(c.id)?button('channelSetup','去连接 '+c.name,'connect','link',c.id):'')+
          (c.local&&chosen?'<select data-team-model="'+esc(c.id)+'" aria-label="'+esc(c.name)+' 的模型">'+
            c.models.map(m=>'<option'+(m===options.models[c.id]?' selected':'')+'>'+esc(m)+'</option>').join('')+'</select>':'')+'</div>';
      }).join('')+'</div>'+
      (options.members.length>1?'<label>最后由谁复核<select id="team-reviewer">'+ready.filter(c=>member(c.id)).map(c=>
        '<option value="'+esc(c.id)+'"'+(options.reviewer===c.id?' selected':'')+'>'+esc(c.name)+(owner()===c.id?'（负责人另开一轮检查）':'')+'</option>').join('')+'</select></label>':'')+
      (!ready.length?'<div class="caution">未检测到能带队的 AI。请按上方提示准备任意一项，再重新检测。</div>':'')+
      '<div class="crew-policy">'+icon('shield',17)+'<div>'+
      (options.members.some(id=>!['ollama','lmstudio'].includes(id))?'所选在线服务会收到任务资料，请勿粘贴密码或密钥。':'只选本地模型时，请确认本机模型服务的设置。')+
      (member('opencode')?' 可能启动 OpenCode 桌面版，免费模型受限时不会自动付费。':'')+
      (member('codex')?' Codex 使用已登录账号的额度。':'')+
      (member('qwenwork')||member('dsh')?' 千问办公或 DeepSeek Harness 可能消耗额度或余额，返工和检查也会计轮。':'')+
      (options.members.some(id=>source().channels?.[id]?.mode==='chat')?' 接班时的工作和验收共用这条聊天，请保持聊天运行。':'')+
      (options?.members.length===1?' 只有一位成员，会分轮执行和检查。':'')+
      ' 较长文件会分段验收，每段各用一轮。只生成文字和文件，不会自动执行程序。</div></div>'+
      '<div class="crew-actions"><div class="buttons">'+button('team-save','记住这组选择','pin','link','',!owner()||busy)+
      '<small>开始时也会保存</small></div>'+button('team-start',busy?'启动中…':'开始自动分工','play','primary','',!owner()||busy||!!source().busy)+'</div>'+
      '<p class="crew-tip">参与这个项目无需开启额外接单。想让 AI 在项目外接收其他成员派来的任务，请到「接入工具」单独开启。</p>';
  }
  function setup(){
    return '<section class="panel team-create"><div class="between"><h2>想让 AI 做什么？</h2>'+
      button('team-example','填入示例','note','link')+'</div>'+
      '<textarea rows="4" maxlength="10000" id="team-brief" aria-label="项目需求" placeholder="写下目标、资料和想拿到的成果。你不用自己拆分任务。">'+esc(brief)+'</textarea>'+
      '<details class="crew-extra"'+(Object.values(requirements).some(Boolean)?' open':'')+'><summary>指定交付要求（可选）</summary>'+
      '<p>用得到哪项就填哪项。程序会先核对，再由 AI 检查内容。感受、文风和资料真实性还需要你判断。</p>'+
      '<label>必须交付的文件<input id="team-names" maxlength="1400" value="'+esc(requirements.names||'')+'" placeholder="例如 notice.html，seats.csv"></label>'+
      '<label>同一份表格或数据文件的必备列<input id="team-columns" maxlength="500" value="'+esc(requirements.columns||'')+'" placeholder="例如 组别，人数，座位数"></label>'+
      '<label>核对数字（每行一项）<textarea rows="2" id="team-numbers" maxlength="700" placeholder="例如 总座位=8+6+5+2">'+esc(requirements.numbers||'')+'</textarea></label></details>'+
      '<div id="team-options"></div></section>';
  }
  function checks(j){
    if(!j.criteria&&!j.checks)return '';
    const c=j.criteria||{},report=j.checks,fail=report&&!report.ok;
    const rules=[...(c.names||[]),...(c.types||[]).filter(t=>!c.names?.some(n=>n.endsWith('.'+t))).map(t=>t.toUpperCase()),
      ...(c.columns?.length?['必备列 '+c.columns.join('、')]:[]),...(c.numbers||[]).map(n=>n.label+' = '+n.value)];
    return '<div class="delivery-checks"><div class="buttons">'+
      pill(report?(fail?'程序检查有问题':'程序检查通过'):'等待程序检查',report?(fail?'gold':'green'):'gray')+
      pill(j.contentPassed?'内容已通过':label(j.reviewer||j.leader)+' 复核',j.contentPassed?'green':'gray')+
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
    const records=events().filter(e=>e.type==='memory.added'?e.payload.task_id===id:e.payload.id===id&&e.type.startsWith('task.'));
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
  function project(j){
    const done=j.stage==='done',held=['failed','paused','waiting'].includes(j.stage),inactive=source().busy&&source().busy!==j.id;
    const n=j.steps.filter(s=>s.phase==='verified').length;
    const count=done?5:!j.steps.length?0:n<j.steps.length?1:j.stage==='exporting'?4:j.stage==='final'?3:2;
    const total=j.steps.reduce((v,s)=>v+s.passes,0)+j.passes;
    return '<section class="panel team-current"><div class="between"><div class="row">'+badge(j)+'<b>'+esc(label(j.leader))+' 负责</b></div>'+
      '<small>'+time(j.updated)+' 更新</small></div><h2>'+esc(j.title)+'</h2>'+
      '<div class="crew-track">'+chips(count,['安排分工','执行与检查','整合成果','最后检查','交付'])+'</div>'+
      '<div class="crew-notice'+(held?' held':'')+'"><div role="status">'+icon(held?'alert':done?'done':'activity',18)+esc(j.message)+'</div>'+
      (j.question?'<textarea id="team-reply" rows="2" maxlength="2000" placeholder="在这里补充资料…" aria-label="补充资料">'+esc(answer)+'</textarea>':'')+
      (done?'':held&&j.contentPassed?button('team-saveCopy','重新保存一份','files','primary slim',j.id,busy||!!inactive):
      held?button('team-resume',j.question?'补充并继续':j.audit?.canShorten?'继续分段检查':'继续处理','play','primary slim',j.id,busy||!!inactive)+
        (j.audit?.canShorten?button('team-shorten','缩短后重新整合','note','slim',j.id,busy||!!inactive):''):
        button('team-pause','暂停','pause','slim',j.id,busy))+'</div>'+
      (held?j.members.filter(id=>ChannelView.handles(id)&&!source().channels?.[id]?.ready&&
        (id===j.leader||!j.steps.length||j.steps.some(s=>s.owner===id&&s.phase!=='verified')))
        .map(id=>button('channelSetup','重新连接 '+label(id),'connect','link',id)).join(''):'')+
      (held&&j.review?.changes?'<p>总验收意见　'+esc(j.review.changes)+'</p>':'')+
      (j.passes?revisions(j.root,'root'):'')+checks(j)+manifest(j)+
      (j.changes?.length?'<details class="crew-extra" data-open="changes" open><summary>要求已更新 '+j.changes.length+' 次</summary>'+
        j.changes.map(x=>'<p><b>'+esc(x.author)+' · 影响第 '+esc(x.affects.join('、'))+' 项</b><br>'+esc(x.text)+'</p>').join('')+'</details>':'')+
      (done?button('team-edition','按原要求新建一版','plus','link',j.id,busy||!!source().busy):
        j.root&&j.stage!=='exporting'?button('change','调整整个项目的要求','note','link',j.root):'')+'</section>'+
      (done?'<section class="panel team-result"><div class="between"><h2>'+icon('done',20)+' 最终成果</h2>'+
        '<div class="buttons">'+button('team-copy','复制正文','copy','slim',j.id)+button('team-saveCopy','重新保存一份','files','slim',j.id,busy)+
        button('team-folder','打开成果文件夹','files','primary',j.id)+'</div></div>'+
        '<p class="team-pre">'+esc(j.result.summary)+'</p><div class="crew-files">'+j.result.files.map(f=>'<span>'+icon('files',15)+esc(f)+'</span>').join('')+'</div>'+
        '<details class="crew-extra" data-open="report"><summary>查看正文和最后检查的结果</summary><p class="team-pre">'+esc(j.result.document)+'</p>'+
        '<b>核对依据</b><p>'+esc(j.review?.report||j.result.verification)+'</p></details></section>':'')+
      (j.steps.length?'<section class="panel">'+cap('大家在做什么','<b class="crew-count">'+n+' / '+j.steps.length+' 项已通过'+(total?'　退回修改 '+total+' 次':'')+'</b>')+
        j.steps.map((s,i)=>line(s,i,j)).join('')+'</section>':'')+
      '<section class="panel crew-log"><details data-open="history"><summary>查看分工、验收和返工经过</summary>'+
      (j.timeline.length?j.timeline.slice().reverse().map(e=>'<div>'+time(e.ts,'time')+'<span>'+esc(e.text)+'</span></div>').join(''):'<p>负责人正在准备计划。</p>')+
      (j.root?button('detail','查看项目总记录','right','link',j.root):'')+'</details>'+
      '<details data-open="sessions"><summary>哪些 AI 参与了这次工作</summary>'+
      j.recent.slice().reverse().map(t=>'<div>'+time(t.at,'time')+'<span>'+esc(label(t.driver))+' · '+esc(t.model||'正在连接')+
        ' · '+esc(t.label)+(t.slot?'（第 '+Number(t.slot)+' 项）':'')+' · '+
        ({completed:'已结束',failed:'未完成',interrupted:'已中断',running:'进行中'}[t.state]||'')+'</span></div>').join('')+
      '</details></section>';
  }
  function history(items){
    if(!items.length)return '';
    return '<section class="panel crew-history">'+cap('我的项目','',items.length)+items.map(j=>'<button data-act="team-show" data-value="'+esc(j.id)+'"'+
      (selected===j.id?' aria-current="true"':'')+'><strong>'+esc(j.title)+'</strong>'+badge(j)+'<small>'+esc(label(j.leader))+' 负责　'+time(j.updated)+'</small></button>').join('')+'</section>';
  }
  function mount(){
    const data=source();
    if(!newProject&&!pick())selected=data.busy||data.projects[0]?.id||'';
    const j=pick();
    last=JSON.stringify(data);
    $('body').innerHTML=title('自动分工',j?'跟着一个项目，看清每一步和最后的成果。':'提出一个需求，负责人会分配工作、检查并整合。',
      j?button('team-new','新建项目','plus','primary','',!!data.busy):'')+
      (data.problem?'<div class="caution">'+esc(data.problem)+'</div>':'')+
      '<div class="team-grid'+(data.projects.length?'':' solo')+'"><div id="team-view">'+(j?project(j):setup())+'</div>'+
      history(data.projects)+'</div>';
    if(!j)showOptions();
  }
  function update(){
    if(!visible()||last===JSON.stringify(source()))return;
    if($('team-brief')){
      if(!busy&&links()!==channelKey&&!loading)showOptions();
      return;
    }
    if($('team-reply'))return;
    const expanded=[...document.querySelectorAll('#team-view details[open]')].map(d=>d.dataset.open);
    const scroll=$('body').scrollTop;
    mount();
    for(const el of document.querySelectorAll('#team-view details'))if(expanded.includes(el.dataset.open))el.open=true;
    $('body').scrollTop=scroll;
  }
  function change(el){
    if(!options||busy)return;
    const id=el.dataset.teamId,model=el.dataset.teamModel;
    if(el.id==='team-leader'){
      const local=catalog.find(c=>c.id===el.value)?.local;
      if(local&&!catalog.find(c=>c.id===owner())?.local)options.members=[];
      if(options.reviewer===options.leader)options.reviewer=el.value;
      options.leader=el.value;
      options.members=[...new Set([...options.members,el.value].filter(Boolean))];
    }else if(el.id==='team-reviewer'){
      options.reviewer=el.value;
    }else if(id){
      options.members=options.members.filter(a=>a!==id);
      if(el.checked)options.members.push(id);
    }else if(model)options.models[model]=el.value;
    else return;
    showOptions();
  }
  function show(id){
    remember();answer='';newProject=!id;selected=id||'';
    mount();$('body').scrollTop=0;
  }
  async function act(key,id){
    if(busy)return;
    if(key==='team-new'||key==='team-show')return show(id);
    if(key==='team-edition'){
      const j=pick();
      if(!j||j.id!==id||j.stage!=='done')throw Error('请先选中已完成的项目。');
      if(brief.trim())throw Error('新建项目里还有草稿，先保留或清空草稿后再试。');
      const next=[j.brief,...(j.changes||[]).map(x=>'后续更正　'+x.text)].join('\n');
      if(next.length>9900)throw Error('变更较多，请整理最终要求后新建。');
      brief=next+'\n';
      requirements=j.criteria?{names:j.criteria.names.join('，'),columns:j.criteria.columns.join('，'),
        numbers:j.criteria.numbers.map(n=>n.label+'='+n.expression).join('\n')}:{...(j.requirements||{})};
      show('');$('team-brief').focus();return;
    }
    if(key==='team-example'){
      const el=$('team-brief');
      if(el.value.trim())throw Error('需求框已有内容，示例不会覆盖你的文字。');
      el.value='为周六 15 点的社区读书会做一张可打印的单页网页。地点在二楼阅览室，三组分别有 8、6、5 人，另留 2 个座位。请列出座位安排，写一份简短的入场通知。';
      el.focus();return;
    }
    if(key==='team-scan'){await scan(true);return;}
    if(key==='team-folder'||key==='team-copy'){
      await window.relay.team(key.slice(5),{id});
      if(key==='team-copy')toast('已复制正文。');
      return;
    }
    remember();
    if(key==='team-start'&&!brief.trim()){$('team-brief').focus();throw Error('先写下想要的成果。');}
    const mark=epoch;
    busy=true;
    if($('team-options'))showOptions();
    try{
      if(key==='team-save'){
        await window.relay.team('preferences',options);toast('下次建项目会沿用这组选择。');return;
      }
      const result=key==='team-start'?await window.relay.team('start',{...options,brief,requirements}):
        await window.relay.team(key==='team-shorten'?'resume':key.slice(5),{id,answer,shorten:key==='team-shorten'});
      if(mark!==epoch)return;
      selected=result.id;newProject=false;answer='';
      if(key==='team-start'){brief='';requirements={};}
      if(key==='team-saveCopy')toast('已保存并核对新副本，原文件保留。');
      await sync();
      if(visible()&&mark===epoch)$('body').scrollTop=0;
    }finally{
      busy=false;
      if(visible()&&mark===epoch)mount();
    }
  }
  function home(){
    const j=source().projects[0];
    return j?'<button class="team-home panel" data-act="team-open" data-value="'+esc(j.id)+'">'+square('branch','green')+
      '<span><b>'+esc(j.title)+'</b><small>'+esc(j.message)+'</small></span>'+badge(j)+icon('right',17)+'</button>':'';
  }
  return {mount,update,act,change,remember,reset,home,show};
}
