'use strict';
// Dialog state is a copy. Only the final Apply action can change a project.
// Captured request identities prevent a stale dialog from interrupting a later batch.
function createTuning({modal,btn,request,epoch,pick,ownerList,read,write,sync,toast,problem}){
  const titles={all:'通用',plan:'拆分需求',worker:'执行',review:'检查分工',merge:'整合',final:'总验收',direct:'直接做'};
  const efforts={none:'不额外思考',minimal:'最少',off:'直接回答',on:'开启思考',low:'轻度',medium:'适中',high:'深入',xhigh:'更深入',max:'最高'};
  const preferences={auto:'自动',economy:'节省用量',quality:'质量优先'};
  const name=TeamGuide.name;
  const pro='deepseek-v4-pro';
  const blank=()=>({preference:'auto',tools:{}});
  const active=j=>(j?.recent||[]).filter(t=>!t.end&&t.state==='running');
  const local=id=>id==='ollama'||id==='lmstudio';
  const stages=ModelScope.stages;
  const billable=s=>ModelScope.proStages(s.opts,s.prefs).length>0;
  const hasPro=p=>Object.values(p?.tools?.dsh||{}).some(r=>r.model===pro);
  const custom=p=>!!(Object.keys(p?.tools||{}).length||p?.preference&&p.preference!=='auto');
  const label=(p,id)=>{
    const opts=id?pick():{...ownerList(),mode:read().mode};
    if(ModelScope.proStages(opts,p).length)return id?'后续含 Pro':'含 Pro';
    return !custom(p)?'自动':Object.keys(p.tools).length?'自定义':preferences[p.preference];
  };
  const buttonFor=(p,id='')=>btn('ai','AI 设置 · '+label(p,id),'settings',id?'link tune-link':'link tune-link tune-new',id);
  function select(id,caption,current,options,disabled=false){
    return '<label for="ai-'+id+'">'+esc(caption)+'<select id="ai-'+id+'"'+(disabled?' disabled':'')+'>'+
      options.map(([key,label])=>'<option value="'+esc(key)+'"'+(String(current)===String(key)?' selected':'')+'>'+esc(label)+'</option>').join('')+
      '</select></label>';
  }
  const button=(id,title,value='',kind='link',disabled=false)=>btn('ai-'+id,title,'',kind,value,disabled);
  let state;
  const valid=s=>s&&state===s&&s.epoch===epoch()&&$('modal').open&&s.host&&s.host===$('tune-body');
  const group=s=>s.prefs.tools[s.driver]||{};
  const current=s=>group(s)[s.stage]||{};
  const inherited=s=>s.stage==='all'?{}:group(s).all||{};
  const merged=s=>({...inherited(s),...current(s)});
  const chosenModel=s=>merged(s).model&&merged(s).model!=='auto'?merged(s).model:s.opts.models?.[s.driver];
  const readKey=s=>local(s.driver)?s.driver+':'+(chosenModel(s)||''):s.driver;
  function edit(s,field,value){
    const entry={...current(s)};
    if(value===undefined||s.stage==='all'&&(value===0||value==='auto'))delete entry[field];
    else entry[field]=value;
    const rows={...group(s)};
    if(Object.keys(entry).length)rows[s.stage]=entry;
    else delete rows[s.stage];
    if(Object.keys(rows).length)s.prefs.tools[s.driver]=rows;
    else delete s.prefs.tools[s.driver];
    if(field==='model')s.proOK=false;
    s.message='';
  }
  function check(s){
    for(const [driver,rules] of Object.entries(s.prefs.tools)){
      for(const [stage,row] of Object.entries(rules)){
        if(row.maxTokens!==undefined&&row.maxTokens!==0&&(!Number.isInteger(row.maxTokens)||row.maxTokens<512||row.maxTokens>(driver==='ollama'?8192:32768)))
          throw Error(name(driver)+' · '+titles[stage]+' 的输出上限请填 512 到 '+(driver==='ollama'?8192:32768)+' 的整数。');
      }
    }
  }
  function panel(s){
    const id=s.driver,cat=s.catalog.get(readKey(s)),list=cat?.items||[];
    const advice=cat?.advice||id==='qwenwork';
    const raw=current(s),base=inherited(s),rule=merged(s);
    const all=s.stage==='all',limit=id==='ollama'?8192:32768;
    const automatic=id==='dsh'&&!advice?'自动 · Flash':local(id)?'自动 · '+(s.opts.models?.[id]||'已选模型'):advice?'跟随客户端':'自动';
    const modelTitle=v=>!v||v==='auto'?automatic:list.find(m=>m.id===v)?.name||v;
    const options=title=>all?[]:[['','沿用通用 · '+title]];
    const models=[...options(modelTitle(base.model)),['auto',automatic],...list.map(m=>[m.id,m.name])];
    const manual=rule.model&&rule.model!=='auto';
    const actual=chosenModel(s);
    const item=actual?list.find(m=>m.id===actual):list.find(m=>m.default);
    const levels=advice?id==='dsh'?['off','low','high']:['low','medium','high']:item?.efforts||[];
    if(raw.model&&!models.some(([k])=>k===raw.model))models.push([raw.model,modelTitle(raw.model)+' · 待核实']);
    const choices=[...options(efforts[base.effort]||'自动'),['auto','自动'],...levels.map(k=>[k,efforts[k]||k])];
    if(raw.effort&&!choices.some(([k])=>k===raw.effort))choices.push([raw.effort,efforts[raw.effort]+' · 待核实']);
    const amounts=[...options(base.maxTokens||'自动'),['auto','自动'],...[1024,2048,4096,8192,16384,32768]
      .filter(n=>n<=limit).map(n=>[n,n.toLocaleString('en-US')]),['exact','自定义…']];
    const tokens=raw.maxTokens;
    const exact=tokens!==undefined&&tokens!==0&&(s.exact||!amounts.some(([v])=>v===tokens));
    const auto=all?'auto':'';
    const unsupported=cat&&(manual&&!item||rule.effort&&rule.effort!=='auto'&&!levels.includes(rule.effort)||
      item?.max&&rule.maxTokens>item.max);
    const text=unsupported?'当前模型或档位无法核实。请重新选择或改为自动，发送前不兼容会暂停。':
      id==='dsh'&&!advice&&rule.maxTokens&&rule.maxTokens<8192&&rule.effort!=='off'?
      '思考和正文共用这部分空间。输出较短时，建议直接回答或提高上限。':'';
    const stageList=stages(s.opts,id);
    const specified=Object.keys(group(s));
    return '<div class="tune-row tune-tools">'+select('driver','要调整的工具',id,s.opts.members.map(d=>[d,name(d)+
      (s.opts.mode==='pickup'?' · 接单人':s.opts.leader===d?' · 负责人':s.opts.reviewer===d?' · 复核人':'')+(s.prefs.tools[d]?' ◦':'')]))+
      '<div><b>工作阶段</b><div class="tune-tabs" role="group" aria-label="工作阶段">'+stageList.map(k=>
        '<button type="button" data-act="team-day-ai-stage" data-value="'+k+'" aria-pressed="'+(s.stage===k)+'"'+
        (specified.includes(k)?' class="tuned" title="已单独设置"':'')+'>'+titles[k]+'</button>').join('')+'</div></div></div>'+
      '<section class="tune-fields"><div class="tune-row">'+
      select('model','模型',raw.model??auto,models,!!(advice&&!raw.model&&!base.model))+
      select('effort',advice?'思考建议':'思考强度',raw.effort??auto,choices,!levels.length&&!raw.effort&&!base.effort)+
      select('output',(advice||id==='codex'?'建议输出':id==='opencode'?'申请上限':'输出上限')+'（词元）',
        exact?'exact':tokens===0?'auto':tokens??auto,amounts)+'</div>'+
      (exact?'<label class="tune-exact">自定义上限<input id="ai-tokens" type="text" inputmode="numeric" maxlength="5" value="'+esc(tokens)+'" placeholder="512 – '+limit+'"></label>':'')+
      '<div class="tune-assist"><span>'+esc(all?'通用设置适用于这款工具。单独设置的阶段优先。':'只影响「'+titles[s.stage]+'」。沿用通用会跟随上方通用设置，自动则交给程序判断。')+'</span>'+
      button('clear',all?'清除通用设置':'本阶段沿用通用','','link',!specified.includes(s.stage))+'</div>'+
      '<div class="tune-assist"><span role="status">'+esc(cat?.note||'正在获取模型，不发送项目内容…')+'</span>'+
      (!advice&&id!=='dsh'?button('refresh','刷新模型','','link',!cat):'')+'</div>'+
      '<small class="tune-scope">'+(advice||id==='codex'?'篇幅仅作建议，实际长度由客户端决定。':id==='opencode'?'通过插件申请上限，实际结果以工具回执为准。':'按所选上限发送，实际用量可能更少。')+'</small>'+
      (text?'<p class="tune-alert">'+esc(text)+'</p>':'')+'</section>';
  }
  function presets(s){
    const entry=s.list.find(p=>p.id===s.preset);
    const options=[['','选择已存方案'],...s.list.map(p=>[p.id,p.name+(hasPro(p.tuning)?' · 含 Pro':'')])];
    return '<details class="tune-library" id="ai-library"'+(s.library?' open':'')+'><summary>配置方案'+
      (s.list.length?' · '+s.list.length:'')+'<small>保存设置，下次复用</small></summary>'+
      '<div class="tune-preset">'+select('preset','已有方案',s.preset,options,!s.list.length)+
      button('load','载入','','slim',!entry)+button('delete','删除','','link',!entry)+'</div>'+
      '<div class="tune-preset"><label>方案名称<input id="ai-name" maxlength="32" autocomplete="off" placeholder="例如，活动策划" value="'+esc(s.name)+'"></label>'+
      button('save','另存方案','','slim')+button('update','更新选中方案','','link',!entry)+'</div>'+
      '<p>方案只存在本机工作区，只载入已选工具的设置。不会带入账号授权、项目资料或金额上限。</p>'+
      (s.confirm?'<div class="tune-confirm"><b>确认'+(s.confirm==='update'?'更新':'删除')+'「'+esc(entry?.name)+'」？</b>'+
        button('cancel-preset','取消')+button('confirm-preset','确认','','slim')+'</div>':'')+
      '<p class="tune-status" role="status">'+esc(s.message)+'</p></details>';
  }
  function overview(s){
    const list=[];
    for(const id of s.opts.members){
      for(const [stage,rule] of Object.entries(s.prefs.tools[id]||{})){
        const fields=[];
        if(rule.model)fields.push(rule.model==='auto'?'自动模型':rule.model===pro?'V4 Pro':rule.model==='deepseek-flash'?'Flash':rule.model);
        if(rule.effort)fields.push(efforts[rule.effort]||'自动思考');
        if(rule.maxTokens!==undefined)fields.push(rule.maxTokens===0?'自动长度':rule.maxTokens+' 词元');
        list.push('<li><b>'+esc(name(id))+' · '+titles[stage]+'</b><span>'+esc(fields.join(' / '))+
          (stage==='all'||ModelScope.remaining(s.opts,id).includes(stage)?'':' · 当前分工不使用')+'</span>'+button('remove','清除',id+'|'+stage)+'</li>');
      }
    }
    return list.length?'<details class="tune-overview" id="ai-overview"'+(s.overview?' open':'')+'><summary>已单独设置 '+list.length+' 处</summary><ul>'+
      list.join('')+'</ul></details>':'';
  }
  function draw(s,focus){
    if(!valid(s))return;
    const host=$('tune-body'),dialog=$('modal');
    const scroll=dialog.scrollTop;
    const target=focus||document.activeElement?.id;
    const cursor=target&&$(target)?.selectionStart;
    if($('ai-library'))s.library=$('ai-library').open;
    if($('ai-overview'))s.overview=$('ai-overview').open;
    if(s.restart){
      host.innerHTML='<div class="tune-stop"><h3>停止这批工作并以新设置继续？</h3><p>将一起停止正在处理的 '+s.turns.length+
        ' 轮。已发出的请求可能计费，未收到用量的部分会继续预留。已验收内容会保留。</p><ul>'+
        s.turns.map(([driver,role,slot])=>'<li>'+esc(name(driver))+' · '+(s.opts.mode==='direct'?'直接做':titles[role])+
          (slot?' · 第 '+esc(slot)+' 项':'')+'</li>').join('')+'</ul><p>若原请求已完成或并行任务发生变化，将取消停止操作。聊天接班可能需要重新连接。</p></div>';
    }else{
      const note=s.prefs.preference==='quality'?'自动项会多留思考和输出空间，不会自动改用 Pro。':
        s.prefs.preference==='economy'?'自动项尽量少用词元，复杂任务可能需要返工。':'按每一步的难度和资料量分配思考与输出空间。';
      host.innerHTML='<div class="tune-head">'+select('preference','自动分配偏好',s.prefs.preference,Object.entries(preferences))+
        '<p>'+note+'</p>'+button('reset','全部恢复自动')+'</div>'+panel(s)+overview(s)+
        (s.opts.mode==='pickup'?'<p>单独派发只用「通用」和「执行」。本任务按工具账号计费，不受其他项目的金额上限约束。</p>':'')+
        (billable(s)?'<label class="tune-bill"><input id="ai-pro-ok" type="checkbox"'+(s.proOK?' checked':'')+
          '><span>我确认允许在'+esc(ModelScope.caption(ModelScope.proStages(s.opts,s.prefs)))+'使用单价较高的 V4 Pro。'+
          (s.opts.feeFen==null&&s.opts.harnessFen==null?'当前未设金额上限。':'它与 Flash 共用金额上限。')+'</span></label>':
          hasPro(s.prefs)?'<p class="tune-status">Pro 设置已保留，当前分工不使用。重新启用时需确认费用。</p>':'')+
        presets(s)+(s.turns.length?'<p class="tune-live">'+
          (s.opts.usage?.needed===0&&active(s.opts).some(t=>t.sentAt&&(t.role==='final'||s.opts.mode==='direct'))?'这是计划中的最后一轮。本轮仍用 '+esc(active(s.opts).map(t=>t.model||name(t.driver)).join('、'))+'。只有返工或继续处理时才会用新设置。':
          '当前 '+s.turns.length+' 轮仍按原设置处理。新设置从下一次调用开始生效。')+'</p>':'');
    }
    dialog.querySelector('.bottom').innerHTML=s.restart?
      button('back','返回修改')+button('restart','确认停止并继续','','primary'):
      button('cancel','取消')+(s.turns.length?button('stop','停止本轮并重做','','slim'):'')+
      button('apply',s.turns.length?'从下一轮生效':s.opts.mode==='pickup'?'应用到本次任务':s.id?'保存项目设置':'应用到本次项目','','primary');
    if(target&&host.contains($(target))){
      $(target).focus({preventScroll:true});
      if(cursor!=null&&$(target).setSelectionRange)$(target).setSelectionRange(cursor,cursor);
    }
    dialog.scrollTop=scroll;
  }
  function update(s,focus){
    draw(s,focus);
    const key=readKey(s);
    if(s.catalog.has(key)||s.loading.has(key))return;
    s.loading.add(key);
    request('modelOptions',{driver:s.driver,model:chosenModel(s)}).then(v=>{
      s.catalog.set(key,v);
    },()=>{
      s.catalog.set(key,{items:[],note:'当前无法读取模型。可稍后刷新，或沿用自动设置。'});
    }).finally(()=>{
      s.loading.delete(key);
      if(valid(s)&&readKey(s)===key&&!s.restart&&!s.saving)draw(s);
    }).catch(problem);
  }
  function open(id){
    const job=id?pick():undefined;
    if(id&&(!job||job.compact||job.id!==id))throw Error('项目已切换，请重新打开设置。');
    const opts=job||{...ownerList(),mode:read().mode,feeFen:read().feeFen,harnessFen:read().harnessFen};
    if(!opts.leader||!opts.members.includes(opts.leader))throw Error('请先选择一位可用的 AI，再打开设置。');
    const live=active(job);
    const prefs=structuredClone((job||read()).tuning||blank());
    for(const driver of Object.keys(prefs.tools))if(!opts.members.includes(driver))delete prefs.tools[driver];
    const s=state={id,epoch:epoch(),opts,revision:job?.tuningRevision||0,
      turns:live.map(t=>[t.driver,t.role,t.slot,t.at]),prefs,driver:live[0]?.driver||opts.leader,
      stage:'all',catalog:new Map(),loading:new Set(),list:[],preset:'',name:'',message:''};
    modal(opts.mode==='pickup'?'本次任务的 AI 设置':id?'调整项目的 AI 设置':'AI 设置','<div id="tune-body"></div>',' ');
    s.host=$('tune-body');
    update(s,'ai-preference');
    request('presets',{}).then(v=>{
      if(!valid(s)||s.saving)return;
      s.list=v.presets;if(!s.restart)draw(s);
    }).catch(e=>{if(valid(s))problem(e);});
  }
  function typed(el){
    const s=state;
    if(!valid(s))return;
    if(el.id==='ai-name')s.name=el.value;
    if(el.id==='ai-tokens')edit(s,'maxTokens',/^[1-9]\d*$/.test(el.value)?Number(el.value):el.value);
  }
  function change(el){
    const s=state;
    if(!valid(s)||!el.id.startsWith('ai-'))return false;
    if(s.saving)return true;
    const value=el.value;
    if(el.id==='ai-pro-ok'){s.proOK=el.checked;return true;}
    if(el.id==='ai-name'||el.id==='ai-tokens'){typed(el);return true;}
    if(el.id==='ai-driver'){s.driver=value;s.stage='all';s.exact=false;}
    if(el.id==='ai-preference')s.prefs.preference=value;
    if(el.id==='ai-preset'){
      s.preset=value;s.name=s.list.find(p=>p.id===value)?.name||'';s.confirm='';s.message='';
    }
    if(el.id==='ai-model'||el.id==='ai-effort')edit(s,el.id.slice(3),value||undefined);
    if(el.id==='ai-output'){
      s.exact=value==='exact';
      edit(s,'maxTokens',s.exact?'':value==='auto'?0:value?Number(value):undefined);
    }
    update(s,el.id==='ai-output'&&s.exact?'ai-tokens':el.id);
    return true;
  }
  async function act(action,id){
    if(action==='ai')return open(id);
    const s=state;
    if(!valid(s)||s.saving)return;
    const key=action.slice(3);
    $('form-error').hidden=true;
    if(key==='cancel')return $('modal').close();
    if(key==='stage'&&stages(s.opts,s.driver).includes(id)){s.stage=id;s.exact=false;}
    if(key==='clear'||key==='remove'){
      const [driver,stage]=key==='remove'?id.split('|'):[s.driver,s.stage];
      const rows=s.prefs.tools[driver];
      if(rows&&Object.hasOwn(rows,stage)){
        delete rows[stage];
        if(!Object.keys(rows).length)delete s.prefs.tools[driver];
      }
      s.exact=false;s.proOK=false;
    }
    if(key==='reset'){s.prefs=blank();s.stage='all';s.proOK=false;s.exact=false;s.message='已在这里恢复自动，应用后生效。';}
    if(key==='refresh')s.catalog.delete(readKey(s));
    const entry=s.list.find(p=>p.id===s.preset);
    if(key==='load'&&entry){
      const next=structuredClone(entry.tuning);
      const skip=Object.keys(next.tools).filter(d=>!s.opts.members.includes(d));
      if(skip.length&&skip.length===Object.keys(next.tools).length)
        throw Error('该方案适用于 '+skip.map(name).join('、')+'。请先选择相应的工具。');
      for(const d of skip)delete next.tools[d];
      s.prefs=next;s.proOK=false;s.exact=false;s.stage='all';s.confirm='';
      s.driver=Object.keys(next.tools)[0]||s.opts.leader;
      s.message='已载入「'+entry.name+'」，应用后生效。'+(skip.length?'跳过未选工具 '+skip.map(name).join('、')+'。':'');
    }
    if(key==='cancel-preset')s.confirm='';
    if((key==='update'||key==='delete')&&entry)s.confirm=key;
    if(key==='back')s.restart=false;
    if(['apply','stop','restart','save','confirm-preset'].includes(key)){
      const deleting=key==='confirm-preset'&&s.confirm==='delete';
      if(!deleting)check(s);
      if(key==='save'||key==='confirm-preset'){
        if(key==='confirm-preset'&&(!s.confirm||!entry))throw Error('请重新选择方案。');
        const tuning=structuredClone(s.prefs);
        for(const id in tuning.tools)if(!s.opts.members.includes(id))delete tuning.tools[id];
        if(key==='confirm-preset')for(const [id,rules] of Object.entries(entry.tuning.tools)){
          if(!s.opts.members.includes(id))tuning.tools[id]=rules;
        }
        s.saving=true;
        try{
          const res=await request(deleting?'deletePreset':'savePreset',{
            ...(key==='confirm-preset'?{preset:entry.id,revision:entry.revision}:{}),
            ...(!deleting?{name:s.name,tuning}:{})});
          if(!valid(s))return;
          s.preset=res.preset||'';s.list=res.presets;s.confirm='';
          s.name=res.presets.find(p=>p.id===s.preset)?.name||'';
          s.message=deleting?'方案已删除，已有项目不受影响。':'方案已保存。点击下方按钮才会用于本项目。';
        }finally{s.saving=false;}
      }else{
        if(billable(s)&&!s.proOK)throw Error('请确认 V4 Pro 的费用提示，或改用自动模型。');
        if(key==='stop'){s.restart=true;draw(s);return;}
        if(s.id){
          if(pick()?.id!==s.id)throw Error('项目已切换，请重新打开设置。');
          if(key==='restart'&&!s.restart)return;
          s.saving=true;
          try{
            await request('tune',{id:s.id,revision:s.revision,tuning:s.prefs,confirmPro:billable(s)&&!!s.proOK,turns:s.turns,apply:key==='restart'?'restart':'next'});
          }finally{s.saving=false;}
          if(!valid(s))return;
          $('modal').close();await sync();
          toast(key==='restart'?'已按新设置继续':'AI 设置已保存，后续请求使用新设置。');
        }else{
          const now=ownerList();
          if(now.leader!==s.opts.leader||now.members.join()!==s.opts.members.join()||now.reviewer!==s.opts.reviewer)
            throw Error('成员已变化，请重新打开设置。');
          $('modal').close();write(s.prefs,billable(s)&&!!s.proOK);toast(s.opts.mode==='pickup'?'已应用到本次任务。':'已应用到本次项目。');
        }
        return;
      }
    }
    update(s);
  }
  return {buttonFor,label,typed,change,custom,act:async(...args)=>{
    try{await act(...args);}
    catch(err){
      if(!valid(state))return problem(err);
      problem(err);$('form-error').scrollIntoView({block:'nearest'});
    }
  }};
}
