'use strict';
// The renderer never receives a local path or an unrestricted file reader.
// A short-lived handle from the system picker identifies a frozen version.
function createDailyBoard({modal,toast,problem,choice,pick,source,show,render,sync,remember,refresh,edit,epoch}){
  const name=TeamGuide.name;
  const request=(op,args)=>window.relay.team(op,args);
  const btn=(key,title,ico='',cl='link',value='',disabled=false)=>button('team-day-'+key,title,ico,cl,value,disabled);
  const fresh=()=>({mode:'team',limit:40,directLimit:1,feeFen:null,harnessFen:null,tuning:{preference:'auto',tools:{}},strictTeam:false,items:[],draftId:''});
  let data=fresh(),selectedFile,preview,pins=[],query={stage:'',days:0,owner:'',archive:false,text:''};
  let pending=false,approvedPro='';
  function reset(saved){
    selectedFile=preview=null;pins=[];pending=false;approvedPro='';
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
  function feesForm(fen,fees,harness){
    return '<div class="fee-form"><label for="fee-new">整个项目的 AI 费用上限（元）</label>'+
      '<input id="fee-new" type="text" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="选填，例如 2.00" value="'+(fen==null?'':esc((fen/100).toFixed(2)))+'">'+
      (fen!=null?'<label class="fee-remove"><input type="checkbox" id="fee-remove">取消金额上限</label>':'')+
      '<p>0 元会拦住付费调用。含返工和续跑，与需求里的活动经费分开。</p>'+
      '<label for="harness-new">其中，Harness 最多使用（元）</label>'+
      '<input id="harness-new" type="text" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="选填，Flash 和 Pro 共用" value="'+(harness==null?'':esc((harness/100).toFixed(2)))+'">'+
      (harness!=null?'<label class="fee-remove"><input type="checkbox" id="harness-remove">取消 Harness 单独上限</label>':'')+
      '<p>两项都填时，以更低的剩余额度为准。两项都留空只限制轮数。</p>'+
      (fees?.count?'<p>已估算 '+cash(fees.spent)+'，预留 '+cash(fees.held)+'。上限需覆盖两项合计。</p>':'')+
      (fees?.missing?'<p class="fee-warning">已有 '+esc(fees.missing)+' 轮无法核算。新上限只覆盖有记录的费用和后续调用。</p>':'')+
      '<p>Flash 和 Pro 先预留再按用量估算。设置项目金额后，只允许原生 Harness、通过套餐检查的 Codex、免费 OpenCode 和本地模型。费用以服务商账单为准。</p>'+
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
    const words=(input||'').trim();
    const simple=words.length<270&&/(翻译|润色|改写|取名|起名|拟个|改成|简写|缩写|校对|简短|压缩|摘要|改个标题|美化)/.test(words)&&
      !/(复核|核算|分工|检查.*[再并]|先.+再|多个|独立|交叉|同时|表格|网页|计算|多人)/.test(words);
    const direct=data.mode==='direct';
    if(simple&&!direct)return '这类短需求可以选「直接做」，少用几轮。';
    if(direct&&/(独立|验收|复核|多人|协作|分工)/.test(words))return '需要另一位检查时，建议选「多人协作」。';
    return direct?'交给一位 AI，直接拿到成品。':'分工处理，检查后再合成一份成果。';
  }
  function bar(brief){
    return '<div class="daily-bar"><div class="mode-pick" role="group" aria-label="选择工作方式">'+buttons('direct')+buttons('team')+'</div>'+
      '<span id="mode-tip" aria-live="polite">'+esc(hint(brief))+'</span>'+
      '<div class="daily-limit"><label for="project-limit">最多</label><input id="project-limit" type="number" aria-label="项目轮数上限" min="1" max="120" value="'+limit()+'"> 轮'+
      btn('fees','AI 费用'+(data.feeFen==null?data.harnessFen==null?'':' · 已限额':' '+amount(data.feeFen)),'settings','link fee-trigger')+'</div></div>';
  }
  function helpers(){
    return '<div class="brief-helper"><div class="buttons">'+button('team-example','填入示例','note','link')+
      btn('pick','选文件','files')+btn('pins','引用约定','pin')+ai.buttonFor(data.tuning)+'</div>'+
      '<small>请勿填写密码或密钥</small>'+button('team-draft',data.draftId?'更新草稿':'存草稿','archive','link')+'</div>';
  }
  const provenance=item=>esc(item.name)+' · '+esc(item.range)+' · '+time(item.updated,'long')+' · 版本 '+esc(item.hash.slice(0,8));
  const eligible=(item,opts)=>opts.members.length&&item.allow.includes(opts.leader)&&item.allow.includes(opts.reviewer||opts.leader)&&
    item.allow.every(v=>opts.members.includes(v));
  function list(){
    const box=$('chosen-materials');
    if(!box)return;
    const opts=ownerList();
    const editModel=document.querySelector('.tune-new');
    if(editModel){
      const text='AI 设置 · '+ai.label(data.tuning);
      if(editModel.textContent!==text)editModel.outerHTML=ai.buttonFor(data.tuning);
    }
    if(approvedPro!==ModelScope.key({...opts,mode:data.mode},data.tuning))approvedPro='';
    box.innerHTML=data.items.map((item,i)=>'<div class="material-item'+(eligible(item,opts)?'':' invalid')+'"><div><b>'+esc(item.name)+
      '</b><small>'+esc(item.range)+' · '+esc(item.hash.slice(0,8))+'</small>'+(item.selection?'<p class="cut-state'+(item.selection.last-item.selection.first+1<item.selection.total?' incomplete':'')+'">'+esc(coverage(item))+'</p>':'')+'<p>'+esc(eligible(item,opts)?'只发给 '+item.allow.map(name).join('、'):'成员已变化，请重新确认接收人')+'</p></div>'+
      (item.kind!=='pin'?btn('range','修改范围','','slim',i):'')+btn('inspect','预览与权限','shield','slim',i)+btn('remove','移除','close','link',i)+'</div>').join('');
    box.hidden=!data.items.length;
  }
  function config(opts){
    const direct=data.mode==='direct';
    return {direct,strictTeam:data.strictTeam,feeFen:data.feeFen,harnessFen:data.harnessFen,tuning:data.tuning,limit:limit(),settings:effective(opts)};
  }
  function input(options,draft=false){
    const opts=effective(options||{members:[]});
    if(data.mode==='team'&&data.strictTeam&&(!opts?.leader||opts.members.length<2))
      throw Error('请先选择至少两款工具，或取消「需要所选工具都参与」。');
    const config={mode:data.mode,limit:limit(),feeFen:data.feeFen,harnessFen:data.harnessFen,tuning:data.tuning,draftId:data.draftId};
    if(!opts?.leader&&draft&&!data.items.length)return {...config,unassigned:true};
    if(!opts?.leader)throw Error('请先选一位可用的 AI。');
    if(!Number.isInteger(limit())||limit()<1||limit()>120)throw Error('请把项目轮数上限设为 1 至 120。');
    if(data.items.some(it=>!eligible(it,opts)))throw Error('请点资料旁的「预览与权限」，重新确认接收人。');
    return {...opts,...config,strictTeam:data.strictTeam,
      confirmPro:!draft&&approvedPro===ModelScope.key({...opts,mode:data.mode},data.tuning),
      sources:data.items.map(({token,allow})=>({token,allow}))};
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
    const csv=!!file.columns,count=file.count;
    const prior=previous?.hash===file.hash?selectedRange(previous):null;
    selectedFile={file,index,allow:previous?.allow};
    const first=all?1:prior?.first||1,last=all?count:prior?.last||Math.min(30,count);
    modal('选择要分享的内容','<div class="source-info"><b>'+esc(file.name)+'</b><p>'+time(file.updated,'long')+' · 版本 '+esc(file.hash.slice(0,8))+
      ' · 共 '+count+' 行</p></div><div class="file-cut"><p>'+esc(csv?'先勾选列，表头会保留。行号从第一条数据算起。':'选择要分享的文字行。')+'</p>'+
      (csv?'<div class="select-fields">'+file.columns.map((h,i)=>'<label><input type="checkbox" data-column="'+i+'"'+(prior?.columns?.includes(i)?' checked':'')+'>'+esc(h)+'</label>').join('')+'</div>':'')+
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
    if(mark===epoch()&&file&&$('chosen-materials'))offerFile(file,index,previous,all);
  }
  function partial(){
    return data.items.flatMap((item,index)=>{
      const r=selectedRange(item);
      if(!r||r.first===1&&r.last===r.total)return [];
      // Multiple approved pieces can cover one table. Combine ranges only
      // for identical columns, recipients and the same version of the file.
      const signature=x=>JSON.stringify([x.hash,x.name,x.selection?.columns,[...x.allow].sort()]);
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
    const {leader,members,reviewer}=ownerList();
    const required=[leader,reviewer];
    preview={item,index,leader,reviewer,members:members.join(',')};
    const labels=members.map(m=>'<label><input type="checkbox" data-allow="'+esc(m)+'"'+
      (required.includes(m)?' checked disabled':item.allow?.includes(m)?' checked':'')+'>'+esc(name(m))+
      (m===leader?'（负责人）':m===reviewer?'（复核人）':'')+'</label>').join('');
    modal('确认资料和接收人','<div class="source-info"><b>'+provenance(item)+'</b><p class="cut-state">'+esc(coverage(item))+'</p></div>'+
      '<pre class="material-text" tabindex="0">'+esc(item.text)+'</pre>'+
      '<div class="file-cut"><h3>谁能收到这段原文</h3><div class="select-fields">'+labels+'</div>'+
      '<small>负责人和指定复核人需要核对原文。其他成员由你勾选。已选片段会随项目和备份保留。成员写入共享记录或成果的内容，工作区内其他工具也可能看到。请先去掉敏感信息。</small></div>',
      (item.kind!=='pin'?btn('recut','重选范围','back','link'):button('dismiss','取消'))+
      btn('keep',index<0?'加入本次需求':'确认本次选择','check','primary','',!leader));
  }
  function showPins(list){
    pins=list;
    modal('引用以前确认过的约定','<p>只带入你选中的那一条。原项目或约定后续撤回时会停止引用。</p>'+
      (list.length?'<div class="daily-pins">'+list.map((p,i)=>'<article><small>'+esc(p.title)+' · '+time(p.updated,'long')+
       '</small><p>'+esc(p.text)+'</p>'+btn('usepin','预览与权限','right','slim',i)+'</article>').join('')+'</div>':
       '<p class="blank-pins">还没有置顶约定。打开已有项目，在「资料与约定」中确认一条需要复用的约定即可。</p>'),button('dismiss','关闭'));
  }
  function references(j){
    const refs=j.sources||[],pins=j.pins||[];
    if(!j.root&&!refs.length)return '';
    return '<section class="panel sources-panel"><details data-open="materials"'+(refs.length||pins.length?' open':'')+'><summary>资料与约定'+
      (refs.length?' · '+refs.length+' 份资料':'')+(pins.length?' · '+pins.length+' 条置顶':'')+'</summary>'+
      refs.map(it=>'<div class="ref-line"><div><b>'+provenance(it)+'</b><p>'+esc(it.revoked?'已撤回，不再附带原文':'原文接收人　'+it.allow.map(name).join('、'))+
        '</p></div>'+(it.revoked?'':btn('withdraw','撤回引用','','link',it.ref))+'</div>').join('')+
      pins.map(p=>'<div class="ref-line"><div><b>'+icon('pin',14)+' '+esc(p.text)+'</b><p>由你确认 · '+time(p.updated,'long')+'</p></div>'+
        btn('unpin','撤回约定','','link',p.id)+'</div>').join('')+
      (j.root?'<div class="between"><small>固定你确认过的约定。新项目需要手动引用。</small>'+btn('pin','置顶约定','pin','slim',j.id)+'</div>':'')+
      '</details></section>';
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
    const money=f&&(f.limit!=null||f.harness!=null||f.count||f.missing)?'<div class="fee-summary"><span>AI 费用 · '+amount(j.feeFen)+'</span>'+
      (f.harness!=null?'<span>Harness 上限 '+amount(j.harnessFen)+' · 还剩 '+cash(f.harnessLeft)+'</span>':'')+
      (f.count?'<span>已估算 '+cash(f.spent)+'</span>':'')+(f.held?'<span>预留 '+cash(f.held)+'</span>':'')+
      (f.left!=null?'<b>可用 '+cash(f.left)+'</b>':'')+(f.missing?'<span>另有 '+esc(f.missing)+' 轮无法核算</span>':'')+
      btn('rules','AI 使用限制')+'</div>':'';
    return '<div class="day-budget"><span>项目用量　<b>'+esc(u.used??u.sent)+'</b> / '+esc(j.limit??'未设置')+' 轮'+
      (u.short&&enabled?' · 至少还差 '+esc(u.short)+' 轮':'')+'</span>'+
      (j.contentPassed||['done','exporting'].includes(j.stage)?'':ai.buttonFor(j.tuning,j.id))+
      (enabled?btn('limit','调整上限','','link',j.id):'')+
      (edited?'<small class="active-rule">已启动的轮次沿用原设置。'+
        (u.needed===0?'本轮仍用 '+esc(activeModel)+'。这是计划中的最后一轮，只有返工或继续时才会用'+(proNext?' Pro':'新设置')+'。':'下一轮才会使用新设置。')+'</small>':'')+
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
  function history(items,selected,badge){
    if(!items.length)return '';
    const owners=[...new Set(items.map(j=>j.leader).filter(Boolean))];
    const opts=[['','全部状态'],['active','进行中'],['held','待处理'],['done','已完成'],['draft','草稿'],['queued','排队中'],['cancelled','已取消']];
    const records=items.filter(j=>!!j.archived===query.archive&&(!query.owner||query.owner===j.leader)&&
      (!query.days||Date.now()-Date.parse(j.updated)<=Number(query.days)*86400000)&&(!query.stage||
        (query.stage==='active'?['planning','working','merging','reviewing','final','exporting'].includes(j.stage):
        query.stage==='held'?['paused','waiting','failed'].includes(j.stage):query.stage===j.stage))&&
      (!query.text||j.title.toLocaleLowerCase().includes(query.text.toLocaleLowerCase())));
    const n=items.filter(j=>j.archived).length;
    const start=Math.min(query.offset||0,Math.max(0,Math.ceil(records.length/30)-1)*30);
    return '<section class="panel crew-history"><div class="daily-heading"><h3>'+esc(query.archive?'已归档':'我的项目')+
      ' <small>'+records.length+'</small></h3>'+btn('archived',query.archive?'返回项目':'归档 '+n,'archive','link')+'</div>'+
      '<div class="history-filters"><input type="search" id="project-search" aria-label="查找项目" placeholder="查找项目" maxlength="80" value="'+esc(query.text)+'">'+
      select('stage','按状态筛选',opts)+select('days','按时间筛选',[['0','全部时间'],['1','近 1 天'],['7','近 7 天'],['30','近 30 天']])+
      select('owner','按负责人筛选',[['','全部负责人'],...owners.map(x=>[x,name(x)])])+'</div>'+
      (records.length?records.slice(start,start+30).map(j=>'<button data-act="team-show" data-value="'+esc(j.id)+'"'+
      (selected===j.id?' aria-current="true"':'')+'><strong>'+esc(j.title)+'</strong>'+badge(j)+'<small>'+esc(j.leader?name(j.leader)+' 负责':'待选负责人')+
        '　'+time(j.updated)+'</small></button>').join(''):'<div class="empty-projects">没有符合条件的项目</div>')+
      (records.length>30?'<div class="daily-heading">'+btn('page','上一页','','link',start-30,!start)+
        '<small>'+(1+start/30)+' / '+Math.ceil(records.length/30)+'</small>'+btn('page','下一页','','link',start+30,start+30>=records.length)+'</div>':'')+'</section>';
  }
  function change(el){
    if(ai.change(el))return true;
    if(el.id==='harness-remove'){$('harness-new').disabled=el.checked;return true;}
    if(el.id==='fee-remove'){$('fee-new').disabled=el.checked;return true;}
    if(el.dataset.filter){
      query[el.dataset.filter]=el.value;query.offset=0;refresh();return true;
    }
    if(el.id==='strict-team'){data.strictTeam=el.checked;return true;}
    if(el.id==='project-limit'){
      data[data.mode==='direct'?'directLimit':'limit']=Number(el.value);
      return true;
    }
    return false;
  }
  function typed(el){
    if(el.id.startsWith('ai-'))return ai.typed(el);
    if(el.id==='team-brief'&&$('mode-tip'))$('mode-tip').textContent=hint(el.value);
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
    const current=()=>mark===epoch();
    const close=()=>{if(current())$('modal').close();};
    if(key==='rules')return modal('AI 使用限制',TeamGuide.limitations(),button('dismiss','知道了'));
    if(key==='fees'){
      modal('设置项目费用',feesForm(data.feeFen,null,data.harnessFen),button('dismiss','返回')+btn('saveFees','保存上限','check','primary'));
      $('fee-new').focus({preventScroll:true});return;
    }
    if(key==='saveFees'){
      const fee=readFee(data.feeFen),harness=readFee(data.harnessFen,'harness');
      remember();data.feeFen=fee;data.harnessFen=harness;close();render();
      toast((fee==null?'项目总额未设上限':'本项目 AI 费用最多 '+amount(fee))+(harness==null?'':'，Harness 最多 '+amount(harness)));return;
    }
    if(['pick','pins','inspect'].includes(key)&&!opts.leader)throw Error('请先选择一位负责人。');
    if(key==='mode'){
      if(value===data.mode)return;
      remember();approvedPro='';data.mode=value==='direct'?'direct':'team';render();
      document.querySelector('[data-act="team-day-mode"][aria-pressed="true"]')?.focus({preventScroll:true});return;
    }
    if(key==='page'){query.offset=Math.max(0,Number(value));refresh();return;}
    if(key==='archived'){
      query={archive:!query.archive,stage:'',owner:'',text:'',days:0};refresh();return;
    }
    if(key==='remove'){data.items.splice(Number(value),1);list();return;}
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
      if(preview?.members!==opts.members.join(',')||preview.leader!==opts.leader||preview.reviewer!==opts.reviewer)
        throw Error('参与工具已变化，重新预览后再确认。');
      const allow=[...document.querySelectorAll('#modal [data-allow]:checked')].map(el=>el.dataset.allow);
      const item={...preview.item,allow};
      if(preview.index<0){
        if(data.items.length>=6)throw Error('每个项目最多选择 6 份资料。');
        data.items.push(item);
      }else data.items[preview.index]=item;
      selectedFile=preview=null;pins=[];close();list();return;
    }
    pending=true;
    try{
      if(key==='pick'){
        const f=await request('pickMaterial');
        if(f&&current()&&$('chosen-materials'))offerFile(f);
        return;
      }
      if(key==='slice'){
        const cut=selectedFile;
        const part=await request('preview',{handle:cut.file.handle,first:Number($('cut-first').value),last:Number($('cut-last').value),
          columns:[...document.querySelectorAll('#modal [data-column]:checked')].map(e=>Number(e.dataset.column))});
        if(current()&&cut===selectedFile&&$('cut-first')&&$('modal').open)
          audience({...part,file:cut.file,allow:cut.allow},cut.index);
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
        const cfg={...fresh(),items:res.sources,draftId:id,mode:j.mode,feeFen:j.feeFen??null,harnessFen:j.harnessFen??null,
          tuning:j.tuning||fresh().tuning,strictTeam:j.strictTeam};
        cfg[j.mode==='direct'?'directLimit':'limit']=j.limit;
        edit(j,()=>{approvedPro='';data=cfg;});return;
      }
      if(key==='limit'){
        modal('调整项目上限','<label>本项目最多发送的总轮数<input id="limit-new" type="number" min="1" max="120" value="'+esc(j.limit??40)+'"></label>'+
          '<p>已用 '+esc(j.usage?.used??0)+' 轮。工具授权和账号余额不变。</p>'+feesForm(j.feeFen,j.usage?.fees,j.harnessFen),
          button('dismiss','返回')+btn('setLimit','保存上限','check','primary',id));return;
      }
      if(key==='pin'){
        modal('置顶一条约定','<label>只写以后需要复用的内容<textarea id="pin-text" rows="4" maxlength="1200" placeholder="例如，所有人数表将志愿者和备用份数分行列出。"></textarea></label>'+
          '<p>只保存在本机项目。以后在新需求中点「引用约定」，确认后才会带入。</p>',button('dismiss','取消')+btn('pinNow','确认置顶','pin','primary',id));return;
      }
      if(['unpin','withdraw','cancel'].includes(key)){
        const title=key==='unpin'?'撤回这条约定':key==='withdraw'?'撤回这份资料':j.stage==='draft'?'放弃草稿':'取消排队';
        modal(title,'<p>'+(key==='cancel'?'取消后不会发送，还能在项目历史里找到已取消记录。':
          '所有受影响的运行中项目会暂停，后续请求不再附带原文。已发给工具的资料、已有结果和备份仍可能保留。')+'</p>',
          button('dismiss','返回')+btn('confirm-'+key,'确认'+title,'check','primary',JSON.stringify([id,value])));return;
      }
      let op=key,args={id};
      if(key.startsWith('confirm-')){
        const [target,ref]=JSON.parse(value);
        if(target!==id)throw Error('当前项目已变化，请返回重试。');
        op=key.slice(8);args.ref=ref;args.pin=ref;
      }else if(key==='pinNow'){op='pin';args.text=$('pin-text').value;}
      else if(key==='setLimit'){args.limit=Number($('limit-new').value);args.feeFen=readFee(j.feeFen);args.harnessFen=readFee(j.harnessFen,'harness');}
      else if(key==='archive')args.value=!j.archived;
      else throw Error('请重新选择。');
      if(!key.startsWith('confirm-')&&value!==id)throw Error('项目已切换。');
      await request(op,args);if(!current())return;
      close();
      if(op==='archive')query.archive=args.value;
      if(op==='cancel'&&data.draftId===id)clear();
      await sync();
      if(current())toast(({unpin:'已撤回约定',withdraw:'后续请求不再附带这份资料',cancel:'已取消，未发送',pin:'约定已置顶',setLimit:'已调整项目上限',archive:args.value?'已归档，可在归档中找回':'已移出归档'})[op]);
    }finally{pending=false;}
  }
  return {reset,clear,act,bar,helpers,partial,selectAll:index=>recut(index,data.items[index],true),config,input,history,references,parked,budget,list,change,typed,allocation,
    copy(j){
      clear();data.mode=j.mode==='direct'?'direct':'team';data.strictTeam=!!j.strictTeam;data.feeFen=j.feeFen??null;
      data.harnessFen=j.harnessFen??null; // A new copy starts on automatic, with no paid model preselected.
      data[data.mode==='direct'?'directLimit':'limit']=j.limit??limit();
    },
    draft:()=>data.draftId,state:()=>({data,query}),mode:()=>data.mode,dirty:()=>data.items.length>0||ai.custom(data.tuning)};
}
