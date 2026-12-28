'use strict';
// All text from the Hub and local preferences passes through escapeHTML.
// Labels and CSS classes are looked up locally, never loaded from the Hub.
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c]);
const statusLabels = {
  assigned:['待认领','violet'], accepted:['已认领','blue'], in_progress:['进行中','blue'],
  delivered:['待验收','gold'], verified:['已验收','green'], rework:['待返工','red'],
  rejected:['已拒绝','gray'], expired:['已超时','gray'],superseded:['旧版本','gray'],
  idle:['无新待办','gray'], busy:['有未交付任务','blue'], pending:['有待办','gold']
};
const actions = {
  reject:'拒绝任务', accept:'认领任务', start:'开始处理', deliver:'提交交付',
  rework:'退回返工', verify:'验收通过', assign:'派发任务', decide:'记录决策',
  claim:'声明占用', release:'释放文件', memory:'补充记录'
};
const eventLabels = {
  'agent.registered':['成员接入','users','violet'],
  'memory.added':['补充记录','note','violet'],
  'task.assigned':['派发任务','arrow','violet'], 'task.accepted':['认领任务','check','blue'],
  'task.reassigned':['改派任务','arrow','gold'],
  'task.in_progress':['开始处理','activity','blue'], 'task.delivered':['交付结果','archive','gold'],
  'task.verified':['验收通过','done','green'], 'task.rework':['退回返工','back','red'],
  'task.rejected':['拒绝任务','close','gray'], 'task.expired':['任务超时','clock','gray'],
  'task.superseded':['换用新版本','note','gray'],
  'claim.acquired':['占用文件','pin','blue'], 'claim.released':['释放文件','files','green'],
  'claim.conflict':['文件冲突','alert','red'], 'decision.logged':['记录决策','note','violet']
};
const fmtDate = new Intl.DateTimeFormat('zh-CN',{
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false
});
function stamp(date,mode='short') {
  const parsed = new Date(date);
  if (!date || Number.isNaN(+parsed)) return '—';
  const formatted = fmtDate.format(parsed);
  return mode==='long' ? formatted : mode==='time' ? formatted.slice(-8) : formatted.slice(5,-3);
}
function time(date,mode) {
  return '<time title="'+stamp(date,'long')+'">'+stamp(date,mode)+'</time>';
}
function pill(label,tone='gray') {
  return '<span class="pill '+tone+'">'+esc(label)+'</span>';
}
function badge(status) {
  return pill(...(Object.hasOwn(statusLabels,status) ? statusLabels[status] : [status,'gray']));
}
function button(act,label,ico,kind='',arg='',disabled=false) {
  return '<button type="button" data-act="'+act+'" data-value="'+esc(arg)+'" class="btn '+kind+'"'+
    (disabled?' disabled':'')+'>'+(ico ? icon(ico,17):'')+esc(label)+'</button>';
}
function jump(key,label,ico='right',kind='link') { return button('go',label,ico,kind,key); }
function square(ico,tone='green',size=20) { return '<span class="square '+tone+'">'+icon(ico,size)+'</span>'; }
function blank(ico,label,detail='',controls='') {
  return '<div class="blank">'+square(ico,'gray',23)+'<h3>'+esc(label)+'</h3><p>'+esc(detail)+'</p>'+controls+'</div>';
}
function title(heading,sub,controls='') {
  return '<div class="title"><div><h1>'+esc(heading)+'</h1><p>'+esc(sub)+'</p></div><div class="buttons">'+controls+'</div></div>';
}
function cap(name,extra='',count) {
  return '<div class="cap"><h2>'+esc(name)+(count!=null?'<em>'+count+'</em>':'')+'</h2>'+extra+'</div>';
}
function list(value) { return Array.isArray(value) ? value : []; }
function labelFor(e) {
  if (e.type==='memory.added') {
    const kind=e.payload?.kind;
    return {progress:['更新进度','activity','blue'],note:['补充说明','note','violet'],
      memo:['仅作备注','note','gray'],change:['变更要求','note','gold'],
      blocker:['遇到困难','alert','red'],result:['补充结果','archive','green']}[kind] || eventLabels[e.type];
  }
  return Object.hasOwn(eventLabels,e.type) ? eventLabels[e.type] : [e.type,'activity','gray'];
}
function describe(e,names) {
  const p=e.payload || {};
  const who=id=>names.get(id) || id || '—';
  switch(e.type) {
    case 'memory.added': return p.author+' · '+(p.percent!=null?p.percent+'% · ':'')+p.text;
    case 'agent.registered': return p.name+' · '+p.harness;
    case 'task.assigned': return who(p.from_agent)+' → '+who(p.to_agent)+' · '+p.title;
    case 'task.reassigned': return who(p.previous)+' → '+who(p.to_agent)+' · '+p.explanation;
    case 'claim.acquired':
    case 'claim.released': return who(p.agent_id)+' · '+list(p.paths).join('、');
    case 'claim.conflict': return who(p.agent_id)+' 申请的 '+list(p.conflicts).map(c=>c.path+' 正由 '+who(c.held_by)+' 占用').join('、');
    case 'decision.logged': return who(p.agent_id)+' · '+p.text;
    case 'task.delivered': return who(p.by)+' · '+(p.result?.summary || p.title);
    case 'task.expired': return (p.title || p.id)+' · 未及时认领';
    case 'task.superseded': return (p.title || p.id)+' · 已按最新要求重新派发';
    default: return [p.by && who(p.by),p.title || p.id,['task.rejected','task.rework'].includes(e.type) && p.reason].filter(Boolean).join(' · ');
  }
}
function filesList(paths) {
  return list(paths).map(s=>'<div class="path">'+icon('files',15)+'<code>'+esc(s)+'</code></div>').join('');
}
function field(label,value,mono=false) {
  if (value==null || value==='') return '';
  return '<div class="field"><small>'+esc(label)+'</small><div class="pretext'+(mono?' mono':'')+'">'+esc(value)+'</div></div>';
}
function longInput(label,key,placeholder='',required=false,max=2000,rows=3) {
  return '<label>'+esc(label)+(required?' *':'')+'<textarea name="'+key+'" rows="'+rows+'" maxlength="'+max+
    '" placeholder="'+esc(placeholder)+'"'+(required?' required':'')+'></textarea></label>';
}
function nameMap(agents) { return new Map(agents.map(a=>[a.id,a.name])); }
function pageControls(index,total,limit) {
  const last=Math.max(1,Math.ceil(total/limit));
  if (last===1) return '';
  return '<div class="pager">'+button('page','上一页','back','slim',index-1,index===0)+
    '<span>第 '+(index+1)+' / '+last+' 页</span>'+button('page','下一页','arrow','slim',index+1,index>=last-1)+'</div>';
}
