'use strict';
// These views are shared by the home page, the project and the connections page.
const TeamGuide=(()=>{
  const names={codex:'Codex',opencode:'OpenCode',ollama:'Ollama',lmstudio:'LM Studio',
    qwenwork:'千问办公',dsh:'DeepSeek Harness'};
  const name=id=>Object.hasOwn(names,id)?names[id]:'未选择';
  const held=j=>['failed','paused','waiting'].includes(j.stage);
  const roles={plan:'拆分需求',worker:'执行',review:'检查分工',merge:'整合',final:'最终复核'};
  const drivers=j=>j.tools||[...new Set((j.recent||[]).map(t=>t.driver))].map(driver=>({driver,roles:[],models:[]}));
  function roster(c,full=false){
    const online=c.connected?'已连接':c.ready&&!c.local?'启动时确认':'未连接';
    const state=c.ready?(c.connected?'可以参与':'可尝试启动'):'暂不可用';
    return '<div class="readiness'+(full?' panel':'')+'">'+
      (full?'<div class="between"><h3>'+esc(c.name)+' · 自动分工</h3>'+button('team-scan','重新检测','refresh','link')+'</div>':'')+
      '<div class="readiness-flags">'+pill(state,c.ready?(c.connected?'green':'blue'):'gray')+
      '<span>'+(c.detected?'已检测到':'未检测到')+'</span><span>'+online+'</span>'+
      (c.registered?'<span>已登记</span>':'')+'</div>'+
      '<p>'+esc(c.next||c.hint)+'</p><small>最近成功　'+(c.lastSuccess?time(c.lastSuccess,'long'):'暂无项目记录')+
      '</small><small class="'+(c.mayCharge?'fee-warning':'')+'">'+esc(c.cost)+'</small></div>';
  }
  function expected(options,channels,canStart,direct){
    const has=id=>options?.members?.includes(id);
    const limits=Object.entries(channels||{}).filter(([id,c])=>has(id)&&Number.isInteger(c.remaining));
    const fee=has('dsh')||has('qwenwork');
    const pieces=[];
    if(has('codex'))pieces.push('用 ChatGPT 额度');
    if(has('opencode'))pieces.push('OpenCode 仅用免费模型');
    if(fee)pieces.push('可能消耗额度或余额');
    if(!pieces.length)pieces.push(options?.members?.length?'使用所选本机模型服务':'选好 AI 后才会发出需求');
    return '<div class="turns-before'+(fee?' bill':'')+'" id="team-estimate">'+
      (direct?'<div><b>预计 1 轮</b><span>本机检查文件，不另请 AI 复核。补充或修改可能再用一轮。</span></div>':
      '<div><b>预计 7–13 轮</b><span>按 2–5 项分工估算，返工、补充或分段检查会增加轮数。</span></div>')+
      '<p>'+esc(pieces.join(' · '))+'。'+(has('opencode')?'可能打开桌面版。':'')+
      (canStart&&(has('codex')||has('opencode')||fee)?'资料会发给所选工具。':'')+'</p>'+
      (limits.length?'<p>本次授权剩余　'+esc(limits.map(([id,c])=>name(id)+' '+c.remaining+' 轮').join(' · '))+'。不足时先暂停。</p>':'')+'</div>';
  }
  function form(catalog,options,source,busy,expanded,{direct=false,strictTeam=false}={}){
    const leadHelp=direct?'工具设置':'调整成员与复核';
    const member=id=>options.members.includes(id),lead=options.leader;
    const ready=catalog.filter(c=>c.ready&&(!c.local||!member(c.id)||c.models.includes(options.models?.[c.id])));
    const available=id=>ready.some(c=>c.id===id);
    const absent=options.members.filter(id=>!available(id));
    const tooFew=!direct&&strictTeam&&options.members.length<2;
    const missing=options.pendingReviewer||options.reviewer&&!member(options.reviewer)&&options.reviewer;
    const disabled=!lead||!!missing||busy||!available(lead)||!!absent.length||tooFew;
    const opts=catalog.map(c=>'<option value="'+esc(c.id)+'"'+(lead===c.id?' selected':'')+
      (c.ready?'':' disabled')+'>'+esc(c.name)+(c.ready?'':' · 未就绪')+'</option>').join('');
    const picked=catalog.filter(c=>member(c.id));
    const one=options.members.length===1;
    const note=absent.length?'等待所选工具恢复':tooFew?'还需选择一款工具':missing?'请重新选择复核方式':!lead?'连接后再选择负责人':
      direct?'只发给这位 AI':one?'同一工具分轮执行和检查':options.reviewer===lead?'负责人再检查一轮':name(options.reviewer)+' 复核';
    const online=picked.some(c=>!c.local);
    const risks=picked.filter(c=>c.lastIssue&&['quota','free-missing','codex-login'].includes(c.lastIssue));
    return '<div class="lead-row"><label for="team-leader">谁来负责</label><select id="team-leader" aria-label="谁来负责">'+
      (!lead?'<option value="">请选择负责人</option>':'')+opts+'</select>'+
      '<div class="participants"><b>'+esc(picked.length?(one?'1 个工具':picked.map(c=>c.name).join('、')):'还没有选择 AI')+'</b>'+
      '<small>'+esc(note)+'</small></div>'+
      button('team-config',expanded?'收起设置':leadHelp,'users','slim')+'</div>'+
      (missing?'<div class="review-alert" role="alert">'+(missing===lead?'原复核人已改为负责人。请在下方明确选择由它自查或交给另一位复核。':
        esc(name(missing))+' 暂不可复核。请先连接它，或在下方明确改选，不会自动改为负责人自查。')+'</div>':'')+
      (absent.length?'<div class="review-alert" role="alert">'+esc(absent.map(name).join('、'))+' 或原来选择的模型暂不可用。已保留选择，未发出需求。请在设置中重新检测或手动改选。</div>':'')+
      (tooFew?'<div class="review-alert" role="alert">请至少选择两款工具，或取消「需要所选工具都参与」。</div>':'')+
      (risks.length?'<div class="review-alert">'+risks.map(c=>esc(c.name+' · '+c.next)).join('<br>')+'</div>':'')+
      (!ready.length?'<div class="review-alert">未检测到能带队的 AI。可以先免费体验自动分工，也可以连接自己的工具。</div>':'')+
      '<div class="crew-actions">'+expected(options,source.channels,!disabled,direct)+
      (!ready.length?jump('connect','去接入 AI','connect','primary'):
        source.busy?button('team-enqueue','加入排队','clock','primary','',disabled||!!source.problem):
        button('team-start',busy?'请稍候…':direct?'开始直接做':'开始自动分工','play','primary','',disabled||!!source.problem))+'</div>'+
      (source.busy?'<div class="queue-note">还有项目在处理，排队后将在空闲时自动开始。'+button('team-open','查看进行中的项目','activity','link',source.busy)+'</div>':'')+
      '<div id="team-advanced"'+(expanded?'':' hidden')+'>'+
      '<div class="between"><b>'+(direct?'已选工具':'允许谁参与')+'</b>'+button('team-scan','重新检测','refresh','link','',busy)+'</div>'+
      '<div class="crew-list">'+catalog.filter(c=>!direct||c.id===lead).map(c=>{
        const chosen=member(c.id),first=lead===c.id;
        return '<div class="crew-card'+(chosen?' allowed':'')+(c.ready?'':' off')+'"><label>'+
          '<input type="checkbox" data-team-id="'+esc(c.id)+'"'+(chosen?' checked':'')+(first||!c.ready&&!chosen?' disabled':'')+'>'+
          '<span><strong>'+esc(c.name)+'</strong>'+ (first?pill('负责人','green'):'')+'</span></label>'+roster(c)+
          (!c.ready&&ChannelView.handles(c.id)?button('channelSetup','去连接 '+c.name,'connect','link',c.id):'')+
          (c.local&&chosen&&c.ready?'<select data-team-model="'+esc(c.id)+'" aria-label="'+esc(c.name)+' 的模型">'+
            (!available(c.id)?'<option value="" disabled selected>原模型不可用，请选择</option>':'')+
            c.models.map(m=>'<option'+(m===options.models[c.id]?' selected':'')+'>'+esc(m)+'</option>').join('')+'</select>':'')+'</div>';
      }).join('')+'</div>'+
      (direct?'':'<label>最后由谁复核<select id="team-reviewer"'+(!lead?' disabled':'')+'>'+
      (missing?'<option value="" disabled selected>请明确选择复核方式</option>':'')+
      ready.filter(c=>member(c.id)).map(c=>'<option value="'+esc(c.id)+'"'+
        (!missing&&options.reviewer===c.id?' selected':'')+'>'+esc(c.name)+(lead===c.id?'（负责人另开一轮检查）':'（指定另一位复核）')+'</option>').join('')+'</select></label>'+
      '<small>'+(one?'想指定另一位复核，请先勾选第二个可用的工具。':'不同工具也可能使用相同模型，角色数不等于模型数。')+'</small>'+
      (!one||strictTeam?'<label class="strict-team"><input type="checkbox" id="strict-team"'+(strictTeam?' checked':'')+'>需要所选工具都参与。成员缺席时暂停，不自动代做。</label>':''))+
      '<div class="crew-policy">'+icon('shield',17)+'<div>'+
      (online?'所选在线服务会收到任务资料，请勿粘贴密码或密钥。':'只选本地模型时，请确认本机模型服务的设置。')+
      (options.members.some(id=>source.channels?.[id]?.mode==='chat')?' 接班时的工作和验收共用这条聊天，请保持聊天运行。':'')+
      ' 每次向工具发出请求算一轮。只生成文字和文件，不会自动执行程序。</div></div>'+
      '<div class="between"><div class="buttons">'+(direct?'':button('team-save','记住这组选择','pin','link','',disabled)+
      '<small>开始时也会保存</small>')+'</div>'+button('team-collapse','收起并返回需求','back','slim')+'</div></div>';
  }
  const group=j=>j.stage==='done'?'done':held(j)?'waiting':'active';
  const caption={active:'进行中',waiting:'等我补充',done:'已完成'};
  function progress(projects,tab,badge){
    const drafts=projects.filter(j=>j.stage==='draft'&&!j.archived);
    projects=projects.filter(j=>!j.archived&&!['draft','cancelled'].includes(j.stage));
    const counts={active:0,waiting:0,done:0};
    const people=new Set();
    let parts=0;
    for(const j of projects){
      counts[group(j)]++;
      parts+=j.steps.length;
      for(const c of drivers(j))people.add(c.driver);
    }
    const current=tab||(['waiting','active','done'].find(k=>counts[k])||'active');
    const rows=projects.filter(j=>group(j)===current).slice(0,8);
    return '<div class="between progress-cap"><div class="buttons"><h2>协作进展</h2>'+(drafts.length?button('team-open',drafts.length+' 份草稿','note','link',drafts[0].id):'')+'</div><small>'+
      projects.length+' 个项目　·　'+people.size+' 个工具　·　'+parts+' 项分工</small></div>'+
      '<section class="panel projects-panel"><div class="project-tabs" role="group" aria-label="按进展查看项目">'+
      Object.entries(caption).map(([k,text])=>'<button type="button" data-act="team-filter" data-value="'+k+
        '" aria-pressed="'+(current===k)+'">'+text+' <b>'+counts[k]+'</b></button>').join('')+'</div>'+
      (rows.length?rows.map(j=>{
        const n=j.steps.filter(s=>s.phase==='verified').length;
        const info=j.stage==='done'?j.result?.summary||j.message:j.message;
        const action=j.stage==='done'?'查看成果':j.questions?.length||j.question?'去补充':held(j)?'查看原因':'看进度';
        return '<button class="team-home project-row" data-act="team-open" data-value="'+esc(j.id)+'">'+
          '<span class="project-symbol '+current+'">'+icon(current==='waiting'?'alert':current==='done'?'done':'activity',21)+'</span>'+
          '<span><b>'+esc(j.title)+'</b><small>'+esc(info)+'</small></span>'+
          '<span class="project-owner">'+badge(j)+'<small>'+esc(name(j.leader))+' · '+(j.mode==='direct'?'直接做':j.steps.length?n+'/'+j.steps.length+' 项通过':j.stage==='queued'?'排队中':'准备分工')+'</small></span>'+
          '<span class="project-action">'+action+icon('right',16)+'</span></button>';
      }).join(''):'<div class="project-empty">'+icon('branch',23)+'<span>'+
        (projects.length?'暂无“'+caption[current]+'”的项目。':'写下第一个需求后，进度和最终文件会出现在这里。')+'</span></div>')+'</section>';
  }
  function usage(j,busy,channels){
    const u=j.usage;
    if(!u)return '';
    const low=u.shortages.length>0;
    const needs=low&&held(j)&&!j.contentPassed;
    const note=!u.planned?'计划确定后显示每个工具的轮数':u.needed?'还需至少 '+u.needed+' 轮':'无需再调用 AI';
    const warning=needs?'<div class="allowance-alert"><strong>目前的授权不够完成剩下的工作</strong>'+
      u.shortages.map(r=>'<div>'+esc(name(r.driver))+' 至少还需 '+r.needed+' 轮，授权剩 '+r.left+' 轮，差 <b>'+r.short+
        ' 轮</b>。'+(ChannelView.handles(r.driver)?button('channelSetup','调整授权','connect','link',r.driver):'')+'</div>').join('')+
      '<small>进度已保留。你可以先暂停，授权不会自动增加。</small></div>':'';
    const adjust=u.editable&&j.mode!=='direct'?'<section class="adjust-plan"><b>派发前调整分工</b><p>只修改这份计划，不会调用 AI。调整后按「继续处理」才会开始。</p>'+
      j.steps.map((s,i)=>'<label><span>'+(i+1)+' · '+esc(s.title)+'</span><select data-owner="'+i+'" aria-label="第 '+(i+1)+' 项交给谁">'+
        j.members.map(id=>'<option value="'+esc(id)+'"'+(s.owner===id?' selected':ChannelView.handles(id)&&!channels?.[id]?.ready?' disabled':'')+'>'+esc(name(id))+'</option>').join('')+
        '</select></label>').join('')+'<div class="buttons">'+
        (u.canCombine?button('team-combine','合并为 2 项','branch','slim',j.id,busy):'')+
        (j.members.length>1?button('team-owners','按所选成员改派','users','slim',j.id,busy):'')+
        (j.adjusted?button('team-restore','恢复原分工','back','link',j.id,busy):'')+'</div></section>':'';
    return warning+'<details class="usage-detail" data-open="usage"'+(needs?' open':'')+'><summary>已发出 '+u.sent+
      ' 轮　·　'+note+'</summary><div class="usage-rows">'+
      u.byDriver.map(c=>'<div><b>'+esc(name(c.driver))+'</b><span>已发 '+c.sent+' 轮</span><span>'+
        (u.planned?'还需 '+c.needed+' 轮':'等待分工')+'</span><span>'+
        (c.left==null?'额度见账号':'授权剩 '+c.left+' 轮')+'</span></div>').join('')+
      '</div><small>已完成 '+u.completed+' 轮，本机拦下 '+u.blocked+' 次'+(u.unknown?'，另有 '+u.unknown+' 次无法确认是否发出':'')+
      '。估算不含后续返工和新增要求。实际费用以平台账单为准。</small></details>'+adjust;
  }
  function people(j){
    const list=drivers(j);
    if(!list.length)return '';
    return '<details class="tool-details" data-open="tools"><summary>实际参与的 '+list.length+' 个工具及分工</summary>'+
      list.map(t=>'<div><strong>'+esc(name(t.driver))+'</strong><span>'+esc(t.roles.map(k=>j.mode==='direct'?'直接做':roles[k]||'工作').join('、'))+'</span>'+
      (t.models.length?'<small>工具报告的模型　'+esc(t.models.join('、'))+'</small>':'')+'</div>').join('')+
      '<small>按工具去重统计。同一个工具可以兼任多个角色，多个工具也可能使用同一模型。</small></details>';
  }
  function result(j,check,busy){
    const done=j.stage==='done';
    if(!done&&!j.contentPassed)return '';
    const states={intact:'与验收版一致',missing:'已移动或缺失',changed:'内容有变化',unsafe:'路径异常或无法读取'};
    const ok=check?.ok;
    return '<section class="panel team-result"><div class="between"><h2>'+icon(done?'done':'archive',20)+
      (done?' 最终成果':' 内容已通过，文件待保存')+'</h2><div class="buttons">'+
      (done?button('team-copy','复制正文','copy','slim',j.id)+button('team-folder','打开成果文件夹','files','primary slim',j.id):
        button('team-saveAs','选一个位置保存','files','primary',j.id,busy))+'</div></div>'+
      (done?'<p class="team-pre">'+esc(j.result.summary)+'</p><div class="crew-files">'+
        j.result.files.map(f=>'<span>'+icon('files',15)+esc(f)+'</span>').join('')+'</div>':
        '<p>已验收的内容保存在项目里。换一个可写的文件夹即可恢复，无需重新委托 AI。</p>')+
      '<div class="file-location">'+(j.location?'<p><b>'+(done?'保存位置':'上次尝试的位置')+'</b>　'+esc(j.location)+'</p>':'')+
      '<div class="buttons">'+button('team-checkFiles','核对文件','shield','link',j.id,busy)+
      button('team-saveCopy','重新保存一份','archive','link',j.id,busy)+
      (done?button('team-saveAs','另存到…','files','link',j.id,busy):'')+'</div>'+
      (check?'<div class="checked-files'+(ok?'':' warn')+'" role="status"><b>'+
        (ok?'所有文件都与验收版一致。':'发现文件变化。请另存一份，你改过的文件会保留。')+'</b>'+
        check.files.map(f=>'<p>'+esc(f.name)+'　'+esc(states[f.status]||'请重新核对')+'</p>').join('')+'</div>':
      '<small>重新保存会从验收记录创建新副本，保留原文件，不调用 AI。</small>')+'</div>'+
      (done?'<details class="crew-extra" data-open="report"><summary>查看正文和最后检查的结果</summary><p class="team-pre">'+esc(j.result.document)+'</p>'+
        '<b>核对依据</b><p>'+esc(j.review?.report||j.result.verification)+'</p></details>':'')+'</section>';
  }
  function answers(j){
    if(!j.supplements?.length)return '';
    return '<details data-open="replies" class="answer-log"><summary>补充过的资料和原提问</summary>'+
      j.supplements.map(r=>{
        const from=r.source;
        return '<article><b>'+(r.slot?'第 '+r.slot+' 项':'整个项目')+' · '+esc(r.question)+'</b>'+
          '<p class="team-pre">'+esc(r.answer)+'</p>'+
          (from?'<small>'+esc(from.by)+'　事件 '+from.event+' 提问 · 事件 '+from.replyEvent+' 补充</small> '+
            button('detail','查看原提问','right','link',from.taskId):'')+'</article>';
      }).join('')+'</details>';
  }
  return {name,roster,form,progress,usage,people,result,answers};
})();
