'use strict';
// The renderer never receives a local path or an unrestricted file reader.
// A short-lived handle from the system picker identifies a frozen version.
function createDailyBoard({modal,toast,problem,choice,pick,source,show,render,sync,remember,refresh,edit,epoch,forget,selectedFiles}){
  const name=TeamGuide.name;
  const request=(op,args)=>window.relay.team(op,args);
  const btn=(key,title,ico='',cl='link',value='',disabled=false)=>button('team-day-'+key,title,ico,cl,value,disabled);
  const fresh=()=>({mode:'team',modeManual:false,limit:40,directLimit:1,feeFen:null,harnessFen:null,tuning:{preference:'auto',tools:{}},strictTeam:false,items:[],draftId:''});
  let data=fresh(),selectedFile,preview,pins=[],query={stage:'',days:0,owner:'',archive:false,text:''};
  let pending=false,approvedPro='';
  function reset(saved){
    resetSearch();selectedFile=preview=null;pins=[];pending=false;approvedPro='';
    data={...fresh(),...saved?.data};query={stage:'',days:0,owner:'',archive:false,text:'',...saved?.query};
  }
  function effective(opts){
    if(data.mode!=='direct')return opts;
    return {...opts,members:opts.leader?[opts.leader]:[],reviewer:opts.leader,pendingReviewer:''};
  }
  const ownerList=()=>effective(choice()||{members:[]});
  const ai=createTuning({modal,btn,request,epoch,pick,ownerList,read:()=>data,sync,toast,problem,
    write:(prefs,accepted)=>{
      remember();data.tuning=prefs;
      approvedPro=accepted?ModelScope.key({...ownerList(),mode:data.mode},prefs):'';
      render();
    }});
  const limit=()=>data.mode==='direct'?data.directLimit:data.limit;
  const amount=fen=>fen==null?'未设上限':'¥'+(fen/100).toFixed(2);
  const cash=n=>'¥'+(n/1000000).toFixed(6).replace(/(\.\d\d[0-9]*?)0+$/,'$1');
  let feeTarget;
  function showFeeImpact(){
    const out=$('fee-impact');if(!out)return;
    const value=id=>$(id+'-remove')?.checked||!$(id+'-new').value.trim()?null:Math.round(Number($(id+'-new').value)*100);
    const affected=ProjectCosts.affected({...feeTarget,feeFen:value('fee'),harnessFen:value('harness')},source().channels);
    out.hidden=!affected.length;
    out.textContent=affected.length?'按这组上限，以下成员会在发送前暂停　'+affected.join('、')+'。可返回更换成员，或保持限制。':'';
  }
  function feesForm(fen,fees,harness,target=ownerList()){
    feeTarget=target;
    return '<div class="fee-form"><label for="fee-new">整个项目的 AI 费用上限（元）</label>'+
      '<input id="fee-new" type="text" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="选填，例如 2.00" value="'+(fen==null?'':esc((fen/100).toFixed(2)))+'">'+
      (fen!=null?'<label class="fee-remove"><input type="checkbox" id="fee-remove">取消金额上限</label>':'')+
      '<p>0 元会拦住付费调用。含返工和续跑，与需求里的活动经费分开。</p>'+
      '<label for="harness-new">其中，Harness 最多使用（元）</label>'+
      '<input id="harness-new" type="text" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="选填，Flash 和 Pro 共用" value="'+(harness==null?'':esc((harness/100).toFixed(2)))+'">'+
      (harness!=null?'<label class="fee-remove"><input type="checkbox" id="harness-remove">取消 Harness 单独上限</label>':'')+
      '<p>两项都填时，以更低的剩余额度为准。两项都留空只限制轮数。</p>'+
      '<p id="fee-impact" class="fee-warning" role="status" hidden></p>'+
      (fees?.count?'<p>'+(fees.spent?'已估算 '+cash(fees.spent)+'。':'')+(fees.held?'预留 '+cash(fees.held)+'，未收到用量回执。':'')+'上限需覆盖两项合计。</p>':'')+
      (fees?.missing?'<p class="fee-warning">已有 '+esc(fees.missing)+' 轮无法核算。新上限只覆盖有记录的费用和后续调用。</p>':'')+
      '<p>Flash 和 Pro 先预留再按用量估算。设置项目金额后，只允许原生 Harness、通过套餐检查的 Codex、免费 OpenCode 和本地模型。单独派发和外部聊天不计入项目上限。费用以服务商账单为准。</p>'+
      '<details class="ai-explain"><summary>AI 使用限制</summary>'+TeamGuide.limitations()+'</details></div>';
  }
  function readFee(old,key='fee'){
    const value=$(key+'-new').value.trim();
    if($(key+'-remove')?.checked||!value&&old==null)return null;
    if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(value))throw Error('请填写 0 到 999999.99 元，最多两位小数。'+(old!=null?'如要取消，请勾选「'+(key==='fee'?'取消金额上限':'取消 Harness 单独上限')+'」。':''));
    const [whole,fraction='']=value.split('.');
    return Number(whole)*100+Number(fraction.padEnd(2,'0'));
  }
  const buttons=mode=>'<button type="button" aria-pressed="'+(data.mode===mode)+'" data-act="team-day-mode" data-value="'+mode+'">'+
    icon(mode==='direct'?'play':'branch',15)+(mode==='direct'?'直接做':'多人协作')+'</button>';
  function hint(input){
    if(data.assignment)return '已按你确认的分工安排，断线会停下。';
    if(data.modeManual)return data.mode==='direct'?'已选直接做 · 一位 AI 出成品':'已选协作 · 分工后再检查';
    const advice=WorkIntent.advise(input,selectedFiles?.(input,data));
    if(advice.mode!==data.mode)return '当前设置已保留。'+advice.why;
    return advice.why;
  }
  function recommend(el){
    const text=el.value;
    const before=data.mode;
    if(!data.modeManual&&!choice()?.pendingReviewer&&!data.strictTeam&&!data.draftId&&!data.edition&&!ai.custom(data.tuning)){
      data.mode=WorkIntent.advise(text,selectedFiles?.(text,data)).mode;
      if(before!==data.mode){
        approvedPro='';
        for(const b of document.querySelectorAll('[data-act="team-day-mode"]'))b.setAttribute('aria-pressed',String(b.dataset.value===data.mode));
        if($('project-limit'))$('project-limit').value=limit();
      }
    }
    if($('mode-tip'))$('mode-tip').textContent=hint(text);
    return before!==data.mode;
  }
  function bar(brief){
    return '<div class="daily-bar"><div class="mode-pick" role="group" aria-label="选择工作方式">'+buttons('direct')+buttons('team')+'</div>'+
      '<span id="mode-tip" aria-live="polite">'+esc(hint(brief))+'</span>'+
      btn('fees','AI 费用 · '+amount(data.feeFen),'settings','link fee-trigger')+'</div>';
  }
  function advanced(){
    return '<div class="daily-limit"><label for="project-limit">项目最多</label><input id="project-limit" type="number" aria-label="项目轮数上限" min="1" max="120" value="'+limit()+'"> 轮'+
      ai.buttonFor(data.tuning)+button('team-template-list','任务模板','note','link')+btn('rules','AI 使用限制')+'</div>';
  }
  function helpers(){
    return '<div class="brief-helper"><div class="buttons">'+button('team-template-list','任务模板','note','link')+button('team-example','填入示例 · 只填文字','','link')+
      btn('pick','选文件','files')+btn('pins','引用约定','pin')+'</div>'+
      '<small class="file-types">Excel (.xlsx)、CSV、TXT、MD，限 1 MB。请勿填写密钥</small>'+button('team-draft',data.draftId?'更新草稿':'存草稿','archive','link')+'</div>';
  }
  const provenance=item=>esc(item.name)+' · '+esc(item.range)+' · '+time(item.updated,'long')+' · 版本 '+esc(item.hash.slice(0,8));
  const eligible=(item,opts)=>opts.members.length&&item.allow.includes(opts.leader)&&item.allow.includes(opts.reviewer||opts.leader)&&
    item.allow.every(v=>opts.members.includes(v));
  const stamp=opts=>JSON.stringify([opts.leader||'',opts.reviewer||opts.leader||'',[...opts.members].sort()]);
  const carryText=(brief,edition=data.edition)=>[brief,...(edition?.terms||[]).filter(t=>t.status==='use').map(t=>'上一版已确认　'+t.text)].join('\n');
  function resetConsent(opts){
    for(const t of data.edition?.terms||[])if(t.status==='use'&&t.recipients!==stamp(opts)){
      t.status='pending';delete t.recipients;t.changed=true;delete data.ignoredFiles;
    }
  }
  function conditions(){
    const terms=data.edition?.terms||[];
    if(!terms.length)return '';
    const count=s=>terms.filter(x=>x.status===s).length;
    const members=ownerList().members;
    return '<div class="edition-card"><b aria-live="polite">上版补充条件　已沿用 '+count('use')+' · 待选择 '+count('pending')+' · 不会带入 '+count('skip')+'</b>'+
      '<small>'+esc(members.length?'沿用后可发给 '+members.map(name).join('、')+'。更换接收人需重新确认。':'请先选择接收人。')+' 只发送已选为沿用的条件，附件另行确认。相互冲突时只选生效的一条。</small>'+
      terms.map((t,i)=>'<div class="edition-line"><div><strong>'+esc(t.text)+'</strong><small>'+esc(t.source+' · '+t.label+' · '+
        (t.status==='use'?'已沿用':t.status==='skip'?'不会带入':t.changed?'接收人已变化，待选择':'待选择'))+'</small>'+
        (t.past?'<small class="caution">日期已过，请核对是否仍适用。</small>':'')+'</div>'+
        (t.status==='use'||t.revoked?'':btn('carry','沿用','shield','slim',i,!members.length))+
        (t.status==='skip'?'':btn('omit','本次不用','','link',i))+'</div>').join('')+'</div>';
  }
  function manifest(){
    const rows=data.edition?.items||[];
    const reason=data.edition?'<label class="revision-note">这版改动的原因（可选，仅在本机对照）<input maxlength="220" id="edition-note" value="'+esc(data.edition.reason||'')+'" placeholder="例如，换了集合地点。具体要求请写在需求框里"></label>':'';
    if(!rows.length)return reason+conditions();
    const pending=rows.filter(r=>r.status==='pending').length;
    return reason+conditions()+'<div class="edition-card"><b>上版用了 '+rows.length+' 份资料，'+(pending?pending+' 份待确认':'已逐份确认')+'</b>'+
      '<small>只列出文件名和范围。上次的原文与授权不会自动带入。沿用的是已存片段，不会重新读取磁盘。</small>'+
      rows.map((r,i)=>{
        const used=data.items.some(x=>x.priorRef===r.ref);
        return '<div class="edition-line"><div><strong>'+esc(r.name)+'</strong><small>'+esc(r.range)+' · '+esc(r.hash.slice(0,8))+
          ' · '+(used?(r.status==='reuse'?'沿用已存片段':'已替换'):r.status==='skip'?'本次不用':'待确认')+'</small></div>'+
          (used?'':(r.revoked?'':btn('reuse','预览并沿用','shield','slim',i))+
          btn('replace','选新文件','files','slim',i)+(r.status==='skip'?'':btn('skip','本次不用','','link',i)))+'</div>';
      }).join('')+'</div>';
  }
  function list(){
    const box=$('chosen-materials');
    if(!box)return;
    const opts=ownerList();
    resetConsent(opts);
    const editModel=document.querySelector('.tune-new');
    if(editModel){
      const text='AI 设置 · '+ai.label(data.tuning);
      if(editModel.textContent!==text)editModel.outerHTML=ai.buttonFor(data.tuning);
    }
    if(approvedPro!==ModelScope.key({...opts,mode:data.mode},data.tuning))approvedPro='';
    const repeated=DeliveryIntent.overlaps(data.items);
    box.innerHTML=manifest()+repeated.map(g=>'<p class="caution" role="status">'+esc(g.caption)+'。开始前可选择只发一次。</p>').join('')+data.items.map((item,i)=>'<div class="material-item'+(eligible(item,opts)?'':' invalid')+'"><div><b>'+esc(item.name)+
      '</b><small>'+esc(item.range)+' · '+esc(item.hash.slice(0,8))+'</small>'+(item.selection?'<p class="cut-state'+(item.selection.last-item.selection.first+1<item.selection.total?' incomplete':'')+'">'+esc(coverage(item))+'</p>':'')+'<p>'+esc(eligible(item,opts)?'只发给 '+item.allow.map(name).join('、'):'成员已变化，请重新确认接收人')+'</p></div>'+
      (item.kind!=='pin'&&!item.reusedFrom?btn('range','修改范围','','slim',i):'')+btn('inspect','预览与权限','shield','slim',i)+btn('remove','移除','close','link',i)+'</div>').join('');
    box.hidden=!data.items.length&&!data.edition;
  }
  function config(opts){
    const direct=data.mode==='direct';
    return {direct,strictTeam:data.strictTeam,feeFen:data.feeFen,harnessFen:data.harnessFen,tuning:data.tuning,limit:limit(),settings:effective(opts)};
  }
  function input(options,draft=false){
    const opts=effective(options||{members:[]});
    if(data.assignment)WorkIntent.validate(data.assignment,{...opts,mode:data.mode});
    if(data.mode==='team'&&data.strictTeam&&(!opts?.leader||opts.members.length<2))
      throw Error('请先选择至少两款工具，或取消「需要所选工具都参与」。');
    if(!draft&&data.edition?.items.some(r=>r.status==='pending'))throw Error('请先确认上版资料，选择沿用、替换或本次不用。');
    resetConsent(opts);
    if(!draft&&data.edition?.terms?.some(t=>t.status==='pending'))throw Error('请逐条选择上版补充条件，确认沿用或本次不用。');
    const edition=data.edition?{...data.edition,terms:data.edition.terms?.map(({ref,status,recipients})=>({ref,status,recipients}))}:undefined;
    const config={substitutions:data.substitutions,assignment:data.assignment,ignoredFiles:data.ignoredFiles,edition,mode:data.mode,limit:limit(),feeFen:data.feeFen,harnessFen:data.harnessFen,tuning:data.tuning,draftId:data.draftId};
    if(!opts?.leader&&draft&&!data.items.length)return {...config,unassigned:true};
    if(!opts?.leader)throw Error('请先选一位可用的 AI。');
    if(!Number.isInteger(limit())||limit()<1||limit()>120)throw Error('请把项目轮数上限设为 1 至 120。');
    if(data.items.some(it=>!eligible(it,opts)))throw Error('请点资料旁的「预览与权限」，重新确认接收人。');
    return {...opts,...config,strictTeam:data.strictTeam,
      confirmPro:!draft&&approvedPro===ModelScope.key({...opts,mode:data.mode},data.tuning),
      sources:data.items.map(({token,allow,priorRef})=>({token,allow,priorRef}))};
  }
  const selectedRange=item=>item?.selection;
  const coverage=item=>{
    const r=selectedRange(item);
    if(!r)return '';
    const chosen=r.last-r.first+1,rest=r.total-chosen;
    return '已选 '+chosen+' / '+r.total+' 行'+(rest?'，还有 '+rest+' 行未选':'，已包含全部行');
  };
  function updateCut(){
    if(!$('cut-first')||!$('cut-last')||!selectedFile)return;
    const first=Number($('cut-first').value),last=Number($('cut-last').value),total=selectedFile.file.count;
    const valid=Number.isInteger(first)&&Number.isInteger(last)&&first>0&&first<=last&&last<=total;
    $('cut-count').textContent=valid?coverage({selection:{first,last,total}}):'请输入 1 到 '+total+' 之间的有效起止行';
    $('cut-count').classList.toggle('incomplete',!valid||first>1||last<total);
  }
  function offerFile(file,index=-1,previous=null,all=false){
    if(file.sheets){
      selectedFile={file,index,previous,all};
      const chosen=previous?.hash===file.hash?previous?.selection?.sheetIndex:null;
      return modal('选一张工作表','<div class="source-info"><b>'+esc(file.name)+'</b><p>只读所选表的可见数据。'+
        (file.hiddenSheets?'已排除 '+file.hiddenSheets+' 张隐藏表或非普通工作表。':'')+'</p></div>'+
        '<label>工作表<select id="sheet-choice">'+file.sheets.map((name,i)=>'<option value="'+i+'"'+(chosen===i?' selected':'')+'>'+esc(name)+'</option>').join('')+
        '</select></label><p>首个非空行用作表头。下一步可勾选列和范围，确认前不会发送资料。</p>',
        button('dismiss','取消')+btn('sheet','选择行列','right','primary'));
    }
    const csv=!!file.columns,count=file.count;
    const prior=previous?.hash===file.hash&&previous?.selection?.sheetIndex===file.sheetIndex?selectedRange(previous):null;
    selectedFile={file,index,allow:previous?.allow,priorRef:previous?.priorRef,reply:previous?.reply};
    const first=all?1:prior?.first||1,last=all?count:prior?.last||Math.min(30,count);
    modal('选择要分享的内容','<div class="source-info"><b>'+esc(file.name)+'</b><p>'+time(file.updated,'long')+' · 版本 '+esc(file.hash.slice(0,8))+
      ' · 共 '+count+' 行</p>'+(file.sheet?'<p><b>'+esc(file.sheet)+'</b>　表头在第 '+file.headerRow+' 行。只对可见的非空数据行编号。</p>'+
        file.warnings.map(x=>'<p>'+esc(x)+'</p>').join('')+btn('switchSheet','换工作表','','link'):'')+'</div><div class="file-cut"><p>'+esc(csv?'先勾选列，表头会保留。行号从第一条数据算起。':'选择要分享的文字行。')+'</p>'+
      (csv?'<div class="select-fields">'+file.columns.map((h,i)=>'<label><input type="checkbox" data-column="'+i+'"'+(prior?.columns?.includes(i)?' checked':'')+'>'+esc((file.letters?file.letters[i]+'　':'')+h)+'</label>').join('')+'</div>':'')+
      '<div class="cut-lines"><label>起始行<input type="number" value="'+first+'" id="cut-first" min="1" max="'+count+'"></label>'+
      '<label>结束行<input type="number" id="cut-last" value="'+last+'" min="1" max="'+count+'"></label>'+
      btn('allRows','选择全部行','','slim')+'</div><b id="cut-count" role="status"></b>'+
      '<small>只改变行数，不会多选列。预览后还需确认接收人。单份最多 12,000 字，资料合计最多 18,000 字。</small></div>',
      button('dismiss','取消')+btn('slice','预览选中内容','right','primary'));
    updateCut();
  }
  async function recut(index,previous,all=false){
    const mark=epoch();
    let file=previous.file;
    if(file&&!await request('canRecut',{handle:file.handle,hash:previous.hash}))file=null;
    if(!file){
      if(mark!==epoch())return;
      file=await request('pickMaterial');
      if(file&&file.hash!==previous.hash)throw Error('选择的文件和原版本不同。需要换文件时，请先移除原资料再添加。');
    }
    if(mark===epoch()&&file&&(previous?.reply||$('chosen-materials')))offerFile(file,index,previous,all);
  }
  function partial(){
    return data.items.flatMap((item,index)=>{
      const r=selectedRange(item);
      if(!r||r.first===1&&r.last===r.total)return [];
      // Multiple approved pieces can cover one table. Combine ranges only
      // for identical columns, recipients and the same version of the file.
      const signature=x=>JSON.stringify([x.hash,x.name,x.selection?.sheetIndex,x.selection?.columns,[...x.allow].sort()]);
      const pieces=data.items.filter(x=>x.selection&&signature(x)===signature(item));
      if(pieces[0]!==item)return [];
      let end=0,chosen=0;
      for(const {first,last} of pieces.map(x=>x.selection).sort((a,b)=>a.first-b.first)){
        chosen+=Math.max(0,last-Math.max(first-1,end));end=Math.max(end,last);
      }
      return chosen<r.total?[{index,name:item.name,total:r.total,text:coverage({selection:{first:1,last:chosen,total:r.total}})}]:[];
    });
  }
  function audience(item,index=-1){
    const reply=item.reply,project=pick();
    if(reply&&(!project||project.id!==reply.id||project.updated!==reply.updated))throw Error('当前问题已变化，请重新打开。');
    const {leader,members,reviewer}=reply?project:ownerList();
    const required=reply?.required||[leader,reviewer];
    preview={item,index,leader,reviewer,members:members.join(',')};
    const labels=members.map(m=>'<label><input type="checkbox" data-allow="'+esc(m)+'"'+
      (required.includes(m)?' checked disabled':item.allow?.includes(m)?' checked':'')+'>'+esc(name(m))+
      (m===leader?'（负责人）':m===reviewer?'（复核人）':required.includes(m)?'（相关分工）':'')+'</label>').join('');
    modal('确认资料和接收人','<div class="source-info"><b>'+provenance(item)+'</b><p class="cut-state">'+esc(coverage(item))+'</p></div>'+
      (reply?'<p>补充给'+esc(reply.where)+'。只保存到当前问题，点击继续后才会发送。相关步骤的执行人和依赖此结果的人需要授权，其他已验收工作保留。</p>':'')+
      '<pre class="material-text" tabindex="0">'+esc(item.text)+'</pre>'+
      '<div class="file-cut"><h3>谁能收到这段原文</h3><div class="select-fields">'+labels+'</div>'+
      '<small>负责人和指定复核人需要核对原文。其他成员由你勾选。已选片段会随项目和备份保留。成员写入共享记录或成果的内容，工作区内其他工具也可能看到。请先去掉敏感信息。</small></div>',
      (item.kind!=='pin'&&!item.reusedFrom?btn('recut','重选范围','back','link'):button('dismiss','取消'))+
      btn('keep',reply?'确认补到这个问题':index<0?'加入本次需求':'确认本次选择','check','primary','',!leader));
  }
  function showPins(list){
    pins=list;
    modal('引用以前确认过的约定','<p>只带入你选中的那一条。原项目或约定后续撤回时会停止引用。</p>'+
      (list.length?'<div class="daily-pins">'+list.map((p,i)=>'<article><small>'+esc(p.title)+' · '+time(p.updated,'long')+
       '</small><p>'+esc(p.text)+'</p>'+btn('usepin','预览与权限','right','slim',i)+'</article>').join('')+'</div>':
       '<p class="blank-pins">还没有置顶约定。打开已有项目，在「资料与约定」中确认一条需要复用的约定即可。</p>'),button('dismiss','关闭'));
  }
  const privacy=projectPrivacy({request,btn,modal,source,epoch,toast,sync,
    guard:j=>{
      if(data.edition?.parent===j.id||data.items.some(f=>f.origin?.project===j.id||f.reusedFrom===j.id))
        throw Error('新需求还在沿用这个项目。请先处理新需求，再清除本机副本。');
    },
    removed:id=>{
      if(data.draftId===id){clear();forget(id,true);}else forget(id,false);
      pins=[];preview=selectedFile=null;resetSearch();query.text='';query.offset=0;
    }});
  function references(j){
    const refs=j.sources||[],pins=j.pins||[];
    if(!j.root&&!refs.length)return privacy.control(j);
    return '<section class="panel sources-panel"><details data-open="materials"'+(refs.length||pins.length?' open':'')+'><summary>资料与约定'+
      (refs.length?' · '+refs.length+' 份资料':'')+(pins.length?' · '+pins.length+' 条置顶':'')+'</summary>'+
      refs.map(it=>'<div class="ref-line"><div><b>'+provenance(it)+'</b><p>'+(it.responseTo?'追问补充 · ':'')+esc(it.revoked?'已撤回，不再附带原文':'原文接收人　'+it.allow.map(name).join('、'))+
        '</p></div>'+(it.revoked?'':btn('withdraw','撤回引用','','link',it.ref))+'</div>').join('')+
      pins.map(p=>'<div class="ref-line"><div><b>'+icon('pin',14)+' '+esc(p.text)+'</b><p>由你确认 · '+time(p.updated,'long')+'</p></div>'+
        btn('unpin','撤回约定','','link',p.id)+'</div>').join('')+
      (j.root&&j.stage!=='ended'?'<div class="between"><small>固定你确认过的约定。新项目需要手动引用。</small>'+btn('pin','置顶约定','pin','slim',j.id)+'</div>':'')+
      '</details>'+privacy.control(j)+'</section>';
  }
  const intensity={off:'直接回答',none:'不额外思考',minimal:'最少思考',on:'启用思考',low:'轻度思考',medium:'适中思考',high:'深入思考',xhigh:'更深入思考',max:'最高思考强度',client:'由客户端选择思考强度'};
  const stageName={plan:'拆分',worker:'执行',review:'复核分工',merge:'整合',direct:'直接做',final:'总验收',all:'通用'};
  function roundLine(t){
    const a=t.allocation||{},model=t.model||a.model;
    const title=name(t.driver)+' · '+(t.label||stageName[t.role]||'处理');
    const state=t.state==='completed'?'已完成':t.localStop?'未发送':t.state==='interrupted'?(t.sentAt?'发出后中断':'已中断'):t.state==='failed'?(t.sentAt?'发出后未完成':'未完成'):t.sentAt?'已发出':t.state==='running'?'准备发送':'发送状态未确认';
    return [title,state,model||(t.end?'未记录模型':'等待确认模型'),
      a.effort&&(a.thinking==='advice'?'建议':'')+(intensity[a.effort]||a.effort)].filter(Boolean).join(' · ');
  }
  function nextLine(j){
    const n=j.nextRound;
    if(!n||n.unassigned)return '等待分工确定，再按各阶段设置执行';
    const suggested=n.driver==='qwenwork'||(n.driver==='dsh'&&source().channels?.dsh?.mode!=='native');
    return [name(n.driver)+' · '+stageName[n.stage],n.model||'自动选模型',
      n.effort?(suggested?'建议':'')+(intensity[n.effort]||n.effort):'自动调节思考',
      n.maxTokens?'输出设置 '+n.maxTokens+' 词元':'',n.preference==='quality'?'质量优先':n.preference==='economy'?'节省用量':''].filter(Boolean).join(' · ');
  }
  function modelBar(j,canPause,busy){
    const readonly=j.contentPassed||['done','ended','exporting'].includes(j.stage);
    const calls=j.recent||[],live=calls.filter(t=>!t.end&&t.state==='running');
    const finished=calls.findLast(t=>t.sentAt||t.state==='completed');
    const last=live.some(t=>t.sentAt&&(t.role==='final'||j.mode==='direct'))&&j.usage?.needed===0;
    const changed=live.some(t=>(t.allocation?.revision||0)<(j.tuningRevision||0));
    const row=(label,text)=>'<div class="dispatch-row"><b>'+label+'</b><span>'+esc(text)+'</span></div>';
    const actions=readonly?button('team-viewModels','模型与思考强度 · 只读','settings','slim',j.id):
      btn('ai','模型与思考强度','settings','slim tune-link',j.id,busy);
    return '<section class="dispatch-bar" aria-label="项目模型设置"><div class="dispatch-head"><h2 title="'+esc(j.title)+'">'+esc(j.title)+'</h2><div class="buttons">'+
      actions+(canPause?button('team-pause','暂停','pause','slim',j.id,busy):'')+
      (['done','ended'].includes(j.stage)?button('team-newTuning','用新设置再做一版','note','link',j.id,busy):'')+'</div></div>'+
      (live.length?live.map(t=>row('本轮',roundLine(t))).join(''):finished?row('上一轮',roundLine(finished)):row('本轮','还没有发出请求'))+
      (readonly?row('下轮',j.stage==='ended'?'当前已结束，恢复前不会再发请求。':'无需再发送。原项目设置与成果保留。'):
       last?row('下轮','计划中的最后一轮已发出。新设置只在后续返工或追加请求时生效。'):
       row('预计下轮',nextLine(j))+(changed?'<small>本轮沿用原设置，新设置从下轮生效。</small>':''))+'</section>';
  }
  function modelHistory(j){
    const list=(j.recent||[]).slice().reverse();
    const preferences=Object.entries(j.tuning?.tools||{}).flatMap(([id,rules])=>Object.entries(rules).map(([stage,a])=>
      [name(id),stageName[stage],a.model==='auto'?'自动选模型':a.model,intensity[a.effort],a.maxTokens?a.maxTokens+' 词元':''].filter(Boolean).join(' · ')));
    const preset=({quality:'质量优先',economy:'节省用量'})[j.tuning?.preference]||'自动';
    modal('模型与思考强度 · 只读','<div class="dispatch-history"><h3>项目最后保存的设置</h3><p>'+esc(preset)+'</p>'+
      preferences.map(p=>'<p>'+esc(p)+'</p>').join('')+'<h3>最近的轮次</h3><small>最多显示 60 轮。模型名以客户端回报为准，标为“建议”的设置由客户端决定是否采用。</small>'+
      (list.length?list.map(t=>'<div><b>'+esc(roundLine(t))+'</b>'+allocation(t)+'</div>').join(''):'<p>没有调用记录。</p>')+'</div>',
      button('dismiss','关闭')+(['done','ended'].includes(j.stage)?button('team-newTuning','用新设置再做一版','settings','primary',j.id):''));
  }
  function budget(j){
    const enabled=['queued','waiting','failed','paused'].includes(j.stage);
    const u=j.usage;
    if(!u)return '';
    const f=u.fees;
    const live=(j.recent||[]).filter(t=>!t.end&&t.state==='running'&&t.allocation).map(t=>
      '<div class="tune-active"><b>'+esc(t.model||name(t.driver))+'</b>'+allocation(t)+'</div>').join('');
    const edited=j.recent?.some(t=>!t.end&&(t.allocation?.revision||0)<j.tuningRevision);
    const proNext=ModelScope.proStages(j).length>0;
    const activeModel=(j.recent||[]).filter(t=>!t.end&&t.state==='running').map(t=>t.model||name(t.driver)).join('、');
    const onlyFlash=j.stage==='done'&&j.harnessModels?.length===1&&j.harnessModels[0]==='deepseek-flash';
    const cost=ProjectCosts.summary(j);
    const money=cost?'<div class="fee-summary"><b>AI 费用</b>'+cost.tags.map(t=>'<span>'+esc(t)+'</span>').join('')+
      btn('rules','AI 使用限制')+'<details data-open="fees" class="fee-detail"><summary>金额明细与范围</summary>'+
      cost.details.map(t=>'<p>'+esc(t)+'</p>').join('')+'</details></div>':'';
    return '<div class="day-budget"><span>项目用量　<b>'+esc(u.used??u.sent)+'</b> / '+esc(j.limit??'未设置')+' 轮'+
      (u.short&&enabled?' · 至少还差 '+esc(u.short)+' 轮':'')+'</span>'+
      (enabled?btn('limit','调整上限','','link',j.id):'')+
      (edited?'<small class="active-rule">已启动的轮次沿用原设置。'+
        (u.needed===0&&j.recent.some(t=>t.sentAt&&!t.end&&(t.role==='final'||j.mode==='direct'))?'本轮仍用 '+esc(activeModel)+'。这是计划中的最后一轮，只有返工或继续时才会用'+(proNext?' Pro':'新设置')+'。':'下一轮才会使用新设置。')+'</small>':'')+
      (onlyFlash?'<small class="active-rule">Harness 本次只使用 Flash，未调用 Pro。</small>':'')+live+money+'</div>';
  }
  function allocation(t){
    const a=t.allocation,f=t.fee;
    if(!a)return '';
    const output=({parameter:'输出上限',advice:'建议输出',bridge:'插件申请上限'})[a.output];
    const effort=({client:'思考由客户端决定',off:'直接回答',none:'不额外思考',minimal:'最少思考',on:'启用思考',low:'轻度思考',medium:'适中思考',high:'深入思考',xhigh:'更深入思考',max:'最高思考强度'})[a.effort]||a.effort;
    const charge=['flash','pro'].includes(f?.kind)?' · '+(f.used==null?'预留 '+cash(f.reserve):'估算 '+cash(f.used)):t.requiredFee?' · 未发送，需预留 '+cash(t.requiredFee):'';
    return '<small class="fee-round">'+(a.model&&!t.model?'拟用 '+esc(a.model)+' · ':'')+esc(a.reason)+' · '+esc(output)+' '+esc(a.maxTokens)+' 词元 · '+
      (a.thinking==='advice'?'建议':'')+esc(effort)+charge+'</small>';
  }
  function parked(j,badge){
    const draft=j.stage==='draft',waiting=j.stage==='queued';
    const line=source().projects.filter(a=>a.stage==='queued').slice().sort((a,b)=>String(a.queuedAt||a.created).localeCompare(b.queuedAt||b.created));
    return '<section class="panel team-current"><div class="between">'+badge(j)+'<small>'+time(j.updated,'long')+'</small></div>'+
      '<h2>'+esc(j.title)+'</h2><p>'+esc(j.message)+'</p>'+
      (waiting?'<div class="queue-flag">排在第 '+(line.findIndex(x=>x.id===j.id)+1)+' 位 · 将自动接着做</div>':'')+
      '<div class="day-brief">'+esc(j.brief)+'</div><p>'+esc(j.members.map(name).join('、')||'暂未选择 AI')+' · '+(j.mode==='direct'?'直接做':'多人协作')+
      ' · 最多 '+esc(j.limit)+' 轮 · AI 费用'+amount(j.feeFen)+'</p><div class="buttons">'+(draft?btn('edit','继续编辑','note','primary',j.id):'')+
      (waiting?ai.buttonFor(j.tuning,j.id)+btn('limit','调整上限','settings','slim',j.id):'')+
      (draft||waiting?btn('cancel',draft?'放弃草稿':'取消排队','close','slim',j.id):btn('archive',j.archived?'移出归档':'归档','archive','slim',j.id))+
      '</div></section>'+references(j);
  }
  function select(key,title,rows){
    return '<select aria-label="'+title+'" data-filter="'+key+'">'+rows.map(([k,v])=>'<option value="'+esc(k)+'"'+
      (String(query[key])===k?' selected':'')+'>'+esc(v)+'</option>').join('')+'</select>';
  }
  let searchToken='',searchTimer=0,searchHits=new Map(),searchIndex=0,searchStatus='';
  function resetSearch(){
    clearTimeout(searchTimer);searchIndex++;searchToken=searchStatus='';searchHits.clear();
  }
  function findLocal(items){
    const text=query.text.trim();
    if(!text){if(searchToken)resetSearch();return;}
    const token=JSON.stringify([text,!!query.deep,items.map(j=>[j.id,j.updated])]);
    if(token===searchToken)return;
    resetSearch();searchToken=token;
    const id=searchIndex;
    searchStatus='正在本机查找…';
    searchTimer=setTimeout(async()=>{
      try{
        const rows=await request('search',{query:text,deep:!!query.deep});
        if(id!==searchIndex)return;
        searchHits=new Map(rows.map(row=>[row.id,row.hits]));
        searchStatus='';
      }catch{if(id===searchIndex)searchStatus='暂时只能查标题，请重新搜索。';}
      if(id===searchIndex)refresh();
    },130);
  }
  function history(items,selected,badge){
    if(!items.length)return source().summaryCount?'<section class="panel crew-history"><div class="daily-heading"><h3>我的项目</h3></div>'+privacy.summaryLink()+'</section>':'';
    findLocal(items);
    const match=j=>!query.text.trim()||searchHits.has(j.id)||j.title.toLowerCase().includes(query.text.trim().toLowerCase());
    const owners=[...new Set(items.map(j=>j.leader).filter(Boolean))];
    const opts=[['','全部状态'],['active','进行中'],['held','需要处理'],['answer','等我回答'],['done','已完成'],['draft','草稿'],['queued','排队中'],['parked','暂时搁置'],['ended','已结束'],['cancelled','已取消']];
    const records=items.filter(j=>!!j.archived===query.archive&&(!query.owner||query.owner===j.leader)&&
      (!query.days||Date.now()-Date.parse(j.updated)<=Number(query.days)*86400000)&&(!query.stage||
        (query.stage==='active'?['planning','working','merging','reviewing','final','exporting'].includes(j.stage):
        query.stage==='held'?['paused','waiting','failed'].includes(j.stage)&&!['parked','answer'].includes(j.attention):
        query.stage==='answer'?j.attention==='answer':
        query.stage==='parked'?j.attention==='parked':query.stage===j.stage))&&match(j));
    const n=items.filter(j=>!!j.archived!==query.archive&&match(j)).length;
    const start=Math.min(query.offset||0,Math.max(0,Math.ceil(records.length/30)-1)*30);
    return '<section class="panel crew-history"><div class="daily-heading"><h3>'+esc(query.archive?'已归档':'我的项目')+
      ' <small>'+records.length+'</small></h3>'+btn('archived',query.archive?'当前项目 '+n:'归档 '+n,'archive','link')+'</div>'+
      '<div class="history-filters"><input type="search" id="project-search" aria-label="查找项目" placeholder="查标题、文件、约定或摘要" maxlength="200" value="'+esc(query.text)+'">'+
      select('stage','按状态筛选',opts)+select('days','按时间筛选',[['0','全部时间'],['1','近 1 天'],['7','近 7 天'],['30','近 30 天']])+
      select('owner','按负责人筛选',[['','全部负责人'],...owners.map(x=>[x,name(x)])])+'</div>'+
      '<div class="search-options"><label><input type="checkbox" id="deep-search"'+(query.deep?' checked':'')+'>也查成果正文和历史回答</label>'+
      '<small role="status">'+esc(searchStatus||'仅在本机查找 · Ctrl + F')+'</small></div>'+
      (records.length?records.slice(start,start+30).map(j=>'<button data-act="team-show" data-value="'+esc(j.id)+'"'+
      (selected===j.id?' aria-current="true"':'')+'><strong>'+esc(j.title)+'</strong>'+badge(j)+'<small>'+(j.archived?'已归档 · ':'')+'第 '+esc(j.editionNo||1)+' 版 · '+esc(j.leader?name(j.leader)+' 负责':'待选负责人')+
        '　'+time(j.updated)+'</small>'+(query.text.trim()?'<small class="search-hit">命中 · '+esc((searchHits.get(j.id)||['标题']).join('、'))+'</small>':'')+'</button>').join(''):'<div class="empty-projects">没有符合条件的项目</div>')+
      privacy.summaryLink()+(records.length>30?'<div class="daily-heading">'+btn('page','上一页','','link',start-30,!start)+
        '<small>'+(1+start/30)+' / '+Math.ceil(records.length/30)+'</small>'+btn('page','下一页','','link',start+30,start+30>=records.length)+'</div>':'')+'</section>';
  }
  function change(el){
    if(ai.change(el))return true;
    if(el.id==='harness-remove'){$('harness-new').disabled=el.checked;showFeeImpact();return true;}
    if(el.id==='fee-remove'){$('fee-new').disabled=el.checked;showFeeImpact();return true;}
    if(el.id==='deep-search'){query.deep=el.checked;query.offset=0;refresh();$('deep-search')?.focus({preventScroll:true});return true;}
    if(el.dataset.filter){
      query[el.dataset.filter]=el.value;query.offset=0;refresh();return true;
    }
    if(el.id==='strict-team'){data.modeManual=true;data.strictTeam=el.checked;return true;}
    if(el.id==='project-limit'){
      data.modeManual=true;data[data.mode==='direct'?'directLimit':'limit']=Number(el.value);
      return true;
    }
    return false;
  }
  function typed(el){
    if(['fee-new','harness-new'].includes(el.id))showFeeImpact();
    if(el.id.startsWith('ai-'))return ai.typed(el);
    if((el.id==='team-brief'||el.id==='team-names')&&data.ignoredFiles?.length){
      const words=carryText($('team-brief')?.value||'');
      const keys=DeliveryIntent.inferred(words,$('team-names')?.value||'',data.items.map(f=>f.name)).map(f=>f.key);
      data.ignoredFiles=data.ignoredFiles.filter(k=>keys.includes(k));
    }
    if(el.id==='team-brief'&&!el.value.trim())delete data.substitutions;
    if(el.id==='team-brief'||el.id==='team-names')return recommend($('team-brief'));
    if(el.id==='edition-note'&&data.edition)data.edition.reason=el.value;
    if(el.id==='project-limit')change(el);
    if(['cut-first','cut-last'].includes(el.id))updateCut();
    if(el.id==='project-search'){
      query.text=el.value;query.offset=0;
      refresh();
    }
  }
  function clear(){approvedPro='';data=fresh();pins=[];preview=selectedFile=null;}
  async function act(key,value){
    if(pending)return;
    if(key==='ai'||key.startsWith('ai-'))return ai.act(key,value);
    const j=pick(),opts=ownerList(),mark=epoch();
    if(key==='carry'||key==='omit'){
      const term=data.edition?.terms?.[Number(value)];
      if(!term||term.revoked)throw Error('该条件不可用，请重新选取上版。');
      if(key==='carry'&&!opts.members.length)throw Error('请先选择接收人。');
      remember();delete data.ignoredFiles;
      term.status=key==='carry'?'use':'skip';
      term.recipients=key==='carry'?stamp(opts):undefined;
      render();return;
    }
    const current=()=>mark===epoch();
    const close=()=>{if(current())$('modal').close();};
    if(privacy.action(key)){
      pending=true;
      try{return await privacy.act(j,key,value);}finally{pending=false;}
    }
    if(key==='rules')return modal('AI 使用限制',TeamGuide.limitations(),button('dismiss','知道了'));
    if(key==='fees'){
      modal('设置项目费用',feesForm(data.feeFen,null,data.harnessFen),button('dismiss','返回')+btn('saveFees','保存上限','check','primary'));
      showFeeImpact();$('fee-new').focus({preventScroll:true});return;
    }
    if(key==='saveFees'){
      const fee=readFee(data.feeFen),harness=readFee(data.harnessFen,'harness');
      remember();data.feeFen=fee;data.harnessFen=harness;close();render();
      toast((fee==null?'项目总额未设上限':'本项目 AI 费用最多 '+amount(fee))+(harness==null?'':'，Harness 最多 '+amount(harness)));return;
    }
    if(['pick','pins','inspect'].includes(key)&&!opts.leader)throw Error('请先选择一位负责人。');
    if(key==='mode'){
      data.modeManual=true;
      if(value==='direct'&&data.assignment)throw Error('请先解除点名分工，再切换到直接做。');
      if(value===data.mode){if($('mode-tip'))$('mode-tip').textContent=hint($('team-brief').value);return;}
      remember();approvedPro='';data.mode=value==='direct'?'direct':'team';render();
      document.querySelector('[data-act="team-day-mode"][aria-pressed="true"]')?.focus({preventScroll:true});return;
    }
    if(key==='page'){query.offset=Math.max(0,Number(value));refresh();return;}
    if(key==='archived'){
      query={archive:!query.archive,stage:'',owner:'',text:query.text,deep:!!query.deep,days:0};refresh();return;
    }
    if(key==='remove'){
      const [old]=data.items.splice(Number(value),1);
      const match=data.edition?.items.find(r=>r.ref===old?.priorRef);
      if(match)match.status='pending';
      list();return;
    }
    if(key==='inspect')return audience(data.items[Number(value)],Number(value));
    if(key==='allRows'){
      $('cut-first').value=1;$('cut-last').value=selectedFile.file.count;updateCut();return;
    }
    if(key==='range')return recut(Number(value),data.items[Number(value)]);
    if(key==='recut'){
      const allow=[...document.querySelectorAll('#modal [data-allow]:checked')].map(el=>el.dataset.allow);
      return recut(preview.index,{...preview.item,allow});
    }
    if(key==='keep'){
      const reply=preview?.item.reply,scope=reply?j:opts;
      if(!scope||preview?.members!==scope.members.join(',')||preview.leader!==scope.leader||preview.reviewer!==scope.reviewer)
        throw Error('参与工具已变化，重新预览后再确认。');
      const allow=[...document.querySelectorAll('#modal [data-allow]:checked')].map(el=>el.dataset.allow);
      const item={...preview.item,allow};
      if(reply){
        if(j.id!==reply.id||j.updated!==reply.updated)throw Error('当前问题已变化，请重新补充。');
        pending=true;remember();
        try{
          await request('replyFile',{id:j.id,updated:reply.updated,question:reply.question,source:{token:item.token,allow}});
          if(!current())return;
          selectedFile=preview=null;close();await sync();
          if(current())toast('已附在这个问题下。点击继续后才会发送。');
        }finally{pending=false;}
        return;
      }
      if(preview.index<0){
        if(data.items.length>=6)throw Error('每个项目最多选择 6 份资料。');
        data.items.push(item);
      }else data.items[preview.index]=item;
      const row=data.edition?.items.find(r=>r.ref===item.priorRef);
      if(row)row.status=item.reusedFrom?'reuse':'replace';
      selectedFile=preview=null;pins=[];close();list();return;
    }
    pending=true;
    try{
      if(['reuse','skip','replace'].includes(key)){
        const row=data.edition?.items[Number(value)];
        if(!row||data.items.some(x=>x.priorRef===row.ref))throw Error('这份资料已处理。');
        if(key==='skip'){row.status='skip';list();return;}
        if(!opts.leader)throw Error('请先选择一位负责人。');
        if(key==='reuse'){
          const item=await request('prior',{id:data.edition.parent,ref:row.ref,hash:row.hash});
          if(current()&&$('chosen-materials'))audience(item);
        }else{
          const file=await request('pickMaterial');
          if(file&&current()&&$('chosen-materials'))offerFile(file,-1,{priorRef:row.ref});
        }
        return;
      }
      if(key==='attach'){
        const q=j?.questions?.find(q=>q.id===value);
        if(!q)throw Error('请重新打开这个问题。');
        const where=q.affected.length?'第 '+q.affected.join('、')+' 项':'负责人';
        remember();
        const file=await request('pickMaterial');
        if(file&&current()&&pick()?.id===j.id)offerFile(file,-1,{reply:{id:j.id,updated:j.updated,question:q.id,required:q.required,where}});
        return;
      }
      if(key==='pick'){
        const f=await request('pickMaterial');
        if(f&&current()&&$('chosen-materials'))offerFile(f);
        return;
      }
      if(key==='switchSheet'){
        const cut=selectedFile;
        if(cut?.file?.book)offerFile(cut.file.book,cut.index,cut.previous,cut.all);
        return;
      }
      if(key==='sheet'){
        const cut=selectedFile;
        if(!cut?.file.sheets||!$('sheet-choice'))return;
        const index=Number($('sheet-choice').value);
        const file=await request('sheet',{handle:cut.file.handle,index});
        if(current()&&selectedFile===cut&&$('sheet-choice')&&$('modal').open&&index===Number($('sheet-choice').value)){
          offerFile({...file,book:cut.file},cut.index,cut.previous,cut.all);
          selectedFile.previous=cut.previous;selectedFile.all=cut.all;
        }
        return;
      }
      if(key==='slice'){
        const cut=selectedFile;
        const part=await request('preview',{handle:cut.file.handle,first:Number($('cut-first').value),last:Number($('cut-last').value),
          columns:[...document.querySelectorAll('#modal [data-column]:checked')].map(e=>Number(e.dataset.column))});
        if(current()&&cut===selectedFile&&$('cut-first')&&$('modal').open)
          audience({...part,file:cut.file,allow:cut.allow,priorRef:cut.priorRef,reply:cut.reply},cut.index);
        return;
      }
      if(key==='pins'){const v=await request('pins');if(current()&&$('chosen-materials'))showPins(v);return;}
      if(key==='usepin'){
        const entry=pins[Number(value)],ref=await request('choosePin',{id:entry.project,pin:entry.id});
        if(current()&&$('modal').open)audience(ref);return;
      }
      if(!j||j.compact)throw Error('请选择项目。');
      const id=j.id;
      if(key==='edit'){
        const res=await request('loadDraft',{id});
        if(!current())return;
        const cfg={...fresh(),modeManual:true,assignment:j.assignment,edition:j.edition?structuredClone(j.edition):undefined,items:res.sources,substitutions:j.substitutions,ignoredFiles:j.ignoredFiles,draftId:id,mode:j.mode,feeFen:j.feeFen??null,harnessFen:j.harnessFen??null,
          tuning:j.tuning||fresh().tuning,strictTeam:j.strictTeam};
        if(cfg.edition&&res.terms?.length)cfg.edition.terms=res.terms;
        for(const r of cfg.edition?.items||[])if(r.status!=='skip'&&!cfg.items.some(f=>f.priorRef===r.ref))r.status='pending';
        cfg[j.mode==='direct'?'directLimit':'limit']=j.limit;
        edit(j,()=>{approvedPro='';data=cfg;});return;
      }
      if(key==='limit'){
        modal('调整项目上限','<label>本项目最多发送的总轮数<input id="limit-new" type="number" min="1" max="120" value="'+esc(j.limit??40)+'"></label>'+
          '<p>已用 '+esc(j.usage?.used??0)+' 轮。工具授权和账号余额不变。</p>'+feesForm(j.feeFen,j.usage?.fees,j.harnessFen,j),
          button('dismiss','返回')+btn('setLimit','保存上限','check','primary',id));showFeeImpact();return;
      }
      if(key==='pin'){
        modal('置顶一条约定','<label>只写以后需要复用的内容<textarea id="pin-text" rows="4" maxlength="1200" placeholder="例如，所有人数表将志愿者和备用份数分行列出。"></textarea></label>'+
          '<p>只保存在本机项目。以后在新需求中点「引用约定」，确认后才会带入。</p>',button('dismiss','取消')+btn('pinNow','确认置顶','pin','primary',id));return;
      }
      if(key==='end'){
        remember();
        const left=j.steps.filter(s=>s.phase!=='verified').map(s=>s.title);
        modal('结束并保留记录','<p>已发出 '+esc(j.usage?.sent||0)+' 轮。已产生的费用不会退回，记录、资料和已保存的文件都会保留。</p>'+
          '<p>尚未完成　'+esc(left.length?left.join('、'):j.contentPassed?'保存成果':j.plan?'整合与交付':'分工与交付')+'</p>'+
          '<p>结束后移出待办，停止排队和提醒。可在「我的项目」中恢复进度，恢复后需自己按继续。</p>',
          button('dismiss','返回')+btn('confirm-end','结束并保留记录','archive','primary',JSON.stringify([id,j.updated])));return;
      }
      if(['unpin','withdraw','cancel'].includes(key)){
        const title=key==='unpin'?'撤回这条约定':key==='withdraw'?'撤回这份资料':j.stage==='draft'?'放弃草稿':'取消排队';
        modal(title,'<p>'+(key==='cancel'?'停止发送。需求与资料仍保留在本机和后续备份，取消后可在项目里点「清除本机副本」。':
          '所有受影响的运行中项目会暂停，后续请求不再附带原文。已发给工具的资料、已有结果和备份仍可能保留。')+'</p>',
          button('dismiss','返回')+btn('confirm-'+key,'确认'+title,'check','primary',JSON.stringify([id,value])));return;
      }
      let op=key,args={id};
      if(key.startsWith('confirm-')){
        const [target,ref]=JSON.parse(value);
        if(target!==id)throw Error('当前项目已变化，请返回重试。');
        op=key.slice(8);if(op==='end')args.updated=ref;else{args.ref=ref;args.pin=ref;}
      }else if(key==='pinNow'){op='pin';args.text=$('pin-text').value;}
      else if(key==='setLimit'){args.limit=Number($('limit-new').value);args.feeFen=readFee(j.feeFen);args.harnessFen=readFee(j.harnessFen,'harness');}
      else if(key==='reopen')args.updated=j.updated;
      else if(key==='archive')args.value=!j.archived;
      else throw Error('请重新选择。');
      if(!key.startsWith('confirm-')&&value!==id)throw Error('项目已切换。');
      await request(op,args);if(!current())return;
      close();
      if(op==='archive')query.archive=args.value;
      if(op==='reopen')query.archive=false;
      if(op==='cancel'&&data.draftId===id){clear();forget(id,true);}
      await sync();
      if(current())toast(({end:'已结束，记录和文件保留',reopen:'已恢复进度，未发送新请求',unpin:'已撤回约定',withdraw:'后续请求不再附带这份资料',cancel:'已取消，未发送。本机记录仍保留',pin:'约定已置顶',setLimit:'已调整项目上限',archive:args.value?'已归档，记录和资料保留，可找回':'已移出归档'})[op]);
    }finally{pending=false;}
  }
  return {carryText,modelBar,modelHistory,reset,clear,act,bar,helpers,hint,advanced,lock:()=>{data.modeManual=true;data.manualTeam=true;},restrict:fen=>{data.feeFen=Math.min(data.feeFen??Infinity,fen);approvedPro='';render();},partial,selectAll:(index,all=true)=>recut(index,data.items[index],all),config,input,history,references,parked,budget,list,change,typed,allocation,
    assign(value){
      data.assignment=value;data.modeManual=true;data.manualTeam=true;approvedPro='';
      if(value)data.mode='team';
    },
    fromTemplate(mode,strict){clear();data.mode=mode;data.modeManual=true;data.strictTeam=!!strict;},
    copy(j){
      clear();data.modeManual=true;
      data.edition={parent:j.id,terms:(j.availableTerms||[]).map(t=>({...t,status:'pending'})),items:(j.sources||[]).filter(f=>!f.revoked).map(({ref,name,kind,hash,range})=>({ref,name,kind,hash,range,status:'pending'}))};
      data.mode=j.mode==='direct'?'direct':'team';data.strictTeam=!!j.strictTeam;data.feeFen=j.feeFen??null;
      data.harnessFen=j.harnessFen??null; // A new copy starts on automatic, with no paid model preselected.
      data[data.mode==='direct'?'directLimit':'limit']=j.limit??limit();
    },
    recommend,draft:()=>data.draftId,state:()=>({data,query}),mode:()=>data.mode,dirty:()=>!!(data.items.length||data.edition||data.draftId||data.modeManual||data.manualTeam||data.strictTeam||data.feeFen!=null||data.harnessFen!=null||data.limit!==40||data.directLimit!==1||ai.custom(data.tuning))};
}
