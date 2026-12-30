'use strict';
const PickupView=(()=>{
  const driver=a=>a?.harness?.toLowerCase();
  const supports=(a,auto)=>['opencode','codex'].includes(driver(a))||
    (!!auto?.channels?.[driver(a)]?.ready&&auto.channels[driver(a)].using!=='project');
  const isOC=a=>a.harness.toLowerCase()==='opencode';
  const explain=(a,auto)=>auto?.channels?.[driver(a)]?.mode==='chat'?'会在接班的聊天中处理，可能消耗当前客户端额度或余额。':
    driver(a)==='qwenwork'?'千问办公会在云端处理，可能消耗账号额度。':
    driver(a)==='dsh'?'DeepSeek Harness 默认使用 Flash，手选可用 V4 Pro，可能消耗账户余额。':isOC(a)
    ?'用 OpenCode 桌面版的免费模型。额度用完就暂停，不转付费。'
    :'用本机已登录的 Codex，会消耗 ChatGPT 账号额度。';
  function mode(a,auto,prefer='auto'){
    const usable=auto?.available&&supports(a,auto);
    const manual='<input type="hidden" name="mode" value="inbox">';
    const note='只放收件箱，需要对方主动查收。默认 10 分钟无人接手会超时。';
    if(!usable)return manual+'<small>'+esc(auto?.problem||note)+'</small>';
    const card=(value,heading,sub)=>'<label class="mode-card"><input type="radio" name="mode" value="'+value+'"'+
      (prefer===value?' checked':'')+'><span><b>'+heading+'</b><small>'+sub+'</small></span></label>';
    return '<fieldset class="pickup-mode"><legend>怎么开始？</legend><div class="mode-options">'+
      card('auto','自动接单','自动开始，做完交回这里')+card('inbox','只放收件箱','留给已有聊天手动查收')+
      '</div><div class="pickup-hint" aria-live="polite" id="assignment-tip"></div></fieldset>';
  }
  function update(form,a,auto){
    const active=form.elements.mode.value==='auto';
    const submit=form.querySelector('[type="submit"]');
    const upload=form.elements.files;
    if(upload){
      upload.disabled=active;
      upload.closest('label').hidden=active;
    }
    submit.textContent=active?'派发并自动开始':'放入收件箱';
    if(!$('assignment-tip'))return;
    $('assignment-tip').textContent=active?
      explain(a,auto)+(isOC(a)&&!auto.opencode?' 首次会启动 OpenCode。':'')+
      ' 单独派发不受项目费用上限保护。任务和共享记录会发给对应模型，连续最多 5 轮。':
      '不会自动启动 AI。请让对方在自己的聊天里查收，默认 10 分钟未接手会超时。单独派发不计入项目费用上限。';
  }
  function session(t,a,auto){
    if(!a||(!supports(a,auto)&&!t.pickup)||t.team)return '';
    const p=t.pickup,id=t.id;
    const canStart=!p&&t.status==='assigned'&&!t.files?.length;
    if(!p&&!canStart)return '';
    const status=p?.state||'inbox';
    const lines={
      inbox:['只放在收件箱','还未自动开始。单独派发不受项目费用上限保护。'+explain(a,auto)],
      queued:['已排队','轮到这项任务时会自己开始，保持 AgentRelay 运行即可。'],
      running:[p?.session?(p.model?.includes('聊天接班')?'接班聊天正在处理':'专用会话已启动'):'正在连接 '+a.name,'结果会自动回到这里。收至托盘也能继续。'],
      waiting:['等补充资料','点「补充记录」写一条说明并保存。收到派单人或桌面用户的补充说明后，AI 会自动继续。'],
      failed:['自动处理已暂停',p?.problem],
      stopped:['自动处理已停止','记录会保留。你可以重新启动，或在自己的聊天中接手。'],
      delivered:['AI 已交付',p?.resume?'请检查上面的结果。退回修改后，AI 会自动继续。':'请检查上面的结果。'],
      closed:['本次自动处理已结束','处理过程保存在下方的共享记录里。']
    };
    const [title,text]=lines[status]||lines.stopped;
    const tag=p?.session?'<details><summary>哪条会话在处理？</summary><div>'+
      esc(p.model?.includes('聊天接班')?'在收到邀请的那条聊天里处理。':
        driver(a)==='qwenwork'?'千问办公云端应用 · 本轮独立会话。':
        driver(a)==='dsh'?'DeepSeek Harness 临时会话 · 从共享记录继续。':
        isOC(a)?'OpenCode 专用会话 · AgentRelay · '+t.id+' · 第 '+p.round+' 轮':
        'Codex 临时会话 · 不会写进你已有的聊天。每轮从共享记录接着做。')+'</div>'+
      '<code>'+esc(p.model)+' · '+esc(p.session)+'</code></details>':'';
    let action='';
    if(['running','queued','waiting'].includes(status))action=button('stopPickup','停止自动处理','','slim',id);
    if(['failed','stopped','inbox'].includes(status))action=supports(a,auto)?
      button('retryPickup',status==='failed'?'重试自动接单':'启动自动接单','play','slim',id):
      button('channelSetup','重新连接','connect','slim',driver(a));
    return '<section class="pickup-status '+status+'" aria-live="polite">'+
      '<div class="between"><strong>'+esc(title)+(p?.round?' · 第 '+p.round+' 轮':'')+'</strong>'+action+'</div>'+
      '<p>'+esc(text)+'</p>'+tag+
      (p&&['running','queued','waiting','failed','stopped'].includes(status)?
        button('pickup-ai','AI 设置','settings','link tune-link',id)+
        (status==='running'&&(p.tuningRevision||0)>(p.allocation?.revision||0)?'<small>下一轮使用新设置</small>':''):'')+'</section>';
  }
  function settings(a,auto){
    if(!supports(a,auto)||!auto?.available)return '';
    const arm=auto.armed?.find(b=>b.id===a.id);
    const desc=arm?(arm.remaining===null?'本次连接期间持续接单，退出或断开后停止。':
      arm.remaining?'本次还可自动接 '+arm.remaining+' 项。':'本次名额已用完，已接的任务可继续。'):
      '开启后，其他 AI 新派给 '+a.name+' 的文字任务也会自动开始。已有任务不变。';
    const action=arm?button('disarm','停止接单','','slim',a.id):button('arm','开启自动接单','play','slim',a.id);
    return '<div class="pickup-settings"><h3>其他 AI 派来的任务</h3><p>'+esc(desc)+'</p>'+
      '<div class="buttons">'+
      (isOC(a)&&!auto.opencode?button('connectPickup','启动并连接 OpenCode','connect','slim'):'')+
      (arm||!isOC(a)||auto.opencode?action:'')+'</div></div>';
  }
  return {supports,mode,update,session,settings,explain};
})();
