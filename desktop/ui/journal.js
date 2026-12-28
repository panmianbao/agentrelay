'use strict';

function journalItem(e,who) {
  const p=e.payload;
  const entry=e.type==='memory.added'?p:{
    kind:'status',status:e.type==='task.reassigned'?'reassigned':p.status,author:who(p.by || p.from_agent),
    reason:e.type==='task.reassigned'?p.explanation:['rejected','rework'].includes(p.status)?p.reason:null,
    result:p.status==='delivered'?p.result:null
  };
  const [label,ico,tone]=labelFor(e);
  const status=entry.kind==='status';
  const text=status?entry.reason || entry.result?.summary:entry.text;
  const pct=entry.percent;
  return '<li class="record">'+square(ico,tone,16)+
    '<div class="record-body"><div class="record-head"><b>'+esc(entry.author)+'</b>'+
    (status?'<span>'+esc(TaskStory.line(entry))+'</span>':pill(label,tone))+
    (pct!=null?'<strong>'+esc(pct)+'%</strong>':'')+time(e.ts,'long')+'</div>'+
    (text?'<p class="pretext">'+esc(text)+'</p>':'')+
    (entry.next_step?'<p class="record-next">下一步　'+esc(entry.next_step)+'</p>':'')+
    (entry.result?.verification || list(entry.result?.changed_files).length?
      '<details><summary>查看核对方法和相关文件</summary>'+field('核对方法',entry.result.verification)+
      filesList(entry.result.changed_files)+'</details>':'')+'</div></li>';
}

function journalList(events,who,display) {
  const filtered=events.filter(e=>{
    if (!display.filter) return true;
    if (display.filter==='results') return e.type==='task.delivered' || e.type==='memory.added' && e.payload.kind==='result';
    if (display.filter==='updates') return e.type==='memory.added' && ['progress','blocker'].includes(e.payload.kind);
    return e.type==='memory.added' && ['note','memo','change'].includes(e.payload.kind);
  }).reverse();
  const remaining=filtered.length-display.limit;
  return '<div class="journal-top between"><h3>大家的记录 <small>· 最新在前</small></h3>'+
    '<select id="journal-filter" aria-label="按内容查看">'+[['','全部记录'],['updates','进度和困难'],['notes','补充说明'],['results','所有结果']]
    .map(([value,label])=>'<option value="'+value+'"'+(display.filter===value?' selected':'')+'>'+label+'</option>').join('')+
    '</select></div>'+
    (filtered.length?'<ol class="records">'+filtered.slice(0,display.limit).map(e=>journalItem(e,who)).join('')+'</ol>':
      '<p class="no-records">还没有这类记录。</p>')+
    (remaining>0?button('older','查看更早的 '+Math.min(remaining,10)+' 条','clock','link'):'');
}

function taskSummary(t,who) {
  const s=TaskStory.summary(t,who);
  const latest=s.latest;
  const ask=t.to_agent, give=t.from_agent;
  const result=['verified','delivered'].includes(t.status);
  const progress=s.pct!=null?
    '<div class="reported"><progress aria-label="成员报告的进度" value="'+s.pct+'" max="100"></progress><span>'+
    esc(s.report.author)+' 报告已完成 '+s.pct+'%</span></div>':'';
  const headline=s.blocked?'卡在哪里':result?'交付结果':t.status==='rework'?'修改意见':'最近做了什么';
  return '<section class="task-summary'+(s.blocked || t.status==='rework'?' needs-help':s.stopped?' stopped':'')+'">'+
    '<div class="between"><h3>'+esc(t.title)+'</h3>'+badge(t.status)+'</div>'+
    '<div class="byline">'+esc(who(give))+' 派给 '+esc(who(ask))+' · '+time(s.date,'long')+' 更新</div>'+
    '<ol class="milestones" aria-label="任务阶段">'+s.labels.map((name,i)=>{
      const passed=s.done || i+1<s.stage;
      const current=!s.done && i+1===s.stage;
      return '<li'+(current?' aria-current="step"':'')+' class="'+(passed?'passed':current?'here':'later')+'">'+
        '<i>'+(passed?icon('check',13):i+1)+'</i>'+esc(name)+'</li>';
    }).join('')+'</ol>'+
    '<div class="brief"><strong>'+esc(s.now)+'</strong>'+progress+
    '<div><b>'+headline+'</b><p class="pretext">'+esc(s.what)+'</p></div>'+
    (!s.done?'<div><b>下一步</b><p>'+esc(s.next)+'</p></div>':'')+
    (result && latest && latest.ts>=t.updated_at?'<div><b>后来补充</b><p>'+esc(latest.author)+' · '+esc(latest.text)+'</p></div>':'')+
    '</div></section>';
}

function memoryEditor(t,finished=false) {
  const kinds=Object.entries(TaskStory.kinds).filter(([kind])=>{
    if(kind==='memo')return !!t.team;
    if(kind==='change')return !!t.team&&!finished;
    if(kind==='note'&&t.team)return false;
    if (kind==='progress') return t.status==='in_progress';
    if (kind==='blocker') return ['assigned','accepted','in_progress','rework'].includes(t.status);
    return true;
  });
  return '<input type="hidden" name="id" value="'+esc(t.id)+'">'+
    '<input type="hidden" name="request_id" value="'+crypto.randomUUID()+'">'+
    '<h3>'+esc(t.title)+'</h3><p>以「桌面用户」的名字分享给本工作区所有成员。请勿填写密码或私人对话。</p>'+
    '<div class="pair"><label>想补充什么<select name="kind" id="note-kind">'+kinds.map(([kind,label])=>
      '<option value="'+kind+'">'+label+'</option>').join('')+'</select></label>'+
    '<label id="pct-field" hidden>实际进度（可不填）<input name="percent" type="number" min="0" max="100" step="1" disabled placeholder="0 到 100"></label></div>'+
    longInput('内容','text','例如，表格已核对，发现有两条重复报名。',true,2000,4)+
    longInput('下一步（可不填）','next_step','谁还要做什么？',false,400,2)+
    '<small>'+(t.team?(finished?'项目已完成，备注会保留。想修改成果，请从项目页按原要求新建一版。':
      '「仅作备注」不会触发重做。「变更要求」会在本轮结束后重做'+(t.team.slot?'本项和依赖它的工作':'全部分工')+'，再整合验收。已暂停的项目需要点继续。'):
    t.pickup?.state==='waiting'?'请选择「补充说明」。保存后 AI 会自动读这条说明并继续工作。':
    '只会新增一条记录。确认交付或验收，请使用任务页上的对应按钮。')+'</small>';
}
