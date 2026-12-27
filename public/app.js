// AgentRelay board: snapshot + live WebSocket events. No build step.
const TOKEN = decodeURIComponent(document.querySelector('meta[name="relay-token"]').content);
async function api(url) {
  const res = await fetch(url, { headers: { 'x-relay-token': TOKEN } });
  if (!res.ok) throw new Error('Hub returned ' + res.status);
  return res.json();
}
const $ = (id) => document.getElementById(id);

const {summary, line:entryLine, kinds, date:lastUpdate}=globalThis.TaskStory;
const EVENT_LABEL = {
  'agent.registered': '注册接入', 'task.assigned': '派发任务', 'task.accepted': '认领任务',
  'task.in_progress': '开工', 'task.delivered': '交付结果', 'task.verified': '验收通过',
  'task.rework': '打回重做', 'task.rejected': '拒绝任务', 'task.expired': '超时过期',
  'claim.acquired': '占用文件', 'claim.released': '释放文件', 'claim.conflict': '⚠ 文件冲突',
  'decision.logged': '记录约定','memory.added':'补充记录',
};

let agentNames = {};

async function fetchState() {
  return api('/api/state');
}

function renderAgents(agents) {
  agentNames = Object.fromEntries(agents.map((a) => [a.id, a.name]));
  $('agents').innerHTML = agents.length
    ? agents.map((a) => `
      <div class="agent">
        <div class="name">${esc(a.name)}</div>
        <div class="meta">最近活动 ${stamp(a.last_seen)}</div>
        <span class="badge ${a.status}">${{ idle: '暂无新任务', pending: '有任务待接手', busy: '有未交付任务' }[a.status]}</span>
      </div>`).join('')
    : '<div class="empty">暂无成员。请在桌面版的「接入工具」里选择要连接的 AI。</div>';
}

let tasks=[], selected='', maxRows=15, request=0;
const stamp=s=>new Date(s).toLocaleString('zh-CN',{hour12:false});
function renderBoard(tasks) {
  const filter=$('show').value;
  const items=tasks.filter(t=>filter==='all' || (filter==='blocked'?t.memory?.report?.kind==='blocker':
    filter==='active'?!['rejected','expired','verified'].includes(t.status):t.status===filter));
  $('board').innerHTML=items.length?items.map(card).join(''):'<div class="empty">暂无这类任务。</div>';
}

function card(t) {
  const s=summary(t,name);
  return `<button type="button" class="card s-${esc(t.status)}${s.blocked?' blocked':''}" data-id="${esc(t.id)}">
    <span class="t">${esc(t.title)}</span>
    <span class="state">${esc(s.done?name(t.to_agent)+' 完成，'+name(t.from_agent)+' 已确认':s.now)}${s.pct!=null?' · '+s.pct+'%':''}</span>
    <span class="flow">${esc(s.what)}</span>
    <span class="meta">${stamp(s.date)} 更新　·　查看记录 ›</span>
  </button>`;
}

function record(e) {
  const state=e.kind==='status';
  const label=state?entryLine(e):kinds[e.kind];
  const text=state?e.result?.summary || (e.status!=='expired' && e.reason) || '':e.text;
  return '<li><div><b>'+esc(e.author)+'</b> '+esc(label)+(e.percent!=null?' · '+e.percent+'%':'')+
    ' <time>'+stamp(e.ts)+'</time></div>'+
    (text?'<p>'+esc(text)+'</p>':'')+(e.next_step?'<p>下一步　'+esc(e.next_step)+'</p>':'')+
    (e.result?.verification?'<details><summary>查看核对方法</summary>'+esc(e.result.verification)+'</details>':'')+'</li>';
}

async function showTask(id, fresh=false) {
  const t=tasks.find(task=>task.id===id);
  if (!t) return;
  const serial=++request;
  selected=id;
  if (fresh) {
    maxRows=15;
    $('task-name').textContent=t.title;
    $('task-story').textContent='正在读取记录…';
    $('task-dialog').showModal();
    $('task-dialog').scrollTop=0;
  }
  try {
    const base='/api/tasks/'+encodeURIComponent(id)+'/memory?limit=15';
    const data=await api(base);
    let {entries,next_before:before}=data;
    while (before && entries.length<maxRows && serial===request) {
      const page=await api(base+'&before='+before);
      entries=page.entries.concat(entries);
      before=page.next_before;
    }
    if (serial!==request || !selected) return;
    const s=summary({...data.task,memory:data.memory},name);
    const scroll=$('task-dialog').scrollTop;
    const expanded=$('spec')?.open;
    $('task-story').innerHTML='<div class="by">'+esc(name(t.from_agent))+' 派给 '+esc(name(t.to_agent))+' · '+esc(t.id)+'</div>'+
      '<ol class="stages">'+s.labels.map((stage,i)=>'<li class="'+(i<s.stage?'reached':'')+'">'+(i+1)+' '+esc(stage)+'</li>').join('')+'</ol>'+
      '<div class="current'+(s.blocked?' stuck':'')+'"><h3>'+esc(s.now)+'</h3>'+
      (s.pct!=null?'<p>'+esc(s.report.author)+' 报告已完成 '+s.pct+'%</p>':'')+
      '<p>'+esc(s.what)+'</p>'+(!s.done?'<p>下一步　'+esc(s.next)+'</p>':'')+'</div>'+
      '<details id="spec"'+(expanded?' open':'')+'><summary>查看任务要求</summary><p>'+esc(t.description || t.title)+'</p><p>'+esc(t.deliverable)+'</p></details>'+
      '<h3>大家的记录</h3><ol class="entries">'+entries.reverse().map(record).join('')+'</ol>'+
      (before?'<button class="btn" id="earlier">查看更早的记录</button>':'');
    $('task-dialog').scrollTop=scroll;
  } catch {
    if (serial===request && selected) $('task-story').textContent='暂时读不到这项任务，请检查本机服务，稍后再试。';
  }
}
$('show').onchange=()=>renderBoard(tasks);
$('board').onclick=e=>{const card=e.target.closest('[data-id]'); if (card) showTask(card.dataset.id,true);};
$('dismiss').onclick=()=>$('task-dialog').close();
$('task-dialog').onclose=()=>{selected='';request++;};
$('task-story').onclick=e=>{if (e.target.id==='earlier') {maxRows+=15;showTask(selected);}};

function renderClaims(claims) {
  $('claims').innerHTML = claims.length
    ? `<table><tr><th>文件</th><th>占用方</th><th>任务</th></tr>${claims.map((c) =>
        `<tr><td><code>${esc(c.path)}</code></td><td>${esc(name(c.agent_id))}</td><td>${esc(c.task_id ?? '—')}</td></tr>`).join('')}</table>`
    : '<div class="empty">当前没有文件被占用。</div>';
}

function renderDecisions(decisions) {
  $('decisions').innerHTML = decisions.length
    ? decisions.map((d) => `<div class="item"><span class="who">${esc(name(d.agent_id))}</span> ${esc(d.text)}</div>`).join('')
    : '<div class="empty">暂无决策记录。</div>';
}

function eventLine(e) {
  const div = document.createElement('div');
  div.className = 'ev' + (e.type === 'claim.conflict' ? ' conflict' : '');
  div.innerHTML = `<span class="ts">${stamp(e.ts)}</span>
    <span class="type">${esc(EVENT_LABEL[e.type] ?? e.type)}</span>
    <span class="detail">${esc(detail(e))}</span>`;
  return div;
}

function detail(e) {
  const p = e.payload;
  switch (e.type) {
    case 'agent.registered': return `${p.name} 连接了工作区`;
    case 'memory.added': return p.author+' · '+kinds[p.kind]+' · '+p.text;
    case 'task.assigned': return `${name(p.from_agent)} → ${name(p.to_agent)}：${p.title}`;
    case 'claim.acquired': return `${name(p.agent_id)} 占用 ${p.paths.join(', ')}`;
    case 'claim.released': return `${name(p.agent_id)} 释放 ${p.paths.join(', ')}`;
    case 'claim.conflict': return `${name(p.agent_id)} 尝试占用被拒：` + p.conflicts.map((c) => `${c.path}（${name(c.held_by)} 持有）`).join('；');
    case 'decision.logged': return `${name(p.agent_id)}：${p.text}`;
    case 'task.delivered': return `${name(p.by)} 交付 ${p.id}：${p.result?.summary ?? ''}`;
    default: return (p.by && p.by!=='system'?name(p.by)+' · ':'')+(p.title || p.id || '')+
      (['rejected','rework'].includes(p.status) && p.reason?' · '+p.reason:'');
  }
}

const name = (id) => agentNames[id] ?? id ?? '—';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cursor = 0;
let pending = false;
let syncing = false;
let fullReplay = false;

// One reader orders REST pages and WS notifications. A reconnect also
// catches up with events written while the board was disconnected.
async function sync(replay = false) {
  fullReplay ||= replay;
  pending = true;
  if (syncing) return;
  syncing = true;
  try {
    while (pending) {
      pending = false;
      const reset = fullReplay;
      fullReplay = false;
      const s = await fetchState();
      tasks=s.tasks.sort((a,b)=>lastUpdate(b).localeCompare(lastUpdate(a)));
      renderAgents(s.agents); renderBoard(tasks); renderClaims(s.claims); renderDecisions(s.decisions);
      let after = reset ? 0 : cursor;
      const lines = [];
      for (;;) {
        const events = await api('/api/events?since=' + after);
        for (const e of events) {
          lines.push(eventLine(e));
          after = e.id;
        }
        if (events.length < 500) break;
      }
      const fragment = document.createDocumentFragment();
      for (const el of lines.reverse()) fragment.append(el);
      if (reset) $('timeline').replaceChildren(fragment);
      else $('timeline').prepend(fragment);
      cursor = after;
      if(selected) await showTask(selected);
    }
  } catch (err) {
    $('conn').textContent = '同步失败 · 点击回放重试';
    $('conn').className = 'conn off';
    console.error(err.message);
  } finally {
    syncing = false;
  }
}

function connectWS() {
  const ws = new WebSocket('ws://' + location.host + '/ws?token=' + encodeURIComponent(TOKEN));
  ws.onopen = () => {
    $('conn').textContent = '实时连接';
    $('conn').className = 'conn on';
    sync(true);
  };
  ws.onclose = () => {
    $('conn').textContent = '已断开 · 重连中';
    $('conn').className = 'conn off';
    setTimeout(connectWS, 2000);
  };
  ws.onmessage = () => sync();
}

$('replay').onclick = () => sync(true);
connectWS();
