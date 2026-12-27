// AgentRelay board: snapshot + live WebSocket events. No build step.
const TOKEN = decodeURIComponent(document.querySelector('meta[name="relay-token"]').content);
async function api(url) {
  const res = await fetch(url, { headers: { 'x-relay-token': TOKEN } });
  if (!res.ok) throw new Error('Hub returned ' + res.status);
  return res.json();
}
const $ = (id) => document.getElementById(id);

const STATUS_LABEL = {
  assigned: '待认领', accepted: '已认领', in_progress: '进行中',
  delivered: '已交付', verified: '已验收', rework: '打回重做',
  rejected: '已拒绝', expired: '已超时',
};
const COLUMNS = [
  ['assigned', '待认领'], ['accepted', '已认领'], ['in_progress', '进行中'],
  ['delivered', '待验收'], ['verified', '已验收'],
];
const EVENT_LABEL = {
  'agent.registered': '注册接入', 'task.assigned': '派发任务', 'task.accepted': '认领任务',
  'task.in_progress': '开工', 'task.delivered': '交付结果', 'task.verified': '验收通过',
  'task.rework': '打回重做', 'task.rejected': '拒绝任务', 'task.expired': '超时过期',
  'claim.acquired': '占用文件', 'claim.released': '释放文件', 'claim.conflict': '⚠ 文件冲突',
  'decision.logged': '记录决策',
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
        <div class="meta">${esc(a.harness)} · ${esc(a.workdir || '—')}</div>
        <span class="badge ${a.status}">${{ idle: '空闲', pending: '有单待领', busy: '忙碌' }[a.status]}</span>
      </div>`).join('')
    : '<div class="empty">暂无 agent 接入。在任意 MCP 客户端配置 mcp/server.js 即可上线。</div>';
}

function renderBoard(tasks) {
  const extras = tasks.filter((t) => ['rejected', 'expired'].includes(t.status));
  $('board').innerHTML = COLUMNS.map(([status, label]) => {
    const items = tasks.filter((t) => t.status === status || (status === 'assigned' && t.status === 'rework'));
    return `<div class="col"><h3>${label} (${items.length})</h3>${items.map(card).join('')}</div>`;
  }).join('') + (extras.length
    ? '<div class="col exceptions"><h3>已拒绝 / 已超时 (' + extras.length + ')</h3>' + extras.map(card).join('') + '</div>'
    : '');
}

function card(t) {
  return `<div class="card s-${t.status}">
    <div class="t">${esc(t.title)}</div>
    <div class="flow">${esc(name(t.from_agent))} → ${esc(name(t.to_agent))}</div>
    <div class="flow">${t.id} · ${STATUS_LABEL[t.status]}</div>
    ${t.result ? `<div class="flow">📦 ${esc(t.result.summary ?? '')}</div>` : ''}
    ${['expired','rejected','rework'].includes(t.status) && t.reason ? `<div class="flow">↩ ${esc(t.reason)}</div>` : ''}
  </div>`;
}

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
  div.innerHTML = `<span class="ts">${e.ts.slice(11, 19)}</span>
    <span class="type">${esc(EVENT_LABEL[e.type] ?? e.type)}</span>
    <span class="detail">${esc(detail(e))}</span>`;
  return div;
}

function detail(e) {
  const p = e.payload;
  switch (e.type) {
    case 'agent.registered': return `${p.name} (${p.harness}) 接入总线`;
    case 'task.assigned': return `${name(p.from_agent)} → ${name(p.to_agent)}：${p.title}`;
    case 'claim.acquired': return `${name(p.agent_id)} 占用 ${p.paths.join(', ')}`;
    case 'claim.released': return `${name(p.agent_id)} 释放 ${p.paths.join(', ')}`;
    case 'claim.conflict': return `${name(p.agent_id)} 尝试占用被拒：` + p.conflicts.map((c) => `${c.path}（${name(c.held_by)} 持有）`).join('；');
    case 'decision.logged': return `${name(p.agent_id)}：${p.text}`;
    case 'task.delivered': return `${name(p.by)} 交付 ${p.id}：${p.result?.summary ?? ''}`;
    default: return `${p.id ?? ''} ${p.title ?? ''} ${p.by ? 'by ' + name(p.by) : ''} ${p.reason ?? ''}`;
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
      renderAgents(s.agents); renderBoard(s.tasks); renderClaims(s.claims); renderDecisions(s.decisions);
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
