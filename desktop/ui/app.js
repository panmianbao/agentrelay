'use strict';
(() => {
const relay=window.relay;
const nav={
  home:['首页','home'], team:['我的项目','branch'], tasks:['任务看板','tasks'], demo:['协作演示','demo'],
  connect:['接入工具','connect'], events:['过程回放','clock'], files:['文件与约定','files'], settings:['工作区设置','settings']
};
const empty=()=>({tasks:[],agents:[],events:[],claims:[],decisions:[]});
let live=empty(), names=new Map(), me, state={phase:'starting'}, page='home';
let filter='', term='', pageNo=0, directory, generation=0, syncError='';
let readFull=false;
let loading=true, inFlight=false, pending=false, editing=false, detailId, toastTimer, syncDone;
let example, replay, player, demoBusy=false, demoError='', configuration=0;
const limit=40;
const ready=()=>state.phase==='ready';
const teams=createTeamBoard({modal,current:()=>live.team,events:()=>live.events,visible:()=>['team','home','connect'].includes(page)&&ready()&&!loading,
  currentPage:()=>page,onCatalog:()=>{if(page==='connect')connectionState();},openProject:()=>go('team'),sync,toast,problem});
const pickupTuning=createPickupTuning({modal,detail,epoch:()=>generation,tasks:()=>live.tasks,sync,toast,problem});
const projectMember=a=>['agentrelay-lead','agentrelay-worker','agentrelay-review'].includes(a?.harness);
const who=id=>id==='system'?'系统':names.get(id) || id || '—';
const sortedTasks=()=>live.tasks.slice().reverse().sort((a,b)=>TaskStory.date(b).localeCompare(TaskStory.date(a)));
let journalView={filter:'',limit:8};
let memorySearch=new Map();
const possibleActions=t=>{
  if (!me) return [];
  if (t.from_agent===me.id && t.status==='delivered') return ['rework','verify'];
  if (t.to_agent!==me.id) return [];
  return {assigned:['reject','accept'],accepted:['start'],in_progress:['deliver'],rework:['start']}[t.status] || [];
};
const mine=()=>live.tasks.filter(t=>possibleActions(t).length>0);
function toast(s,error=false) {
  clearTimeout(toastTimer);
  $('toast').classList.toggle('problem',error);
  $('toast').textContent=s;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,error?5600:3000);
}
function problem(err) {
  const s=err?.message || '操作失败，请重试。';
  if ($('modal').open && $('form-error')) {
    $('form-error').textContent=s; $('form-error').hidden=false;
  } else toast(s,true);
}
function shell() {
  const active=page==='history'?'events':page;
  const todo=live.todo??mine().length;
  $('nav').innerHTML=Object.entries(nav).map(([key,[label,ico]])=>
    (key==='home'||key==='events'?'<small>'+(key==='home'?'常用':'更多工具')+'</small>':'')+
    '<button type="button" data-act="go" data-value="'+key+'"'+(active===key?' aria-current="page"':'')+'>'+
    icon(ico,18)+label+(key==='tasks'&&todo?'<b>'+todo+'</b>':'')+'</button>').join('');
  $('crumb').innerHTML=icon('server',16)+'本机工作区 '+icon('right',13)+'<b>'+nav[active][0]+'</b>';
  $('tools').innerHTML=(ready()?button('web','网页看板','globe','ghost'):'')+
    (state.canHide?button('tray','收至托盘','tray','ghost'):'');
  $('version').textContent=state.version?'v'+state.version:'';
  $('hub').innerHTML='<button data-act="go" data-value="settings" class="hub '+state.phase+'">'+
    '<span><i></i>'+(ready()?(state.managed?'本机服务运行中':'已连接外部服务'):state.phase==='starting'?'连接中':'服务未连接')+'</span>'+
    '<small>查看连接设置</small></button>';
}
function launch() {
  return '<section class="hero"><div class="intro"><div class="overline">'+icon('branch',16)+' AGENTRELAY　/　快速开始</div>'+
    '<h2>把两个 AI 的工作接起来</h2><p>看一次完整交接。一个工具派发任务，另一个接手，遇到文件冲突时先协调，再交付验收。</p>'+
    '<div class="buttons">'+button('run','一键演示','play','bright')+jump('connect','接入工具','connect','glass')+'</div></div>'+
    '<div class="visual">'+diagram()+'<span>交接示意　·　演示使用临时数据</span></div></section>';
}
function newTask() {
  return button('new','发给指定的 AI','plus','primary');
}
function overview(){
  return '<div class="home-base">'+teams.home()+'<div id="home-manual"></div></div>';
}
function updateHome(){
  teams.showOptions();
  teams.updateProgress();
  const box=$('home-manual');
  if(!box)return;
  const tasks=sortedTasks().filter(t=>!t.team);
  const priority=tasks.find(t=>['failed','waiting'].includes(t.pickup?.state)||t.memory?.report?.kind==='blocker')||
    tasks.find(t=>possibleActions(t).length)||(!live.team?.projects?.length?tasks[0]:null);
  const block=(priority?spotlight(priority):'')+
    '<div class="manual-access">'+jump('tasks','查看单独任务','tasks')+
    button('agents','查看成员','users','link')+(!me?button('join','加入工作区','connect','link'):'')+'</div>';
  if(box.innerHTML!==block)box.innerHTML=block;
}
function spotlight(t) {
  const s=TaskStory.summary(t,who);
  const subject=s.blocked?'需要帮助':s.done?'最近完成':s.stopped?'最近结束':possibleActions(t).length?'等你处理':'最近进展';
  return '<button class="spotlight panel'+(s.blocked?' stuck':'')+'" data-act="detail" data-value="'+esc(t.id)+'">'+
    '<span class="spot-stage"><small>'+subject+'</small><b>'+esc(s.now)+'</b>'+
    (s.pct!=null?'<small>报告进度 '+s.pct+'%</small>':'')+time(s.date)+'</span>'+
    '<span class="spot-what"><strong>'+esc(t.title)+'</strong><span>'+esc(s.what)+'</span>'+
    (!s.done?'<span class="spot-next">下一步　'+esc(s.next)+'</span>':'')+'</span>'+
    '<span class="look">查看记录 '+icon('right',16)+'</span></button>';
}
function recentMembers() {
  return live.agents.slice().sort((a,b)=>b.last_seen.localeCompare(a.last_seen));
}
function agentRow(a,full=false) {
  return '<div class="agent"><span class="avatar">'+esc(Array.from(a.name)[0])+'</span><div class="clip"><strong>'+esc(a.name)+'</strong>'+
    '<small>最近活动 '+stamp(a.last_seen)+'</small>'+(full?'<code>'+esc(a.harness)+' · '+esc(a.workdir)+'</code>':'')+'</div>'+badge(a.status)+
    (full && a.id!==me?.id&&!projectMember(a)?button('new','派发任务','plus','link',a.id):'')+'</div>';
}
function taskRow(t) {
  const s=TaskStory.summary(t,who);
  return '<button type="button" class="task entry" data-act="detail" data-value="'+esc(t.id)+'">'+
    '<div class="clip"><strong>'+esc(t.title)+'</strong><small class="who-now">'+
    esc(s.done?who(t.to_agent)+' 完成，'+who(t.from_agent)+' 已确认':s.now)+
    (page==='home'?' · '+stamp(s.date)+' 更新':'')+
    (s.pct!=null?' · 已报告 '+s.pct+'%':'')+'</small><small>'+esc(s.what)+'</small></div>'+
    (possibleActions(t).length?'<span class="todo-dot" title="我的待办"></span>':'')+
    (s.blocked?pill('需要帮助','red'):badge(t.status))+(page==='home'?'':time(s.date))+icon('right',16)+'</button>';
}
function feedRow(e) {
  const [title,ico,tone]=labelFor(e);
  const taskId=e.type.startsWith('task.')?e.payload.id:e.payload.task_id;
  return '<button class="feeditem" data-act="'+(taskId?'detail':'event')+'" data-value="'+esc(taskId||e.id)+'">'+square(ico,tone,16)+
    '<div class="clip"><div class="between"><b>'+esc(title)+'</b>'+time(e.ts)+'</div><small>'+esc(describe(e,names))+'</small></div></button>';
}
function eventRow(e) {
  const [label,ico,tone]=labelFor(e);
  return '<button type="button" data-act="event" data-value="'+e.id+'" class="event entry">'+
    '<span class="number">#'+e.id+'</span>'+square(ico,tone,16)+'<b>'+esc(label)+'</b><div class="clip">'+
    esc(describe(e,names))+'</div>'+time(e.ts)+icon('right',15)+'</button>';
}
function results() {
  const tasks=page==='tasks';
  const needle=term.trim().toLocaleLowerCase();
  const includes=text=>!needle || text.toLocaleLowerCase().includes(needle);
  const items=tasks ? sortedTasks().filter(t=>(!filter || (filter==='mine'?possibleActions(t).length:t.status===filter)) &&
    includes([t.title,t.description,t.id,who(t.from_agent),who(t.to_agent),list(t.files).join(' '),
      t.result?.summary,t.result?.verification,t.reason,memorySearch.get(t.id)].join(' '))) :
    live.events.slice().reverse().filter(e=>(!filter || e.type.startsWith(filter)) &&
    includes([e.id,e.type,labelFor(e)[0],describe(e,names),e.payload?.id,e.payload?.task_id].join(' ')));
  pageNo=Math.min(pageNo,Math.max(0,Math.ceil(items.length/limit)-1));
  const total=tasks?live.tasks.length:live.events.length;
  $('results').innerHTML=cap(tasks?'任务列表':'事件记录','<small>共 '+total+' 条</small>',items.length)+
    (items.length?items.slice(pageNo*limit,(pageNo+1)*limit).map(tasks?taskRow:eventRow).join('')+
    pageControls(pageNo,items.length,limit):total
      ? blank('search','没有匹配记录','请更换关键词或筛选条件。',button('clear','清除筛选','refresh'))
      : blank(tasks?'tasks':'clock',tasks?'这里还没有任务':'暂无事件','接入工具后，实际协作记录会出现在这里。',jump('connect','接入工具','connect','')));
}
function listPage(tasks) {
  const opts=tasks?[['','全部状态'],['mine','我的待办'],...Object.entries(statusLabels).slice(0,8).map(([k,v])=>[k,v[0]])]:
    [['','全部事件'],['task.','任务'],['memory.','共享记录'],['agent.','成员'],['claim.','文件'],['claim.conflict','仅冲突'],['decision.','决策']];
  return (tasks?title('任务看板','点开任务就能查看进展、补充记录或把任务交给另一个 AI 查看。',
    (me?button('agents','协作成员','users'):button('join','加入工作区','users'))+newTask()):
    title('过程回放','按本机时间显示，最新记录在前。点击一条记录查看当时的详情。',
      button('history','播放历史','play','primary','',!live.events.length)))+
    '<div class="filters"><div class="search">'+icon('search',18)+'<input id="search" aria-label="搜索" type="search" placeholder="'+
    (tasks?'搜索任务、成员、共享记录或结果':'搜索事件、成员、文件或任务编号')+'" value="'+esc(term)+'"></div>'+
    '<select id="filter" aria-label="筛选">'+opts.map(([key,label])=>'<option value="'+key+'"'+(filter===key?' selected':'')+'>'+label+'</option>').join('')+
    '</select>'+button('sync','刷新','refresh')+'</div><section class="panel" id="results"></section>';
}
function filesPage() {
  return title('已确认的约定','这些约定保存在本机。新项目需要手动引用，再次确认接收人。',
    me?button('claim','声明占用','pin')+button('decide','记录决策','plus','primary'):button('join','加入工作区','users','primary'))+
    '<div class="stack"><section id="saved-pins" class="panel padded" aria-live="polite">正在读取本机约定…</section>'+
    '<div class="issue-heading"><h2>文件占用与协作决策</h2><small>以下是工作区的技术记录。占用只做提醒，不会锁住磁盘文件。</small></div>'+
    '<section class="panel">'+cap('文件占用',button('conflicts','查看冲突','alert','link'),live.claims.length)+
    (live.claims.length?live.claims.map(c=>'<div class="claim"><div class="path">'+icon('files',16)+'<code>'+esc(c.path)+
      (c.project_root?'<br><small>'+esc(c.project_root)+'</small>':'')+'</code></div>'+
      '<strong>'+esc(who(c.agent_id))+'</strong>'+(c.task_id?button('detail',c.task_id,'tasks','link',c.task_id):time(c.claimed_at))+
      (me?.id===c.agent_id?button('release','释放','','slim',JSON.stringify([c.path,c.project_root||''])):'')+'</div>').join(''):
      blank('files','暂无文件占用','成员声明占用后，这里会显示文件路径和负责人。'))+'</section>'+
    '<section class="panel">'+cap('协作决策','',live.decisions.length)+
    (live.decisions.length?live.decisions.slice().reverse().map(d=>'<div class="decision">'+square('note','violet',17)+
    '<div><div class="row"><b>'+esc(who(d.agent_id))+'</b>'+time(d.ts,'long')+'</div><p>'+esc(d.text)+'</p></div></div>').join(''):
      blank('note','暂无决策','记录接口约定、测试方式或需要长期遵守的规则。'))+'</section></div>';
}
async function localPins(){
  const box=$('saved-pins');
  if(!box)return;
  try{
    const rows=await relay.team('pins');
    if(!box.isConnected)return;
    box.innerHTML=rows.length?rows.map(row=>'<div class="ref-line"><div><b>'+esc(row.text)+'</b><small>'+esc(row.title)+' · '+time(row.updated)+'</small></div>'+
      button('team-open','查看或撤回','right','slim',row.project)+'</div>').join(''):'<p>暂无可复用约定。在项目详情中点「置顶约定」即可添加。</p>';
  }catch{if(box.isConnected)box.textContent='本机约定暂不可用，请确认工作区已连接。';}
}
const clients={
  qwenwork:['千问办公','千问办公','JSON','qwenwork','note','打开「任务 → 技能 · 扩展 → 连接器」，在「添加」中选择「粘贴 JSON 配置」，导入并启用 agentrelay。'],
  codex:['Codex','Codex','TOML','codex','code','点击「接入 Codex」添加本机服务。也可把代码合并到 Codex 的 config.toml。已有同名服务时请手动核对。'],
  opencode:['OpenCode','OpenCode','JSON','opencode','branch','把 agentrelay 项合并到 opencode.json 或 opencode.jsonc 的 mcp 对象，保留其他配置。'],
  dsh:['DeepSeek Harness','DSH','YAML','dsh','activity','把这里的 agentrelay 块放进 DSH 的 mcp-manager → config → servers 下，按层级缩进。保留已有的模型和工具设置。'],
  generic:['通用 MCP','MCP 成员','JSON','mcp','connect','把 agentrelay 项合并到支持本地 stdio 的客户端 mcpServers 对象，保留其他配置。']
};
let selected='qwenwork';
const aliases={};
const alias=k=>aliases[k]??clients[k][1];
function connectPage() {
  return title('接入工具','检测与连接不会发送你的需求。',jump('home','返回原需求','back','slim'))+
    '<section class="panel connect-choices"><div class="between"><h2>用我已有的 AI</h2>'+button('team-scan','重新检测','refresh','link')+'</div>'+
    '<div id="connection-picker" aria-live="polite">正在检查可用的工具…</div>'+
    '<div class="between"><span>还没准备好账号？可以先用本机示例看完整流程。</span>'+button('try-project','免登录体验一次','play','slim')+'</div></section>'+
    '<div class="between"><h3>连接其他工具与高级配置</h3>'+button('agents','查看成员','users')+'</div>'+
    '<div class="client-tabs" aria-label="客户端">'+Object.entries(clients).map(([key,c])=>
      '<button data-act="client" data-value="'+key+'" class="panel client" aria-pressed="'+(key===selected)+'">'+
      icon(c[4],20)+'<span><strong>'+esc(c[0])+'</strong><small id="registered-'+key+'"></small></span></button>').join('')+'</div>'+
    '<div id="auto-readiness"></div><div id="channel-action"></div><div class="columns connection"><section class="panel padded">'+
    '<div class="pair"><label>客户端<select id="format">'+Object.entries(clients).map(([key,c])=>
      '<option value="'+key+'"'+(key===selected?' selected':'')+'>'+esc(c[0])+'</option>').join('')+'</select></label>'+
    '<label>成员名称<input id="agentName" value="'+esc(alias(selected))+'" maxlength="60" required></label></div>'+
    '<section id="memberStatus" aria-live="polite"></section>'+button('codex','接入 Codex','plus','slim','',true)+'<p id="codexStatus" role="status" hidden></p><details class="protocol"><summary>高级接入 · 手动配置聊天工具</summary><div class="between code-cap"><h3 id="configLabel">配置预览</h3><div class="buttons">'+
    button('copy','复制配置','copy','slim')+'</div></div>'+
    '<pre id="snippet"></pre>'+
    '<small>配置包含本机路径，不含工作区令牌。请仅在本机使用。</small></details></section>'+
    '<div class="stack"><section class="panel padded guidebook"><details class="protocol"><summary>聊天中手动查收的配置步骤</summary>'+
    '<ol><li><strong>保持服务运行</strong><p>收至托盘可继续协作。关闭应用前请先完成任务。</p></li>'+
    '<li><strong id="clientTitle"></strong><p id="instructions"></p></li>'+
    '<li><strong>新建会话，检查待办</strong><p>把检查指令发给 AI。若未找到工具，请重启客户端。</p>'+
    button('hint','复制检查指令','copy','link')+'</li></ol></details></section>'+
    '<section class="panel padded"><h3>选哪种方式？</h3><p>要拆分、检查和整合，请到首页写需求。要指定一个 AI 做一件事，先在左侧登记。</p><small>选「只放收件箱」时，需要你在目标聊天里主动让 AI 查收。</small></section></div></div>';
}
function selectClient(key) {
  if (!Object.hasOwn(clients,key)) return;
  selected=key;
  $('format').value=key;
  $('agentName').value=alias(key);
  for (const el of document.querySelectorAll('.client')) el.setAttribute('aria-pressed',String(el.dataset.value===key));
  return preview();
}
function connectionState() {
  if (!$('memberStatus')) return;
  $('channel-action').innerHTML=ChannelView.card(selected,live.auto);
  for (const [key,c] of Object.entries(clients)) {
    const el=$('registered-'+key);
    const known=live.agents.some(a=>a.harness.toLowerCase()===c[3] && a.name===alias(key).trim());
    el.textContent=key==='generic'?'聊天里手动查收':known?'已登记接单人':live.auto?.channels?.[key]?.ready?'已连接':'查看可用方式';
    el.classList.toggle('known',known);
  }
  teams.readiness(selected);
  const name=$('agentName').value.trim();
  const a=live.agents.find(a=>a.name===name);
  const conflict=a && a.harness.toLowerCase()!==clients[selected][3];
  const valid=name && name!==state.self && !conflict && !/[\x00-\x1f\x7f]/.test(name);
  const available=teams.readyFor(selected)===true&&live.auto?.available&&PickupView.supports({harness:selected},live.auto);
  const quick=valid&&!a&&available;
  const label=!valid?'请更换名称':a?'成员已登记':'等待首次调用';
  const help=!valid?(conflict?'这个名字已被其他客户端使用，请给新成员另取名字。':'请填写有效的 AI 成员名。'):
    a?'最近活动 '+stamp(a.last_seen,'long')+'。'+(available?'派发时可直接选择自动接单。':'请在客户端主动查收任务。'):
    quick?'可以直接登记为文字任务接单人，无需先去聊天里发指令。登记本身不启动模型。':
      '检测到成员后，就能在这里派发任务。仅导入配置不会自动开始工作。';
  const automatic=available;
  $('memberStatus').innerHTML='<div class="capabilities"><b>单独派发</b><span>'+
    (automatic?(quick?'登记后可选自动处理':a&&valid?'可选自动处理或手动查收':'确认成员名后可选自动处理'):'仅聊天中手动查收')+
    '</span></div><div class="between"><h3>接单人</h3>'+pill(label,!valid?'red':a?'green':'gray')+'</div>'+
    '<p class="example">'+esc(help)+'</p><div class="buttons">'+
    (quick?button('joinPickup','登记为接单人','plus','primary slim'):'')+
    (a&&valid?button('new','派发任务','plus','primary slim',a.id):'')+button('checkClient','重新检查','refresh','slim')+'</div>'+
    (a&&valid?PickupView.settings(a,live.auto):'');
  document.querySelector('[data-act="copy"]').disabled=!valid;
  return !!valid;
}
async function preview(copy=false) {
  const id=++configuration;
  const format=$('format').value, value=$('agentName').value.trim();
  const c=clients[format],codex=format==='codex';
  $('instructions').textContent=c[5];
  $('clientTitle').textContent='配置 '+c[0];
  $('configLabel').textContent=c[2]+' 配置';
  const primary=document.querySelector('[data-act="codex"]');
  const copyBtn=document.querySelector('[data-act="copy"]');
  primary.hidden=!codex;primary.disabled=true;
  copyBtn.classList.toggle('primary',!codex);
  $('codexStatus').hidden=true;
  if (!connectionState()) {
    $('snippet').textContent='请先更换成员名称。';
    return;
  }
  const s=await relay.config(value,format,copy);
  if (page!=='connect' || id!==configuration || !$('snippet')) return;
  $('snippet').textContent=s;
  if (copy) toast('已复制配置，请合并到客户端的现有设置中。');
  if (codex) {
    const status=await relay.codex(value,false).catch(()=>'manual');
    if (page!=='connect' || id!==configuration || !$('snippet')) return;
    primary.disabled=status!=='add';
    $('codexStatus').textContent=({add:'确认后只添加 agentrelay，原文件会保留备份。',configured:'本机配置已匹配，可在 Codex 新会话中检查。',
      conflict:'已有不同的 agentrelay 配置，未覆盖。请手动核对 config.toml。',manual:'无法自动核对，请复制配置并手动合并。'})[status];
    $('codexStatus').hidden=false;
  }
}
let progress={privacy:true,attention:false,done:false};
function applyProgress(prefs){
  if(!prefs)return;
  progress=prefs;
  for(const input of document.querySelectorAll('[data-progress]'))input.checked=!!progress[input.dataset.progress];
}
function quietSettings(){
  if(!state.canHide||!relay.progress)return '';
  const option=(key,label)=>'<label><input type="checkbox" data-progress="'+key+'"'+(progress[key]?' checked':'')+'>'+label+'</label>';
  return '<section class="panel padded reminder-options"><h2>托盘与提醒</h2>'+
    option('attention','需要我处理时提醒')+
    '<p>缺资料、费用或轮数不足、连接中断时静默提醒。同一问题只提醒一次，主动暂停时不提醒。</p>'+
    option('done','有成果时提醒')+option('privacy','进度卡隐藏标题和内容')+
    '<small>系统通知始终不显示正文和项目名，也不会自动打开看板。</small></section>';
}
function settingsPage() {
  directory=state.dir;
  const service=ready() ? (state.managed?'由桌面端启动':'复用已有服务') : state.phase==='starting'?'连接中':'服务未连接';
  return title('工作区设置','切换存储位置或端口。旧目录中的数据会原样保留。')+
    '<div class="columns"><section class="panel padded">'+
    '<div class="between section-heading"><h2>本机服务</h2>'+pill(service,ready()?'green':'gold')+'</div>'+
    (state.problem?'<div class="caution">'+esc(state.problem)+'</div>':'')+
    '<form id="preferences"><label>数据目录<output id="directory">'+esc(directory)+'</output></label>'+
    '<div class="between">'+button('pick','选择文件夹','files','slim')+button('default','恢复默认值','refresh','link')+'</div>'+
    '<p class="muted">回到原工作区时，选择原来存放 relay.db 的文件夹。选择空目录会新建工作区。迁移请用下方的备份与恢复。</p>'+
    '<label>本机端口<div class="port"><code>127.0.0.1</code><input id="port" type="number" min="1024" max="65535" step="1" required value="'+esc(state.port)+'"></div></label>'+
    '<div class="buttons"><button class="btn primary" type="submit" '+(state.phase==='starting'?'disabled':'')+'>'+icon('check',17)+'保存并连接</button>'+
      (!ready()?button('retry','重新连接','refresh','','',state.phase==='starting'):'')+'</div></form>'+
    '<div class="crew-extra"><h3>备份与恢复</h3><p class="muted">包含任务、项目、已存草稿、所选资料片段、置顶约定、验收原稿、模板及保留的统计摘要。已取消或归档的项目仍会备份。清除本机记录不会更改旧备份。备份不加密，请保存在可信位置。</p>'+
    '<div class="buttons">'+button('archive','备份整个工作区','archive','slim','backup',!ready())+
    button('archive','从备份恢复','files','slim','restore',state.phase==='starting')+
    button('archive','找回旧项目','refresh','link','recover',!ready())+'</div></div></section>'+
    '<div class="stack">'+quietSettings()+'<section class="panel padded guidebook"><h2>使用说明</h2><h3>关闭与托盘</h3>'+
    '<p>点 × 或按 Ctrl + Q 退出。有未存需求、回答或工作在进行时，可以收至托盘，或保留进度后退出。退出只停止桌面端启动的服务。'+
    (state.canHide?'收至托盘后服务继续运行。单击图标看进度，双击打开看板。右键可选择隐私模式、悬浮球和提醒时机。':'')+'</p>'+
    '<h3>AI 使用限制</h3><p>默认按每一步的难度调节。新建时展开「更多设置」，或在项目中点「AI 设置」可按工具和工作阶段手动调整，也可存为方案。点「AI 费用」设置金额上限。</p>'+
    '<details class="ai-explain"><summary>查看各工具的限制和计费方式</summary>'+TeamGuide.limitations()+'</details>'+
    '<h3>任务模板与成品</h3><p>点「任务模板」填本次信息，检查接收人后再选资料。Excel 只选可见的普通单元格。公式请先粘贴为数值，CSV、TXT 和 MD 请用 UTF-8，单个文件不超过 1 MB。Word、PPT、PDF 可作为成果交付。要用来提供资料，请先将正文或扫描件转为文本。</p><p>验收后点文件名可预览，编辑过的文件保留在原位。另存验收原稿不会请求 AI。</p>'+
    '<h3>交付清单</h3><p>写“做一份旅行攻略，给我文档和 PPT”，会列出 Word 和可编辑 PowerPoint。想改价可点「加预算表」加入 Excel，核对三份成品后再开始。已有明确表格要求时会直接列入。参考资料请写明“根据”或“读取”，文件名里有空格和连词时用引号括起来。</p>'+
    '<p>开始前在「将核对」旁点「调整交付项」可取消自动识别项。漏交时会显示缺什么。只有识别错了才需要移除要求并重检。PPT 以 .pptx 交付，标题、正文和表格可在 WPS 演示或 PowerPoint 修改。演示文稿按文字与表格排版，不嵌入外部图片、视频和宏。旧版 .ppt 或含宏的 .pptm 需先确认改用 .pptx。</p>'+
    '<p>旅行攻略缺关键信息时可点「一起补充」，也可选择「其余先按估算」。暂用条件会显示在开始按钮上方。价格与开放时间没有联网核实。改动后请检查人数、天数和各份文件的合计。</p>'+
    '<h3>改一版与核对文件</h3><p>按原要求新建一版后，逐条确认上版补充条件。更换接收人需要重新选择。附件单独确认。</p>'+
    '<p>在「更多设置 → 指定交付要求」填写文件名，点「逐份核对文件与预算」。可指定每份表的列与数字、PDF 对应哪份原稿，以及多份预算是共同计入、互为备选还是一总多明细。</p>'+
    '<p>改过 Excel 后，点文件名 → 查看我的修改。只比较首张可见工作表，不执行外部公式。只调整标准表的数量或单价时，可以本机另存复算草稿。新表使用系统原稿样式，不带入手改格式。请按提示核对表格备注及 Word、PPT 和 PDF 中的旧金额，程序会保留原件。</p>'+
    '<h3>工具连接</h3><p>切换端口、数据目录或移动程序后，请重新复制客户端配置，再重启客户端。</p>'+
    '<h3>保留数据</h3><p>取消会停止排队，归档会收起项目。两种操作都保留记录。撤回后不再附带相应原文，已有回答可能保留相关内容。已取消、已结束或已完成的项目可在底部清除本机记录，旧备份和其他工具中的副本不受影响。另存的修改、登录授权和连接密钥需单独保管。恢复会先显示差异，再新建目录，随时可选回原工作区。</p>'+
    '<h3>升级前的项目</h3><p>如果只看到任务，请用「找回旧项目」选择原电脑的 AgentRelay / teams 文件夹。系统会核对项目和任务编号。</p></section>'+
    '<div class="footnote">'+icon('shield',16)+'仅监听本机 127.0.0.1，请勿转发端口。</div></div></div>';
}
function modal(title,inner,footer='',form='') {
  const el=$('modal');
  el.classList.remove('task-dialog');
  el.scrollTop=0;
  detailId=undefined;
  el.innerHTML='<div class="cap"><h2 id="modal-title">'+esc(title)+'</h2>'+
    '<button type="button" aria-label="关闭" class="btn icon ghost" data-act="dismiss">'+icon('close')+'</button></div>'+
    (form?'<form data-action="'+form+'">':'')+'<div class="content">'+inner+'</div>'+
    '<div id="form-error" class="caution" hidden></div>'+
    (footer?'<div class="bottom buttons">'+footer+'</div>':'')+(form?'</form>':'');
  if (!el.open) el.showModal();
  el.querySelector('input:not([type=hidden]), textarea, select')?.focus();
}
function form(action,inner,id='',remark='') {
  modal(actions[action],'<input type="hidden" name="id" value="'+esc(id)+'">'+inner+
    (remark?'<small>'+esc(remark)+'</small>':''),button('dismiss','取消')+
    '<button class="btn primary" type="submit">'+esc(actions[action])+'</button>',action);
}
async function newAssignment(target) {
  const agents=recentMembers().filter(a=>a.id!==me?.id&&!projectMember(a));
  if(live.auto?.available&&!target)agents.sort((a,b)=>pickupOrder(a)-pickupOrder(b));
  if (target && !agents.some(a=>a.id===target)) throw new Error('该成员已变更，请重新选择。');
  if (!agents.length) {
    if(teams.readyFor('codex')===undefined&&relay.team)await teams.scan();
    const shortcuts=Object.entries(clients).filter(([key])=>key!=='generic'&&teams.readyFor(key)===true&&live.auto?.available&&
      PickupView.supports({harness:key},live.auto)&&!live.agents.some(a=>a.name===alias(key).trim()));
    modal('发给指定的 AI','<p>完整项目和单独派发分别设置。先登记一位接单人，再选择自动处理或聊天中手动查收。</p>'+
      shortcuts.map(([key,c])=>'<div class="ref-line"><b>'+esc(c[0])+'</b>'+button('registerOne','登记为接单人','plus','slim',key)+'</div>').join('')+
      '<small>登记只加名字，不发送任务，不开启持续接单。实际可用性受登录和额度影响。</small>',
      button('dismiss','返回')+jump('connect','查看接入方式','connect','primary'));
    return;
  }
  form('assign','<label>接单成员 *<select name="to" required>'+agents.map(a=>
    '<option value="'+esc(a.id)+'"'+(a.id===target?' selected':'')+'>'+esc(a.name)+
    (PickupView.supports(a,live.auto)&&live.auto?.available?' · 可选自动处理':' · 需聊天中手动查收')+'</option>').join('')+'</select></label>'+
    '<div id="pickup-options"></div><div data-pickup-settings hidden></div>'+
    '<label>任务标题 *<input name="title" placeholder="例如，核对名单里有多少人报名" maxlength="120" required></label>'+
    longInput('任务说明','description','背景、限制和处理要求',false,3000)+
    longInput('相关文件','files','每行一个相对路径',false,4000,2)+
    longInput('交付要求','deliverable','期望结果和验收方式',false,2000,2));
  assignmentMode($('modal').querySelector('form'),true);
}
function pickupOrder(a){
  return a.harness?.toLowerCase()==='codex'?0:PickupView.supports(a,live.auto)?1:2;
}
function assignmentMode(el,reset){
  const a=live.agents.find(x=>x.id===el.elements.to.value);
  if(reset)$('pickup-options').innerHTML=PickupView.mode(a,live.auto,el.elements.files.value.trim()?'inbox':'auto');
  PickupView.update(el,a,live.auto);
  pickupTuning.render(el,a?.harness?.toLowerCase());
}
function detail(id,refresh=false) {
  const t=live.tasks.find(t=>t.id===id);
  if (!t) throw new Error('任务记录已变化，请刷新。');
  const dialog=$('modal');
  const same=refresh && dialog.open && detailId===id;
  const scroll=same?dialog.scrollTop:0;
  const expanded=same && $('more-task')?.open;
  const focus=same && document.activeElement?.id==='journal-filter';
  if (!same) journalView={filter:'',limit:8};
  const available=possibleActions(t);
  const history=live.events.filter(e=>(e.type.startsWith('task.') && e.payload.id===id) ||
    (e.type==='memory.added' && e.payload.task_id===id));
  const fields=taskSummary(t,who)+(live.auto?.available?PickupView.session(t,live.agents.find(a=>a.id===t.to_agent),live.auto):'')+
    '<div class="note-tools between">'+(t.memory?
      '<div class="buttons">'+button('memory','补充记录','plus','primary slim',id)+
      button('share-task','复制给 AI 查看','copy','slim',id)+'</div>':
      '<small>请更新本机服务后再补充记录。</small>')+
      '<code>'+esc(t.id)+'</code></div>'+
    '<details id="more-task"'+(expanded?' open':'')+'><summary>查看原任务、交付要求和文件</summary>'+
    field('任务说明',t.description||t.title)+field('交付要求',t.deliverable)+filesList(t.files)+
    field('核对方法',t.result?.verification)+filesList(t.result?.changed_files)+'</details>'+
    journalList(history,who,journalView);
  const pickup=!t.team&&['assigned','rework'].includes(t.status) && t.to_agent!==me?.id &&
    !['queued','running','waiting'].includes(t.pickup?.state);
  modal('任务进展',fields,button('task-events','查看完整过程','clock','link',id)+
    (t.team&&live.team?.projects.some(p=>p.id===t.team.id)?button('team-open','查看整个项目','branch','slim',t.team.id):'')+
    (pickup?button('hint','复制查收指令','copy','primary',id):'')+
    available.map((action,i)=>button(action,actions[action],'',i===available.length-1?'primary':'',id)).join('')+
    (!pickup && !available.length?button('dismiss','知道了','','slim'):''));
  detailId=id;
  dialog.classList.add('task-dialog');
  if (!focus) dialog.querySelector('[data-act="dismiss"]').focus({preventScroll:true});
  dialog.scrollTop=scroll;
}
function eventDetail(id) {
  const e=live.events.find(e=>e.id===Number(id));
  if (!e) return;
  const p=e.payload || {};
  const taskId=e.type.startsWith('task.')?p.id:p.task_id;
  const [label,,color]=labelFor(e);
  modal('事件 #'+e.id,'<div class="between">'+pill(label,color)+time(e.ts,'long')+'</div>'+
    field('发生了什么',describe(e,names))+field('下一步',p.next_step)+
    '<details><summary>查看技术信息</summary>'+field('类型',e.type,true)+'<pre>'+esc(JSON.stringify(p,null,2))+'</pre></details>',
    button('history','从这里播放','play','',id)+(taskId?button('detail','查看任务','tasks','primary',taskId):''));
}
function agentsModal() {
  modal('协作成员','<p>这里保留历史成员。时间为最近一次活动，任务状态不能说明成员此刻在线。</p>'+
    recentMembers().map(a=>agentRow(a,true)).join(''),(!me?button('join','加入工作区','users'):'')+jump('connect','接入工具','connect','primary'));
}
function draw() {
  shell();
  const body=$('body');
  if (page==='settings') { body.innerHTML=settingsPage(); return; }
  if (page==='demo') {
    if (demoBusy) {
      body.innerHTML=title('协作演示','独立运行，不影响工作区。')+
        '<section class="panel begin"><div class="spin"></div><h2>正在运行两位模拟成员</h2><p>启动临时服务，核对冲突、交付与验收记录…</p></section>';
      return;
    }
    if (!example) {
      SampleView.mount(launch);
      if(demoError)body.insertAdjacentHTML('afterbegin','<div class="caution">'+esc(demoError)+'</div>');
      return;
    }
    player=example;
    player.mount();
    return;
  }
  if (!ready() || loading) {
    body.innerHTML=(state.phase==='starting' || ready()&&!syncError)?
    '<div class="begin"><div class="spin"></div>正在读取本机工作区…</div>':
    '<div class="panel">'+blank('server','暂时无法连接工作区',syncError || state.problem || '请重新连接。',
      '<div class="buttons">'+button(ready()?'sync':'retry','重新连接','refresh','primary')+jump('settings','工作区设置','settings','')+'</div>')+'</div>';
    return;
  }
  if (page==='team') return teams.mount();
  if (page==='history' && replay) {
    player=replay;
    player.mount();
    return;
  }
  if (page==='connect') {
    body.innerHTML=connectPage();
    preview().catch(problem);
    return;
  }
  if (page==='tasks' || page==='events') {
    body.innerHTML=listPage(page==='tasks'); results();
  } else if(page==='files'){body.innerHTML=filesPage();localPins();}
  else{body.innerHTML=overview();updateHome();}
}
function go(next,mode='',search='') {
  if (!Object.hasOwn(nav,next) && next!=='history') return;
  if(page==='team'||page==='home')teams.remember();
  SampleView.stop();
  player?.stop();
  player=null;
  if ($('modal').open) $('modal').close();
  page=next;
  readFull=WorkspaceUpdates.fullPage(page);
  filter=mode;
  term=search;
  pageNo=0;
  $('body').scrollTop=0;
  if(relay.feed&&ready()&&live.feed?.full!==readFull){
    if(readFull)loading=true;
    sync();
  }
  draw();
}
async function runDemo() {
  if (demoBusy) return go('demo');
  demoBusy=true; demoError=''; example=null;
  go('demo');
  try {example=new Player(await relay.demo(),true);}
  catch (err) {demoError=err.message;}
  finally {demoBusy=false;}
  if (page==='demo') {
    draw();
    if (example && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) example.play();
  } else toast(example?'演示已完成，可前往协作演示查看。':demoError,!example);
}
// Keep one ordered reader. A workspace switch invalidates every older reply.
async function sync() {
  if (!ready()) return;
  pending=true;
  // A submitted form needs the *next* snapshot even when a background
  // refresh started just before the server created the new task.
  if (inFlight) return syncDone;
  inFlight=true;
  let complete;
  syncDone=new Promise(done=>{complete=done;});
  try {
    while (pending && ready()) {
      pending=false;
      const epoch=generation;
      try {
        const req=WorkspaceUpdates.state(live,readFull||WorkspaceUpdates.fullPage(page),page==='team'?teams.currentId():'');
        const data=relay.feed?await relay.feed(req):await relay.snapshot(live.events.at(-1)?.id || 0);
        if (epoch!==generation) continue;
        if(data.unchanged&&!loading&&!syncError)continue;
        const wasLoading=loading;
        loading=false;
        syncError='';
        const current=detailId && live.tasks.find(t=>t.id===detailId);
        if(data.reset)memorySearch.clear();
        live=relay.feed?WorkspaceUpdates.apply(live,data,req):{...data,events:live.events.concat(data.events)};
        const changed=data.events||[];
        for (const e of live.feed&&!live.feed.full?[]:changed) {
          if (e.type!=='memory.added' && e.type!=='task.delivered') continue;
          const p=e.payload, id=p.task_id || p.id;
          const text=[p.author,p.text,p.next_step,p.result?.summary,p.result?.verification].join(' ');
          memorySearch.set(id,(memorySearch.get(id)||'')+' '+text);
        }
        names=nameMap(live.agents);
        me=live.agents.find(a=>a.name===state.self && a.harness==='agentrelay-desktop');
        if (page==='files' || (wasLoading && !['demo','settings'].includes(page))) draw();
        else {
          shell();
          if (page==='tasks' || page==='events') results();
          if (page==='connect') connectionState();
          if (page==='team') teams.update();
          if (page==='home') updateHome();
        }
        if ($('modal').open && current && (changed.some(e=>e.payload.id===current.id || e.payload.task_id===current.id) ||
            JSON.stringify(current.pickup)!==JSON.stringify(live.tasks.find(t=>t.id===current.id)?.pickup))) {
          detail(current.id,true);
        }
      } catch (err) {
        if (epoch!==generation) continue;
        syncError=err.message;
        if (loading && !['demo','settings'].includes(page)) draw();
        problem(err);
      }
    }
  } finally {inFlight=false;complete();}
}
function status(next) {
  if(state.dir&&state.dir!==next.dir)teams.reset();
  else if(page==='team'||page==='home')teams.remember();
  state={...state,...next};
  if (!state.defaults) return;
  generation++;
  loading=true;
  syncError='';
  readFull=WorkspaceUpdates.fullPage(page);
  live=empty(); names.clear(); memorySearch.clear(); me=null; replay=null;
  if ($('modal').open) $('modal').close();
  if (page==='history') {player?.stop();player=null;page='events';}
  if (page!=='demo') draw(); else shell();
  if (ready()) sync();
}
async function act(action,data) {
  if (editing) return;
  editing=true;
  const btn=$('modal').querySelector('[type=submit]');
  if (btn) btn.disabled=true;
  try {
    const result=await relay.act(action,data);
    $('modal').close();
    await sync();
    if (action==='memory') {
      if(data.kind==='change'){
        toast('已记下变更。下次整合与验收会按新要求核对。');
        if(page==='team')return;
      }
      if (live.tasks.some(t=>t.id===data.id)) detail(data.id);
      return;
    }
    if (action==='assign') {
      go('tasks');
      if(result.automatic&&live.tasks.some(t=>t.id===result.id))detail(result.id);
      const issue=live.tasks.find(t=>t.id===result.id)?.pickup?.problem;
      toast(issue||(result.pickupError?'任务已派发，但自动接单未启动。请查看原任务，不要重复派发。':
        result.automatic?'已派发给 '+who(result.to_agent)+'，无需另发查收指令。':
        '已放入 '+who(result.to_agent)+' 的收件箱，等待对方查收。'),!!result.pickupError||!!issue);
      return;
    }
    if(['retryPickup','stopPickup'].includes(action)){
      if(live.tasks.some(t=>t.id===data.id))detail(data.id);
      toast(action==='retryPickup'?'已重新排队，无需再发指令。':'自动处理已停止，记录会保留。');
      return;
    }
    if(action==='connectChannel'||action==='disconnectChannel'){
      toast(action==='disconnectChannel'?'本次自动处理已停止。':
        result.copied?'已复制。两分钟内粘贴到对应客户端的新聊天并发送。':
          page==='team'&&data.driver==='dsh'?'已连接 Harness。确认后点「继续处理」才会重试。':'本次已启用，可以去自动分工中选择。');
      return;
    }
    if(action==='armPickup'||action==='connectPickup'){
      toast(action==='connectPickup'?'已连接 OpenCode。免费额度以实际请求为准。':
        data.enabled?'本次运行可以自动接收新任务。':'已经停止接收其他 AI 的任务。');
      return;
    }
    if(action==='joinPickup'){
      toast('已登记 '+result.name+'，现在可以派发文字任务。');
      return;
    }
    if (action==='claim' && result.conflicts?.length) {
      toast('已占用 '+result.claimed.length+' 个文件，另有 '+result.conflicts.length+' 个存在冲突。请查看冲突记录。',true);
    } else toast(action==='join'?'已作为“桌面用户”加入。':(actions[action] || '操作')+'成功。');
    if (['accept','start'].includes(action) && live.tasks.some(t=>t.id===result.id)) detail(result.id);
  } finally {if (btn) btn.disabled=false; editing=false;}
}
async function click(key,value) {
  if(relay.feed&&['detail','memory','change','claim'].includes(key)&&!live.feed?.full){
    const epoch=generation;
    readFull=true;
    await sync();
    if(epoch!==generation||!live.feed?.full)return;
  }
  if(key==='try-project'||key==='sample-back'){
    example=null;demoError='';SampleView.choose(0);go('demo');
    if(key==='sample-back')return;
    key='sample-run';
  }
  if(key.startsWith('sample-'))return SampleView.act(key,value,{
    active:()=>page==='demo'&&!example&&!demoBusy,refresh:()=>SampleView.mount(launch),modal});
  if(key==='team-open'){go('team');return teams.show(value);}
  if(key.startsWith('pickup-ai'))return pickupTuning.act(key,value);
  if(key.startsWith('team-'))return teams.act(key,value);
  switch(key) {
    case 'use-tool':
      teams.chooseTool(value);go('home');$('team-brief')?.focus({preventScroll:true});toast('已保留原需求，请核对后再开始。');return;
    case 'go': return go(value);
    case 'agents': return agentsModal();
    case 'tasks': return go('tasks',value);
    case 'conflicts': return go('events','claim.conflict');
    case 'task-events': return go('events','',value);
    case 'page': pageNo=Number(value);results();$('body').scrollTop=0;return;
    case 'clear': return go(page);
    case 'registerOne': {
      if(!Object.hasOwn(clients,value)||value==='generic')throw Error('请选择接单工具。');
      await act('joinPickup',{name:alias(value).trim(),driver:value});
      const agent=live.agents.find(a=>a.name===alias(value).trim()&&a.harness.toLowerCase()===value);
      if(agent)await newAssignment(agent.id);
      return;
    }
    case 'new': return newAssignment(value);
    case 'channelSetup':
      if(!ChannelView.handles(value))return;
      selected=value;return go('connect');
    case 'channelTeam':
      go('team');
      if(!live.team?.busy)return teams.show('');
      return teams.show(live.team.busy);
    case 'channelIntake': {
      const el=$('memberStatus');
      if(!el)return;
      el.scrollIntoView({block:'center'});
      (el.querySelector('[data-act="arm"],[data-act="disarm"],[data-act="joinPickup"]')||$('agentName')).focus({preventScroll:true});
      return;
    }
    case 'channelNative': return ChannelView.open(value,false,modal);
    case 'channelChat': return ChannelView.open(value,true,modal);
    case 'channelStop': return ChannelView.stop(value,modal);
    case 'joinPickup': return act('joinPickup',{name:$('agentName').value,driver:selected});
    case 'stopPickup': return act('stopPickup',{id:value});
    case 'retryPickup': {
      const t=live.tasks.find(t=>t.id===value);
      const a=live.agents.find(a=>a.id===t?.to_agent);
      if(!PickupView.supports(a,live.auto))throw Error('成员尚未就绪，请先在接入工具里连接。');
      modal('启动自动接单','<input type="hidden" name="id" value="'+esc(value)+'">'+field('任务',t.title)+
        '<p>'+esc(PickupView.explain(a,live.auto))+' 将读取本任务的文字记录，必要时会启动客户端。</p><div data-pickup-settings></div>',
        button('detail','返回任务','','',value)+'<button type="submit" class="btn primary">启动自动接单</button>','retryPickup');
      pickupTuning.render($('modal').querySelector('form'),a.harness.toLowerCase(),t.pickup);
      return;
    }
    case 'connectPickup':
      toast('正在连接 OpenCode，首次连接会启动客户端。');
      return act('connectPickup',{});
    case 'disarm': return act('armPickup',{id:value,enabled:false});
    case 'arm': {
      const a=live.agents.find(a=>a.id===value);
      if(!PickupView.supports(a,live.auto))throw Error('成员尚未就绪，请先在接入工具里连接。');
      modal('接收其他 AI 派来的任务','<input type="hidden" name="id" value="'+esc(value)+'">'+
        '<p>'+esc(a.name)+' 会自动接手其他 AI 新派给它的文字任务。每项可在补充资料或退回时继续，最多 5 轮。收至托盘仍有效。</p>'+
        '<label>接多少项？<select name="scope"><option value="three">先接 3 项</option>'+
        (ChannelView.handles(a.harness.toLowerCase())?'':'<option value="session">本次连接期间持续接收</option>')+'</select></label>'+
        '<p class="pickup-warn">'+esc(PickupView.explain(a,live.auto))+' 本机成员共用工作区，只有在信任所有已接入工具时才开启。不会处理旧任务或自动替你验收。</p>'+
        '<small>可以在这里随时停止。退出或切换工作区后会关闭。</small>',
        button('dismiss','取消')+'<button type="submit" class="btn primary">本次开启</button>','armPickup');
      return;
    }
    case 'dismiss': return $('modal').close();
    case 'detail': return detail(value);
    case 'older': {
      journalView.limit+=10;
      return detail(detailId,true);
    }
    case 'change':
    case 'memory': {
      const task=live.tasks.find(t=>t.id===value);
      if (!task) throw new Error('请刷新后重试。');
      const finished=task.team&&live.team?.projects.some(p=>p.id===task.team.id&&p.stage==='done');
      modal('补充记录',memoryEditor(task,finished),button('detail','返回任务','','',value)+
        '<button class="btn primary" type="submit">保存并共享</button>','memory');
      if(key==='change'&&!finished)$('note-kind').value='change';
      return;
    }
    case 'share-task': {
      await relay.copyHint(value,'memory');
      if ($('modal').open && detailId===value) {
        const btn=$('modal').querySelector('[data-act="share-task"]');
        btn.textContent='已复制，请发给 AI';
        setTimeout(()=>{if(btn.isConnected)btn.innerHTML=icon('copy',17)+'复制给 AI 查看';},3500);
      }
      return;
    }
    case 'event': return eventDetail(value);
    case 'sync': return sync();
    case 'web': return relay.web();
    case 'tray': {
      const snapshot=captureClose();
      if(snapshot.blocked)throw Error('请先结束当前编辑或等待保存完成。');
      return relay.tray(snapshot.state,snapshot.patch);
    }
    case 'retry': return relay.retry();
    case 'run': return runDemo();
    case 'copy': return preview(true);
    case 'client': return selectClient(value);
    case 'checkClient': await sync();return preview();
    case 'codex': {
      if (page!=='connect' || selected!=='codex' || !connectionState()) return;
      const status=await relay.codex($('agentName').value.trim(),true);
      if (status==='added') toast('已添加服务，请在 Codex 新会话中检查。');
      if (page==='connect') await preview();
      return;
    }
    case 'hint':
      await relay.copyHint(value);
      return toast(value?'已复制任务编号与查收指令，请发给接单方。':'已复制检查指令，请发给客户端。');
    case 'archive': {
      const result=await relay.archive(value);
      if(!result)return;
      if(value==='recover'){await sync();return toast('找回了 '+result.count+' 个项目。');}
      if(value==='restore'){go('home');await sync();}
      const c=result.counts;
      return modal(value==='backup'?'备份已核对':'已恢复到新工作区',
        '<p>'+c.tasks+' 项任务 · '+c.projects+' 个项目 · '+c.rework+' 条退回记录 · '+c.files+' 个验收文件</p>'+
        '<p>含 '+(c.drafts||0)+' 份已存草稿 · '+(c.archived||0)+' 个已归档项目 · '+(c.sources||0)+' 份资料片段 · '+(c.pins||0)+' 条置顶约定</p>'+
        (c.templates||c.digests?'<p>'+(c.templates||0)+' 份自建模板 · '+(c.digests||0)+' 条历史摘要</p>':'')+
        (c.unlinked?'<p class="caution">另有 '+c.unlinked+' 个项目缺少旧档案，可在工作区设置中找回。</p>':'')+
        field('存放位置',result.dir,true)+'<p>'+(value==='backup'?'迁移时请复制这个完整文件夹。':
        '原工作区已保留。请到「接入工具」更新各客户端配置。')+'</p>',button('dismiss','知道了','','primary'));
    }
    case 'pick': {
      const dir=await relay.pick();
      if (dir && page==='settings') $('directory').textContent=directory=dir;
      return;
    }
    case 'default':
      $('directory').textContent=directory=state.defaults.dir;
      $('port').value=state.defaults.port;
      return;
    case 'join': return act('join',{});
    case 'accept':
    case 'start': return act(key,{id:value});
    case 'verify': return form('verify','<p>确认已检查交付和验证结果？通过后任务将结束。</p>',value);
    case 'reject':
    case 'rework': return form(key,longInput('处理意见','reason','请说明原因或需要修改的内容',true),value);
    case 'deliver': return form(key,longInput('交付摘要','summary','说明实际完成的内容',true)+
      longInput('变更文件','files','每行一个相对路径',false,4000,2)+
      longInput('验证结果','verification','运行过的测试、检查方式和未解决的问题',true),value);
    case 'decide': return form(key,longInput('决策内容','text','例如，所有工具函数保留 ESM 命名导出',true));
    case 'claim': {
      const tasks=live.tasks.filter(t=>t.to_agent===me?.id && t.status==='in_progress');
      return form(key,longInput('文件路径','files','例如 src/utils/math.js，每行一个路径',true,4000)+
        '<label>项目文件夹（可选）<input name="project_root" maxlength="1024" placeholder="例如 D:\\作品\\报名系统"></label>'+
        '<label>关联任务<select name="task"><option value="">不关联</option>'+
        tasks.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.title)+'</option>').join('')+'</select></label>','',
        '不同项目有同名文件时，请和其他工具使用相同的项目文件夹。都留空时按当前工作区比较。交付后释放本任务和未关联任务的占用。');
    }
    case 'release': {
      const [file,root]=JSON.parse(value);
      return form(key,field('确认释放文件',file,true)+(root?field('项目文件夹',root):'')+
        '<input type="hidden" name="project_root" value="'+esc(root)+'">',file);
    }
    case 'history':
      if (!live.events.length) return;
      replay=new Player(live,false);
      if (value) replay.index=Math.max(0,live.events.findIndex(e=>e.id===Number(value)));
      go('history');
      if (!value) replay.play();
      return;
    case 'next': return player.seek(player.index+1);
    case 'prev': return player.seek(player.index-1);
    case 'step': return player.seek(Number(value));
    case 'play': return player.play();
    case 'conflict': return player.conflict();
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('button[data-act]');
  if (!el || el.disabled) return;
  click(el.dataset.act,el.dataset.value).catch(problem);
});
document.addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.target;
  try {
    if (form.id==='preferences') {
      const result=await relay.settings(Number($('port').value),directory);
      if (!result.cancelled) {go('home');toast('已连接工作区。');}
      return;
    }
    const input=Object.fromEntries(new FormData(form));
    pickupTuning.attach(form,input);
    if(form.dataset.action==='assign'&&input.mode==='auto'&&form.elements.files?.value.trim()){
      throw Error('你已填写相关文件。请选择「只放收件箱」并保留文件，或清空文件后再自动接单。');
    }
    if(form.dataset.action==='armPickup')input.enabled=true;
    if(form.dataset.action==='connectChannel'){
      input.consent=input.consent==='on';
      for(const key of ['appId','token','agentId','modeId'])if(input[key])input[key]=input[key].trim();
      if(form.elements.token)form.elements.token.value='';
      if(input.driver==='dsh'&&input.mode==='native')toast('正在检查本机 Harness 登录状态，不发送任务。');
    }
    if (typeof input.files==='string') input.files=input.files.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    await act(form.dataset.action,input);
  } catch (err) {problem(err);}
});
document.addEventListener('input',e=>{
  pickupTuning.typed(e.target);
  if(page==='home'||page==='team')teams.typed(e.target);
  const form=e.target.form;
  if(form?.dataset.action==='memory') form.elements.request_id.value=crypto.randomUUID();
  if (e.target.id==='search') {term=e.target.value;pageNo=0;results();}
  if (e.target.id==='agentName') { aliases[selected]=e.target.value; preview().catch(problem); }
});
document.addEventListener('change',e=>{
  if(e.target.dataset.progress){
    const el=e.target;
    el.disabled=true;
    relay.progress(el.dataset.progress,el.checked).then(applyProgress).catch(err=>{applyProgress(progress);problem(err);})
      .finally(()=>{el.disabled=false;});
    return;
  }
  if(pickupTuning.change(e.target))return;
  if(page==='team'||page==='home')teams.change(e.target);
  if(e.target.form?.dataset.action==='assign'&&['mode','to'].includes(e.target.name)){
    assignmentMode(e.target.form,e.target.name==='to');
  }
  if (e.target.id==='journal-filter' && detailId) {
    journalView={filter:e.target.value,limit:8};
    detail(detailId,true);
  }
  if (e.target.id==='note-kind') {
    const active=e.target.value==='progress';
    $('pct-field').hidden=!active;
    e.target.form.elements.percent.disabled=!active;
  }
  if (e.target.id==='filter') {filter=e.target.value;pageNo=0;results();}
  if (e.target.id==='format') selectClient(e.target.value).catch(problem);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&page==='demo'&&!example){
    SampleView.stop();if(!demoBusy&&!$('modal').open)SampleView.mount(launch);
  }
  if (e.key==='Escape' && player?.timer) player.seek(player.index);
  if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='n'&&!$('modal').open){
    e.preventDefault();
    if(!$('team-brief'))go('home');
    $('team-brief')?.focus();
    return;
  }
  if (e.ctrlKey && e.key.toLowerCase()==='f' && !$('modal').open) {
    const field=page==='team'?$('project-search'):$('search');
    if(field){e.preventDefault();field.focus();field.select();}
  }
});
$('modal').addEventListener('close',()=>{
  if (!$('modal').open){
    detailId=undefined;
    const form=$('modal').querySelector('form[data-action="connectChannel"]');
    if(form)form.reset();
  }
});
relay.onStatus(status);
relay.onNavigate(next=>{
  if(next?.page==='team'&&typeof next.id==='string'){
    go('team');teams.show(next.id);
  }else if(typeof next==='string')go(next);
});
let debounce;
relay.onChanged(()=>{
  if (!debounce) debounce=setTimeout(()=>{debounce=null;sync();},70);
});
function captureClose(){
  const patch=teams.closePatch();
  return {blocked:!!(editing||patch.busy||$('modal').open||demoBusy),patch,state:{
    page:page==='history'?'events':page,filter,term,pageNo,selected,aliases,team:teams.remember(),
    exampleIndex:example?.index,dir:page==='settings'?directory:null,port:$('port')?.value
  }};
}
relay.onCloseCheck?.(token=>relay.closeCheck(token,captureClose()).catch(problem));
relay.onProgress?.(applyProgress);
relay.info().then(info=>{
  applyProgress(info.progress);
  const saved=info.resume;
  teams.reset(saved?.team);
  if (saved && Object.hasOwn(nav,saved.page)) {
    page=saved.page;
    filter=saved.filter||'';term=saved.term||'';pageNo=saved.pageNo||0;
    if (Object.hasOwn(clients,saved.selected)) selected=saved.selected;
    for (const key of Object.keys(clients)) if (typeof saved.aliases?.[key]==='string') aliases[key]=saved.aliases[key];
  }
  if (info.lastDemo) {
    example=new Player(info.lastDemo,true);
    example.index=Math.min(saved?.exampleIndex??0,example.events.length-1);
  }
  status(info);
  if (page==='settings' && saved?.dir) {
    $('directory').textContent=directory=saved.dir;
    $('port').value=saved.port??info.port;
  }
}).catch(err=>{$('body').textContent='连接应用失败，请重启 AgentRelay。';problem(err);});
})();
