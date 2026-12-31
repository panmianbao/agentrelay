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
  function limitations(){
    return '<div class="ai-help"><h4>本机检查能确认什么？</h4>'+
      '<p>可以核对清单中的文件和能读出的金额、人数与日期。多人分摊不一、多套报价或行程没写清时，请确认计算口径。检查不会联网查票价、核实营业时间或运行生成的游戏。</p>'+
      '<p>「已保存」说明文件已写入并读回。「清单已核对」只覆盖列出的要求。单独的小项找不到对应金额时会提示待核实。只有占位说明的文件会退回补充，空白模板或预告页请在需求中注明。</p>'+
      '<p>“将核对”列出要交的文件。点「调整交付项」可以改份数，一次合计最多 12 份。文件名已经指定时，请在更多设置中核对。清单识别错了，可以在暂停后选「识别有误 · 本机重检」，直接使用这轮原稿。</p>'+
      '<p>“已完成”列出已保存文件或已通过的分工。“待补交”会点出还差什么。“需你确认”包括外部报价、未能逐项核对的限制和游戏实际玩法。只有标题的文档和缺少操作逻辑的游戏会要求补充。要提纲、模板或静态介绍页请明确说明。</p>'+
      '<p>项目预算会分开看总额、分项和单价。请用“打印费上限 300 元”“每间每晚不超过 250 元”等明确说法，并在表格中写出对应项目、数量、单位和单价。遇到“待核实”，请检查未能匹配的费用。修改 Excel 后，Word 和 PPT 需要另行更新。</p>'+
      '<p>旧项目提示交付不符时，可先点「按原要求本机重检」。重新核对不会增加轮数。直接做的项目通过后会保存，多人协作仍需你确认继续复核。</p>'+
      '<h4>每轮能写多少，由谁决定？</h4>'+
      '<p>AgentRelay 在电脑上看这一步的要求、资料量和修改意见，不再调用一次 AI。负责人负责拆分、验收和整合，也按每一步的难度分配。</p>'+
      '<p>简单整理少用思考，预算核对等复杂工作多留推算空间。长方案会多留正文位置。上限是这一轮最多可用的量，不会要求 AI 用满。</p>'+
      '<h4>怎样设置和复用？</h4>'+
      '<p>点「AI 设置」，先选工具，再选通用或某个工作阶段。每一项先看阶段，再看通用，未指定时自动判断。阶段选「自动」会跳过通用。偏好只调整自动项。</p>'+
      '<p>「配置方案」可命名保存、载入、更新或删除。每个项目保存自己的副本。载入不会添加成员、扩大授权、修改费用上限或发送任务。</p>'+
      '<p>进行中修改默认从下一轮生效。选择停止并重做会中断同时处理的多轮工作，已验收的内容保留。已发出的请求仍可能扣费，没有回执的预留也会保留。</p>'+
      '<h4>各工具能控制什么？</h4>'+
      '<p><b>Harness 原生连接</b>　默认 Flash，手选可用 V4 Pro。自动分配 4,096 到 32,768 个词元，手动最低 512。词元是模型处理文字的单位。可直接回答，或选择轻度、深入、最高思考。思考和答案共用空间，可能还没写完就到上限。</p>'+
      '<p><b>Codex</b>　从账号可用模型中选择，按模型支持的档位设置思考强度，输出长度只作建议。<b>OpenCode</b>　仅列出已核实的免费模型，按插件提供的档位设置思考，输出上限通过插件申请。旧插件需重启 OpenCode 后刷新。</p>'+
      '<p><b>本地模型</b>　向 Ollama 或 LM Studio 传递输出上限，按模型明确支持的档位调整思考，未识别时沿用模型默认值。Ollama 单次最多分配 8,192 个词元。<b>千问办公和聊天接班</b>　由客户端选模型，思考和长度只作建议。</p>'+
      '<h4>项目金额怎么管？</h4>'+
      '<p>新建项目点「AI 费用」设置人民币上限，0 元会拦住付费请求。“AI 最多 3 轮”限制调用次数，和游戏轮次、活动经费分开检查。拆分、返工、续跑和复核都算在同一项目内。暂停后点「调整上限」。</p>'+
      '<p>按 2026-12-28 的高峰价估算，每百万词元 Flash 输入 2 元、输出 8 元，Pro 输入 9 元、输出 27 元，缓存按原价算。发送前先预留，收到用量后按上述单价估算，缺回执时继续占用预留。示例按 4096 字节请求和本机安全余量估算，发出前按完整请求重新核对。两种模型共用项目上限和可选的 Harness 单独上限。</p>'+
      '<p>未限额的 Harness 或千问办公参与时，需要为本项目单独确认可能扣费。也可以先设 0 元或返回修改。设置项目总金额后，千问办公和聊天接班会暂停。Codex 须能确认个人套餐还有余量且无额外积分，OpenCode 仅用免费模型。本地服务应使用本机模型，别转接付费接口。只填 Harness 限额时，其他工具仍按各自授权计费。</p>'+
      '<p>这里只管此项目的自动调用，单独派单、外部聊天、订阅和服务商调价不在内。旧记录中无法核算的轮次会单列。实际扣费以服务商账单为准。</p>'+
      '<p>答复被截断时会停下。可以调大上限、减少思考，或拆成几项后继续。手动上限不会自动增加。</p></div>';
  }
  function reviewLine(options,direct){
    const lead=options.leader,other=options.reviewer;
    if(!lead)return '连接后再选择负责人和复核方式';
    if(direct)return '直接做 · '+name(lead)+' 制作，本机检查文件，不另请 AI 复核';
    if(options.pendingReviewer||!other)return '请在更多设置中确认复核人';
    if(options.members?.length===1)return '同一工具分轮 · '+name(lead)+' 执行并自查，没有第二款工具复核';
    if(other===lead)return '负责人自查 · '+name(lead)+' 整合后另开一轮复核';
    return '另一款工具复核 · '+name(lead)+' 整合，'+name(other)+' 最后复核';
  }
  function reviewed(j){
    if(j.mode==='direct')return '直接做 · 本机检查文件，未另请 AI 复核';
    const actual=j.participation?.find(p=>p.roles?.includes('总验收'))?.driver;
    if(j.contentPassed&&!actual)return '已按原项目记录验收，复核工具未记录';
    if(!actual||!j.contentPassed)return reviewLine(j,false);
    const who=name(actual);
    if(actual!==j.leader)return '另一款工具复核 · '+who+' 完成最终复核';
    return (j.participation?.filter(p=>p.roles?.length).length===1?'同一工具分轮':'负责人自查')+' · '+who+' 整合并复核';
  }
  function billing(id,channels,feeFen,harnessFen){
    if(ProjectCosts.affected({members:[id],feeFen,harnessFen},channels).length)return '当前上限下无法使用';
    if(id==='codex')return '使用 ChatGPT 套餐额度';
    if(id==='opencode')return '仅用免费模型，可能限额';
    if(id==='dsh'&&channels?.dsh?.mode==='native')return '可能扣余额，发出前估算';
    if(id==='qwenwork'||id==='dsh')return channels?.[id]?.mode==='chat'?'需在线会话，可能消耗额度':'需授权，可能消耗额度或余额';
    return '使用所选本机模型服务';
  }
  function expected(options,channels,canStart,direct,feeFen,harnessFen,tuning){
    if(!options.leader)return '<div class="turns-before" id="team-estimate">连接后由你决定何时开始。写需求或存草稿不会发送内容。</div>';
    const has=id=>options?.members?.includes(id);
    const limits=Object.entries(channels||{}).filter(([id,c])=>has(id)&&Number.isInteger(c.remaining));
    const fee=has('dsh')||has('qwenwork');
    const pieces=[];
    if(has('codex'))pieces.push('用 ChatGPT 额度');
    if(has('opencode'))pieces.push('OpenCode 仅用免费模型');
    if(fee)pieces.push('可能消耗额度或余额');
    const stops=ProjectCosts.affected({...options,feeFen,harnessFen},channels);
    if(stops.length)pieces.push('达到当前限制时会暂停 '+stops.join('、'));
    const proStages=ModelScope.proStages({...options,mode:direct?'direct':'team'},tuning);
    if(proStages.length)pieces.push(ModelScope.caption(proStages)+'可能使用 V4 Pro，单价较高');
    if(has('dsh')&&harnessFen!=null)pieces.push('Harness 最多 '+(harnessFen/100).toFixed(2)+' 元');
    if(feeFen!=null)pieces.push('项目 AI 上限 ¥'+(feeFen/100).toFixed(2)+'，与活动经费分开');
    else if(has('qwenwork')||has('dsh')&&channels?.dsh?.mode==='chat')pieces.push('此连接不提供可预估的最高费用');
    if(!pieces.length)pieces.push(options?.members?.length?'使用所选本机模型服务':'选好 AI 后才会发出需求');
    return '<div class="turns-before'+(fee?' bill':'')+'" id="team-estimate">'+
      '<strong class="review-choice">'+esc(reviewLine(options,direct))+'</strong>'+
      (direct?'<div><b>预计 1 轮</b><span>补充或修改可能再用一轮。</span></div>':
      '<div><b>预计 7–13 轮</b><span>按 2–5 项分工估算，返工、补充或分段检查会增加轮数。</span></div>')+
      '<p>'+esc(pieces.join(' · '))+'。'+(has('opencode')?'可能打开桌面版。':'')+
      (canStart&&(has('codex')||has('opencode')||fee)?'资料会发给所选工具。':'')+'</p>'+
      (has('dsh')&&channels?.dsh?.mode==='native'?'<p id="fee-example" hidden></p>':'')+
      (limits.length?'<p>本次授权剩余　'+esc(limits.map(([id,c])=>name(id)+' '+c.remaining+' 轮').join(' · '))+'。不足时先暂停。</p>':'')+'</div>';
  }
  function form(catalog,options,source,busy,expanded,{direct=false,strictTeam=false,feeFen=null,harnessFen=null,tuning}={}){
    const leadHelp='更多设置';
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
      direct?'只发给负责人':one?'同一工具分轮执行和检查':(options.reviewer===lead?'负责人自查':'最后复核 · '+name(options.reviewer||lead));
    const online=picked.some(c=>!c.local);
    const risks=picked.filter(c=>c.lastIssue&&(['quota','free-missing','codex-login'].includes(c.lastIssue)||
      source.channels?.[c.id]?.mode==='native'&&['dsh-quota','dsh-rate'].includes(c.lastIssue)));
    return '<div class="lead-row"><label for="team-leader">谁来负责</label><select id="team-leader" aria-label="谁来负责">'+
      (!lead?'<option value="">请选择负责人</option>':'')+opts+'</select>'+
      '<div class="participants"><b>'+esc(picked.length?(one?'1 款工具':strictTeam?(picked.length===2?'两款都必须参与':picked.length+' 款都必须参与'):'可用 '+picked.length+' 款，按需分工'):'还没有选择 AI')+'</b>'+
      '<small>'+esc(note)+(picked.length>1?' · '+esc(picked.map(c=>c.name).join('、')):'')+'</small></div>'+
      button('team-config',expanded?'收起设置':leadHelp,'users','slim')+'</div>'+
      (missing?'<div class="review-alert" role="alert">'+(missing===lead?'原复核人已改为负责人。请在下方明确选择由它自查或交给另一位复核。':
        esc(name(missing))+' 暂不可复核。请先连接它，或在下方明确改选，不会自动改为负责人自查。')+'</div>':'')+
      (absent.length?'<div class="review-alert" role="alert">'+esc(absent.map(name).join('、'))+' 或原来选择的模型暂不可用。已保留选择，未发出需求。请在设置中重新检测或手动改选。</div>':'')+
      (tooFew?'<div class="review-alert" role="alert">请至少选择两款工具，或取消「需要所选工具都参与」。</div>':'')+
      (risks.length?'<div class="review-alert">'+risks.map(c=>esc(c.name+' · '+c.next)).join('<br>')+'</div>':'')+
      (!ready.length&&lead?'<div class="review-alert">这里会保留需求，连接后由你决定何时开始。</div>':'')+
      '<div id="output-preview" class="output-preview" role="status" hidden></div>'+
      '<div class="crew-actions">'+expected(options,source.channels,!disabled,direct,feeFen,harnessFen,tuning)+
      '<div class="start-choices">'+
      (!ready.length?jump('connect','用我已有的 AI','connect','primary'):
        source.busy?button('team-enqueue','加入排队','clock','primary','',disabled||!!source.problem):
        button('team-start',busy?'请稍候…':direct?'开始直接做':'开始自动分工','play','primary','',disabled||!!source.problem))+
      (!direct&&ready.length&&!source.busy?button('team-plan','先看分工 · 1 轮','branch','slim','',disabled||!!source.problem):'')+
      '</div></div>'+
      (source.busy?'<div class="queue-note">还有项目在处理，排队后将在空闲时自动开始。'+button('team-open','查看进行中的项目','activity','link',source.busy)+'</div>':'')+
      '<div id="team-advanced"'+(expanded?'':' hidden')+'>'+
      '<div class="between"><b>'+(direct?'已选工具':'允许谁参与')+'</b>'+button('team-scan','重新检测','refresh','link','',busy)+'</div>'+
      '<div class="crew-list">'+catalog.filter(c=>!direct||c.id===lead).map(c=>{
        const chosen=member(c.id),first=lead===c.id;
        return '<div class="crew-card'+(chosen?' allowed':'')+(c.ready?'':' off')+'"><label>'+
          '<input type="checkbox" data-team-id="'+esc(c.id)+'"'+(chosen?' checked':'')+(first||!c.ready&&!chosen?' disabled':'')+'>'+
          '<span><strong>'+esc(c.name)+'</strong>'+ (first?pill('负责人','green'):'')+'</span></label>'+roster(c)+
          '<small class="crew-charge">'+esc(billing(c.id,source.channels,feeFen,harnessFen))+'</small>'+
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
      '<small>开始时也会保存</small>')+'</div></div></div>';
  }
  const group=j=>j.stage==='done'?'done':j.attention==='parked'?'parked':j.attention==='answer'?'answer':held(j)?'waiting':'active';
  const caption={active:'进行中',answer:'等我回答',waiting:'需要处理',parked:'暂时搁置',done:'已完成'};
  function progress(projects,tab,badge){
    const drafts=projects.filter(j=>j.stage==='draft'&&!j.archived);
    projects=projects.filter(j=>!j.archived&&!['draft','cancelled','ended'].includes(j.stage));
    const counts={active:0,answer:0,waiting:0,parked:0,done:0};
    const people=new Set();
    let parts=0;
    for(const j of projects){
      counts[group(j)]++;
      parts+=j.steps.length;
      for(const c of drivers(j))people.add(c.driver);
    }
    const current=tab||(['answer','waiting','active','done','parked'].find(k=>counts[k])||'active');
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
          '<span class="project-symbol '+current+'">'+icon(['waiting','answer'].includes(current)?'alert':current==='done'?'done':'activity',21)+'</span>'+
          '<span><b>'+esc(j.title)+'</b><small>'+esc(info)+'</small></span>'+
          '<span class="project-owner">'+badge(j)+'<small>'+esc(name(j.leader))+' · '+(j.mode==='direct'?'直接做':j.steps.length?'分工通过 '+n+'/'+j.steps.length:j.stage==='queued'?'排队中':'准备分工')+'</small></span>'+
          '<span class="project-action">'+action+icon('right',16)+'</span></button>';
      }).join(''):'<div class="project-empty">'+icon('branch',23)+'<span>'+
        (projects.length?'暂无“'+caption[current]+'”的项目。':'写下第一个需求后，进度和最终文件会出现在这里。')+'</span></div>')+'</section>';
  }
  function usage(j,busy,channels){
    const u=j.usage;
    if(!u)return '';
    const low=u.shortages.length>0;
    const needs=low&&held(j)&&!j.contentPassed;
    const note=j.stage==='ended'?'已结束，不再发送':!u.planned?'计划确定后显示每个工具的轮数':u.needed?'还需至少 '+u.needed+' 轮':'无需再调用 AI';
    const needsLink=u.shortages.some(r=>channels?.[r.driver]?.mode==='off');
    const warning=needs?'<div class="allowance-alert"><strong>'+(needsLink?'继续前请先连接需要的工具':'目前的授权不够完成剩下的工作')+'</strong>'+
      u.shortages.map(r=>channels?.[r.driver]?.mode==='off'?'<div>'+esc(name(r.driver))+' 尚未连接，预计至少还需 '+r.needed+' 轮。</div>':
        '<div>'+esc(name(r.driver))+' 至少还需 '+r.needed+' 轮，授权剩 '+r.left+' 轮，差 <b>'+r.short+
        ' 轮</b>。'+(ChannelView.handles(r.driver)?button('channelSetup','调整授权','connect','link',r.driver):'')+'</div>').join('')+
      '<small>'+(needsLink?'连接后再点「继续处理」才会发送任务。这里显示的是授权轮次，不代表账户余额。':'进度已保留。你可以先暂停，授权不会自动增加。')+'</small></div>':'';
    const adjust=u.editable&&j.mode!=='direct'?'<section class="adjust-plan"><b>派发前调整分工</b><p>改派不调用 AI，确认继续后才会发出任务。还需至少 '+u.needed+' 轮，'+(j.feeFen==null?'未设 AI 金额上限':'项目 AI 上限 '+j.feeFen/100+' 元')+'。</p>'+
      ((j.sources||[]).filter(f=>!f.revoked).map(f=>'<p>资料　'+esc(f.name)+' → '+esc(f.allow.map(name).join('、'))+'</p>').join('')||'<p>这次没有附加资料。</p>')+
      j.steps.map((s,i)=>'<label><span>'+(i+1)+' · '+esc(s.title)+'<small>'+esc(s.why||'按计划分工')+'</small></span><select data-owner="'+i+'" aria-label="第 '+(i+1)+' 项交给谁">'+
        j.members.map(id=>'<option value="'+esc(id)+'"'+(s.owner===id?' selected':ChannelView.handles(id)&&!channels?.[id]?.ready?' disabled':'')+'>'+esc(name(id))+'</option>').join('')+
        '</select></label>').join('')+'<div class="buttons">'+
        (u.canCombine?button('team-combine','合并为 2 项','branch','slim',j.id,busy):'')+
        (j.members.length>1?button('team-owners','按所选成员改派','users','slim',j.id,busy):'')+
        (j.adjusted?button('team-restore','恢复原分工','back','link',j.id,busy):'')+'</div></section>':'';
    return warning+'<details class="usage-detail" data-open="usage"'+(needs?' open':'')+'><summary>已发出 '+u.sent+
      ' 轮　·　'+note+'</summary><div class="usage-rows">'+
      u.byDriver.map(c=>'<div><b>'+esc(name(c.driver))+'</b><span>已发 '+c.sent+' 轮</span><span>'+
        (j.stage==='ended'?'已停止':u.planned?'还需 '+c.needed+' 轮':'等待分工')+'</span><span>'+
        (c.left==null?'额度见账号':'授权剩 '+c.left+' 轮')+'</span></div>').join('')+
      '</div><small>已完成 '+u.completed+' 轮，本机拦下 '+u.blocked+' 次'+(u.unknown?'，另有 '+u.unknown+' 次无法确认是否发出':'')+
      '。估算不含后续返工和新增要求。实际费用以平台账单为准。</small></details>'+adjust;
  }
  function people(j){
    const list=drivers(j);
    if(j.stage==='done'&&j.participation?.length){
      const count=j.participation.filter(p=>p.roles.length).length;
      return '<section class="tool-receipt">'+(j.assignment?'<p>计划　'+esc(WorkIntent.caption(j.assignment))+'</p>':'')+'<h3>实际参与 '+count+' 款 · '+(j.mode==='direct'?'直接做，未另请 AI 检查':count===1?'同一工具分轮检查':'总验收由 '+esc(name(j.reviewer))+' 完成')+'</h3>'+
        j.participation.map(p=>{
          const models=list.find(t=>t.driver===p.driver)?.models||[];
          return '<div><b>'+esc(name(p.driver))+'</b><span>'+esc(p.roles.length?p.roles.join('、'):'未参与 · '+p.reason)+
            (models.length?'<small>'+esc(models.join('、'))+'</small>':'')+'</span></div>';
        }).join('')+'<small>按工具统计。'+(count===1?'本次没有第二款工具参与。':'多个工具也可能使用同一模型。')+'</small></section>';
    }
    if(!list.length)return '';
    return '<details class="tool-details" data-open="tools"><summary>实际参与的 '+list.length+' 个工具及分工</summary>'+
      list.map(t=>'<div><strong>'+esc(name(t.driver))+'</strong><span>'+esc(t.roles.map(k=>j.mode==='direct'?'直接做':roles[k]||'工作').join('、'))+'</span>'+
      (t.models.length?'<small>工具报告的模型　'+esc(t.models.join('、'))+'</small>':'')+'</div>').join('')+
      '<small>按工具去重统计。同一个工具可以兼任多个角色，多个工具也可能使用同一模型。</small></details>';
  }
  function handoff(j,check,busy,index){
    const file=j.result.files[index];
    const type=file.split('.').at(-1).toLowerCase();
    const label=({docx:'Word',xlsx:'Excel',pptx:'PPT'})[type];
    if(!label)return button('team-viewFile',file,'files','slim review-file',index);
    const state=check?.files?.find(r=>r.name===file)?.status;
    const warning=state&&state!=='intact';
    const status=({intact:'与原稿一致',missing:'文件缺失',changed:'已改过，请先比较',damaged:'损坏或无法读取',unsafe:'路径待检查'})[state]||'已保存';
    return '<div class="office-handoff'+(warning?' warn':'')+'">'+
      button('team-viewFile',file,'files','slim review-file',index)+
      '<small>'+status+'</small>'+button('team-launchOffice','打开 '+label,'','slim',index,!!warning||busy)+'</div>';
  }
  function pending(j,check,busy){
    const names=j.result.files,files=check?.files||[],notes=j.checks?.notes||[];
    const changed=files.filter(f=>f.status==='changed'),other=files.filter(f=>!['intact','changed'].includes(f.status));
    const subset=(f)=>names.indexOf(f.name);
    const link=(key,text,index)=>button(key,text,'','link',index);
    const unconfirmed=!check?'上次保存后尚未检查修改':('修改 '+changed.length+' 份'+(other.length?' · 缺失或异常 '+other.length+' 份':''));
    const reason=/旅行|旅游|攻略|出游/.test(j.brief)?'出发前核实票价、住宿和开放时间':
      /游戏|贪吃蛇/.test(j.brief)?'程序未运行代码，确认来源后在隔离环境试玩':'对照原始资料确认关键事实';
    const details=changed.map(f=>{
      const b=f.budget;
      const related=b?.documents||[];
      const text=b?.totalLine?[b.totalLine,b.warning,(b.cells?.length?'修改 '+b.cells.slice(0,3).join('、')+'，合计 '+b.totalCell:'')].filter(Boolean).join('　'):
        b?.why||'手改内容未重新验收，请与原稿对照。';
      return '<div class="todo-change">'+link('team-viewChanged','对照 '+f.name,subset(f))+'<span>'+esc(text)+'</span>'+
        (related.length?'<div><small>需同步核对验收原稿　以下是可能相关的位置，其他文件未自动修改。</small><br>'+related.map(d=>{
          const ix=subset(d);if(ix<0)return '';
          const spot=d.lines?.length?' 第 '+d.lines.join('、')+' 行':'';
          const links=d.pages?.length?d.pages.map((page,k)=>link('team-viewSource',(k?'':d.name+' ')+'第 '+page+' 页',ix+':'+page)).join(' '):link('team-viewFile',d.name+spot,ix);
          return links+(d.more?'（仅列部分位置，请检查全文）':'');
        }).join('<br>')+'</div>':'')+'</div>';
    }).join('');
    return '<div class="result-todo'+(other.length||changed.length?' warn':'')+'"><b>已交付 '+names.length+' 份 · '+esc(unconfirmed)+'</b>'+
      '<small>'+esc(reviewed(j))+'</small>'+
      (names.some(n=>/\.xlsx$/i.test(n))&&names.some(n=>/\.(docx|pptx)$/i.test(n))?'<div class="office-sync">改过 Excel 单价或数量后，点下方检查文件改动。'+[...new Set(names.map(n=>/\.docx$/i.test(n)?'Word':/\.pptx$/i.test(n)?'PPT':'').filter(Boolean))].join(' 和 ')+' 需要另行更新。</div>':'')+
      other.map(f=>'<div>'+esc(f.name)+(f.status==='missing'?' 已移动或缺失':' 无法核对')+'　'+link('team-viewFile','查看原稿',subset(f))+'</div>').join('')+
      details+'<div class="todo-next"><span>待确认　'+esc(reason)+'</span>'+
      (notes.length?link('team-risks','另有 '+notes.length+' 条核对提示',j.id):'')+
      button('team-checkFiles',check?'重新检查修改':'检查文件是否改动','shield','link',j.id,busy)+'</div></div>';
  }
  function result(j,check,busy){
    const done=j.stage==='done';
    if(!done&&!j.contentPassed)return '';
    const states={intact:'与验收版一致',missing:'已移动或缺失',damaged:'文件损坏或无法读取，请另存原稿',changed:'内容有变化',unsafe:'路径异常或无法读取'};
    const ok=check?.ok;
    return '<section class="panel team-result"><div class="between"><h2>'+icon(done?'done':'archive',20)+
      (done?' 最终成果':' 内容已通过，文件待保存')+'</h2><div class="buttons">'+
      (done?button('team-copy','复制正文','copy','slim',j.id)+button('team-folder','打开成果文件夹','files','primary slim',j.id):
        button('team-saveAs','选一个位置保存','files','primary',j.id,busy))+'</div></div>'+
      (done?pending(j,check,busy)+'<div class="crew-files">'+
        j.result.files.map((f,i)=>handoff(j,check,busy,i)).join('')+'</div><p class="team-pre">'+esc(j.result.summary)+'</p>':
        '<p>已验收的内容保存在项目里。换一个可写的文件夹即可恢复，无需重新委托 AI。</p>')+
      '<div class="file-location">'+(j.location?'<p><b>'+(done?'保存位置':'上次尝试的位置')+'</b>　'+esc(j.location)+'</p>':'')+
      '<div class="buttons">'+(done?'':button('team-checkFiles','检查文件是否改动','shield','link',j.id,busy))+
      button('team-saveCopy','另存验收原稿','archive','link',j.id,busy)+
      (done?button('team-saveAs','另存到…','files','link',j.id,busy):'')+'</div>'+
      (check?'<div class="checked-files'+(ok?'':' warn')+'" role="status"><b>'+
        (ok?'所有文件都与验收版一致。':'发现文件变化。点文件名可查看验收原稿和本机修改，另存不会覆盖原文件。')+'</b>'+
        (check.at?'<small>上次检查 '+esc(stamp(check.at,'long'))+'</small>':'')+check.files.map(f=>'<p>'+esc(f.name)+'　'+esc(states[f.status]||'请重新核对')+'</p>').join('')+'</div>':
      '<small>点文件名预览或比较。打开办公文件前会核对本机副本，改过的文件可在文件夹里自行打开。另存原稿会保留手改版。</small>')+'</div>'+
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
  return {name,roster,reviewed,reviewLine,billing,form,progress,usage,people,result,answers,limitations};
})();
