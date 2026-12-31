const { app, BrowserWindow, ipcMain, dialog, Menu, nativeImage, Tray, shell, session, clipboard } = require('electron');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { Workspace, checkDir, checkPort, demo, loadSettings, saveSettings, mcpConfig } = require('./service.cjs');
const { planCodex, saveCodex } = require('./clients.cjs');
const { TrayPanel, launchIntent } = require('./tray.cjs');
const { Pickup } = require('./dispatch/queue.cjs');
const { Team } = require('./team/engine.cjs');
const {WorkFeed}=require('./team/board.cjs');
const departure=require('./team/departure.cjs');
const {Mini}=require('./team/mini.cjs');
const {experience}=require('./team/experience.cjs');
const archive=require('./team/backup.cjs');
const { desktopExe } = require('./dispatch/opencode.cjs');

app.setName('AgentRelay');
app.setAppUserModelId('io.github.panmianbao.agentrelay');
if (process.env.AGENTRELAY_HOME) app.setPath('userData', checkDir(process.env.AGENTRELAY_HOME));
const profile = app.getPath('userData');
const runtime = { root: app.isPackaged ? join(process.resourcesPath, 'relay') : join(__dirname, '..'), exe: process.execPath };
const defaults = { dir: join(app.isPackaged ? profile : runtime.root, 'data'), port:8790 };
const hub = new Workspace(runtime);
let pickup,team;
const page = join(__dirname,'ui','index.html');
const localURL = pathToFileURL(page).href;
const icon = join(__dirname, 'assets', 'icon.png');

let win, tray, mini, busy, pendingDir, runningDemo, abortDemo, exiting = false, closing = false;
let config = defaults;
let writingCodex = false, archiving=false;
const intent=launchIntent(process.argv.slice(1));
let resume=null, lastDemo=null;
let walkthrough,exampleJob,exampleAbort;
const panel=new TrayPanel(createWindow,show);
let parkedPatch,parkedDir,approvedQuit=false;
function localDialog(options){
  if(!panel.parked&&win&&!win.isDestroyed())return dialog.showMessageBox(win,options);
  return dialog.showMessageBox(options);
}
function park(state,patch){
  if(!tray)throw Error('托盘暂不可用。');
  if(busy||writingCodex||runningDemo||archiving)throw Error('请等当前操作完成后再收至托盘。');
  resume=state;parkedPatch=patch;parkedDir=config.dir;
  panel.park();
}
const leave=new departure.Departure({
  parked:()=>panel.parked||!win||win.isDestroyed(),canHide:()=>!!tray,
  parkedData:()=>({state:resume,patch:parkedPatch,blocked:!!parkedPatch&&config.dir!==parkedDir}),
  active:()=>departure.active(team,pickup),context:()=>team?.ctx,
  locked:()=>!!(busy||writingCodex||runningDemo||archiving||team?.starting||team?.saving||team?.restarting),
  ask:token=>publish('relay:closeCheck',token),
  choose:async options=>(await localDialog(options)).response,
  warn:message=>localDialog({type:'info',title:'AgentRelay',message,buttons:['知道了']}),
  park:snapshot=>park(snapshot.state,snapshot.patch),
  persist:patch=>departure.persist(team,patch),
  exit:()=>{approvedQuit=true;app.quit();}
});
function requestExit(){if(!closing&&!approvedQuit)void leave.request();}

// Windows profiles may have redirected or missing Desktop/Documents
// folders. Optional shortcuts and dialog hints cannot block the Hub.
function optionalFolder(name) {
  try { return app.getPath(name); } catch { return undefined; }
}

function publish(channel, value) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, value);
}
function show() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function setupTray() {
  const img = nativeImage.createFromPath(icon).resize({width:32,height:32});
  tray = new Tray(img);
  tray.setToolTip('AgentRelay · AI 协作助手');
}
function setupProgress(){
  if(!tray)return;
  mini=new Mini({electron:require('electron'),profile,icon,tray,live:()=>({hub,team,pickup}),quit:requestExit,
    open:(page,id)=>{
      if(closing)return;
      if(page){
        resume={...resume,page,filter:'',term:'',pageNo:0,...(id?{team:{...resume?.team,newProject:false,selected:id}}:{})};
        if(panel.view&&panel.ready)publish('relay:navigate',id?{page,id}:page);
      }
      panel.open();
    }
  });
  mini.onPrefs=prefs=>publish('relay:progress',prefs);
  mini.start();mini.update();
}
function createWindow() {
  const windows = process.platform === 'win32';
  win = new BrowserWindow({
    width:1320, height:860, minWidth:960, minHeight:660,
    backgroundColor:'#f5f7fa', title:'AgentRelay', icon, show:false,
    ...(windows ? { titleBarStyle:'hidden', titleBarOverlay:{color:'#f7f9fb',symbolColor:'#23364b',height:44} } : {}),
    webPreferences:{
      preload:join(__dirname,'preload.cjs'), sandbox:true, contextIsolation:true, nodeIntegration:false,
      webSecurity:true, webviewTag:false, devTools:!app.isPackaged, spellcheck:false
    }
  });
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('will-attach-webview',e=>e.preventDefault());
  win.webContents.on('before-input-event',(e,input)=>{
    if (input.type === 'keyDown' && input.control && input.key.toLowerCase() === 'q'){e.preventDefault();requestExit();}
  });
  const view=win;
  view.on('close',event=>{
    if(!closing&&!approvedQuit&&!panel.parked){event.preventDefault();requestExit();}
  });
  view.on('closed',()=>{
    if(win===view)win=null;
    if(!closing&&!panel.parked&&mini?.views.size)app.quit();
  });
  view.loadFile(page).catch(()=>{
    if (!view.isDestroyed() && !panel.parked && !closing) {
      approvedQuit=true;
      dialog.showErrorBox('AgentRelay','无法打开本地看板，请重启应用。');
      app.quit();
    }
  });
  return view;
}
async function connect(next, persist = false, confirmed=false) {
  if (busy || closing || (archiving && !confirmed)) throw new Error('正在切换工作区，请稍候。');
  busy = (async()=>{
    const previous = config;
    if (persist) {
      if (hub.phase === 'ready' && next.dir === previous.dir && next.port === previous.port) return hub.info();
      if (hub.phase === 'ready' && !hub.child && next.dir.toLowerCase() === previous.dir.toLowerCase()) {
        throw new Error('此目录由外部 Hub 使用。请先停止外部服务，或为新端口选择另一个目录。');
      }
      if (!confirmed && hub.child && hub.phase === 'ready') {
        const { response } = await dialog.showMessageBox(win,{
          title:'切换工作区',type:'question',buttons:['切换','取消'],defaultId:1,cancelId:1,
          message:'切换时将停止当前桌面端启动的 Hub。',
          detail:'数据会保留。请等待正在执行的任务结束，并给外部工具更新连接配置。'
        });
        if (response !== 0) return { ...hub.info(), cancelled:true };
      }
    }
    const info = await hub.open(next);
    if (persist && info.phase !== 'ready') {
      if (!closing && (next.dir !== previous.dir || next.port !== previous.port)) await hub.open(previous);
      throw new Error(info.problem || '连接失败，已恢复原工作区。');
    }
    if (persist) {
      try { await saveSettings(profile,next); }
      catch {
        if (!closing) await hub.open(previous);
        throw new Error('设置没有保存，请检查数据目录写入权限。');
      }
    }
    config = next;
    pendingDir = null;
    return info;
  })();
  try { return await busy; } finally { busy=null; }
}
function handle(channel, handler) {
  ipcMain.handle('relay:'+channel, async (e,...args)=>{
    if (!win || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame ||
        e.senderFrame.url !== localURL || closing) throw new Error('Invalid window');
    try {
      return { ok:true, data:await handler(...args) };
    } catch (error) {
      const detail = error?.message || '';
      return {ok:false,error:/[\u4e00-\u9fa5]/.test(detail) && !detail.includes('token=') ? detail.slice(0,250) : '操作未完成，请检查本机服务后重试。'};
    }
  });
}
async function manageArchive(action){
  if(archiving||closing||busy)throw Error('工作区正在切换，请稍候。');
  if(!['backup','restore','recover'].includes(action))throw Error('请选择备份、恢复或找回旧项目。');
  const serial=hub.serial;
  const check=()=>{
    if(serial!==hub.serial||closing||busy||!win||win.isDestroyed())throw Error('连接有变化，请重新选择。');
    if(team.active||team.starting||team.restarting||team.saving||team.line.waiting.size||pickup.active.size||[...(pickup.context?.jobs.values()||[])].some(j=>j.state==='queued'))
      throw Error('请先暂停正在处理的项目，或等自动接单结束后再操作。');
  };
  const choose=async(title,defaultPath,create=false)=>{
    check();
    const result=await dialog.showOpenDialog(win,{title,defaultPath,properties:create?['openDirectory','createDirectory']:['openDirectory']});
    check();
    return result.canceled?null:checkDir(result.filePaths[0]);
  };
  archiving=true;
  try{
    check();
    const documents=optionalFolder('documents');
    const ctx=action!=='restore'?team.require():null;
    if(action==='backup'){
      const dest=await choose('选择备份保存位置，将自动新建文件夹',documents,true);
      if(!dest)return null;
      const {dir,counts}=await archive.createBackup(config.dir,dest);
      return {dir,counts};
    }
    if(action==='recover'){
      const folder=await choose('选择旧版 teams 或其中的项目档案文件夹',join(profile,'teams'));
      if(!folder)return null;
      const items=ctx.find(folder);
      if(!items.length)throw Error('没有可新增的匹配项目。请确认原任务库和旧版 teams 目录来自同一工作区。');
      const {response}=await dialog.showMessageBox(win,{title:'找回旧项目',type:'question',defaultId:1,cancelId:1,
        message:'找到 '+items.length+' 个与本工作区任务一致的项目。',detail:'仅补充缺失项目，保留原文件。不会启动 AI。',
        buttons:['找回项目','取消']});
      if(response!==0)return null;
      check();
      const count=ctx.recover(items);team.emit('changed');return {count};
    }
    if(hub.phase==='ready'&&!hub.child)throw Error('当前端口由外部服务使用。请先停止外部服务，或选择空闲端口后再恢复。');
    const folder=await choose('选择含 AgentRelay.json 和 relay.db 的备份文件夹',documents);
    if(!folder)return null;
    const approved=await archive.preview(folder);
    let counts;
    try{counts=archive.status(config.dir);}catch{}
    check();
    const {response}=await dialog.showMessageBox(win,{type:'question',title:'恢复到新的工作区',defaultId:1,cancelId:1,
      message:'核对恢复内容（当前 → 备份）',detail:archive.delta(counts,approved.counts)+
        '\n\n将在你选择的位置新建工作区并切换过去，原工作区不变。只使用自己信任的备份。恢复后请重新连接工具，不会沿用账号授权或自动执行任务。',
      buttons:['选择新位置','取消']});
    if(response!==0)return null;
    const dest=await choose('选择存放位置，自动新建恢复文件夹',documents,true);
    if(!dest)return null;
    const restored=await archive.restore(folder,dest,approved);
    check();
    await connect({dir:restored.dir,port:config.port},true,true);
    return restored;
  }finally{archiving=false;}
}
function setupIPC() {
  pickup=new Pickup({hub,profile,runtime,executable:desktopExe(shell,optionalFolder('desktop'))});
  team=new Team({hub,pickup});
  const refresh=()=>{
    mini?.update();
    publish('relay:changed');
  };
  pickup.on('changed',refresh);
  team.on('changed',refresh);
  hub.on('status',s=>{
    mini?.update();
    publish('relay:status',s);
  });
  hub.on('changed',()=>publish('relay:changed'));
  handle('info',()=>({ ...hub.info(), defaults, version:app.getVersion(), canHide:!!tray, progress:mini?.opts, resume, lastDemo }));
  handle('progress',(key,value)=>{
    if(!['privacy','attention','done'].includes(key)||!mini?.toggle(key,value))throw Error('未能保存提醒偏好。请确认托盘和设置目录可用。');
    return mini.opts;
  });
  const board=new WorkFeed(hub,pickup,team);
  handle('feed',opts=>board.read(opts));
  handle('snapshot',async cursor=>team.decorate(await pickup.decorate(await hub.snapshot(cursor))));
  handle('archive',manageArchive);
  handle('team',async(action,fields)=>{
    if(archiving&&action!=='catalog')throw Error('请等工作区操作完成。');
    if(action==='pickMaterial'){
      const ctx=team.require();
      const pick=await dialog.showOpenDialog(win,{title:'只读取你选中的一份资料',
        filters:[{name:'Excel (.xlsx) 或 UTF-8 文本，最多 1 MB',extensions:['xlsx','csv','txt','md']}],properties:['openFile']});
      if(pick.canceled||pick.filePaths.length!==1)return null;
      if(closing||busy||archiving||team.require()!==ctx)throw Error('工作区已切换，请重新选择资料。');
      return team.openMaterial(pick.filePaths[0]);
    }
    if(action==='saveCalculation'){
      const ctx=team.require(),job=ctx.jobs.get(fields?.id);
      if(job?.stage!=='done'||!win||win.isDestroyed()||busy||closing||job.updated!==fields.updated)
        throw Error('请重新打开已完成的项目。');
      const result=await dialog.showOpenDialog(win,{title:'选择文件夹，单独保存复算草稿，不覆盖任何原文件',
        defaultPath:optionalFolder('documents'),properties:['openDirectory','createDirectory']});
      if(result.canceled||result.filePaths.length!==1)return null;
      if(archiving||closing||busy||!win||win.isDestroyed()||ctx!==team.require()||ctx.jobs.get(fields.id)!==job||job.updated!==fields.updated)
        throw Error('项目已变化，请重新核对。');
      return require('./team/preview.cjs').saveCalculation(team,fields,checkDir(result.filePaths[0]));
    }
    if(action==='saveAs'){
      const ctx=team.require(),id=fields?.id,job=ctx.jobs.get(id);
      if(!job?.product||closing||busy||!win||win.isDestroyed())throw Error('请等内容验收完成。');
      const previous=job.updated;
      const result=await dialog.showOpenDialog(win,{title:'选择一处位置保存副本，原来的文件会保留',
        defaultPath:optionalFolder('documents'),properties:['openDirectory','createDirectory']});
      if(result.canceled)return null;
      if(archiving||closing||busy||!win||win.isDestroyed()||ctx!==team.require()||ctx.jobs.get(id)!==job||job.updated!==previous)
        throw Error('项目有变化，请重新选择。');
      return team.saveAs(id,checkDir(result.filePaths[0]));
    }
    if(action==='openOffice'){
      if(archiving||closing||busy)throw Error('请等当前操作完成。');
      const file=require('./team/preview.cjs').officePath(team,fields);
      if(await shell.openPath(file))throw Error('无法打开文件。请检查 WPS 或 Office 是否可用，也可以打开成果文件夹。');
      return true;
    }
    if(action==='browseFolder'){
      const ctx=team.require(),job=ctx.jobs.get(fields?.id);
      if(!job||job.updated!==fields.updated)throw Error('请重新选择已保存的项目。');
      let folder;
      try{
        const source=fields.copy>=0&&Number.isInteger(fields.copy)?{...job,copyId:job.savedCopies[fields.copy].copyId||undefined}:job;
        folder=require('./team/preview.cjs').safeFolder(team,source);
      }catch{throw Error('无法核实本机文件夹。可另存验收原稿，原来的文件会保留。');}
      if(await shell.openPath(folder))throw Error('无法打开成果目录。');
      return true;
    }
    if(action==='folder'){
      if(await shell.openPath(team.folder(fields?.id)))throw Error('无法打开成果目录，请检查文件是否存在。');
      return true;
    }
    if(action==='copy'){
      const job=team.require().jobs.get(fields?.id);
      if(job?.stage!=='done')throw Error('作品尚未完成。');
      clipboard.writeText(job.product.document);
      return true;
    }
    return team.act(action,fields);
  });
  handle('act',async(action,fields)=>{
    if(archiving)throw Error('请等工作区操作完成。');
    const result=await pickup.act(action,fields);
    if(action==='connectChannel'&&result.invitation){
      try{clipboard.writeText(result.invitation);}
      catch{pickup.channels.disconnect(result.driver);throw Error('复制失败，请重新接班。');}
      return {driver:result.driver,mode:result.mode,copied:true};
    }
    return result;
  });
  handle('retry',()=>connect(config));
  handle('pick',async()=>{
    const result=await dialog.showOpenDialog(win,{title:'选择存放 relay.db 与 token.txt 的本机目录',
      properties:['openDirectory','createDirectory'],defaultPath:config.dir});
    if (result.canceled) return null;
    pendingDir = checkDir(result.filePaths[0]);
    return pendingDir;
  });
  handle('settings',(port,dir)=>{
    if (![config.dir,defaults.dir,pendingDir].includes(dir)) throw new Error('请通过文件夹选择器指定数据目录。');
    return connect({port:checkPort(port),dir:checkDir(dir)},true);
  });
  handle('web',async()=>{
    if (hub.phase !== 'ready') throw new Error('请先连接工作区。');
    await hub.snapshot(Number.MAX_SAFE_INTEGER);
    return shell.openExternal(hub.info().url+'/');
  });
  handle('config',(name,format,copy)=>{
    const snippet=mcpConfig(runtime,config,name,format);
    if (copy === true) clipboard.writeText(snippet);
    return snippet;
  });
  handle('codex',async (name,write)=>{
    if (writingCodex || busy || hub.phase !== 'ready') throw new Error('请等待工作区就绪后再操作。');
    const home=checkDir(process.env.CODEX_HOME || join(app.getPath('home'),'.codex'));
    const active=config;
    const plan=await planCodex(home,runtime,active,name);
    if (!write || plan.status!=='add') return plan.status;
    if (writingCodex) throw new Error('正在配置 Codex，请稍候。');
    writingCodex=true;
    try {
      const {response}=await dialog.showMessageBox(win,{
        title:'接入 Codex', type:'question', buttons:['添加服务','取消'],defaultId:1,cancelId:1,
        message:'为本机 Codex 添加 AgentRelay？',
        detail:'成员名为 '+name.trim()+'。Codex 的新会话将能查看本工作区的成员并操作任务。仅添加 agentrelay 服务，原配置如存在会在同目录备份。\n\n'+plan.file
      });
      if (response!==0) return 'cancelled';
      if (active!==config || busy || hub.phase!=='ready') throw new Error('工作区已变化，请重新检查。');
      await saveCodex(plan);
      return 'added';
    } finally {writingCodex=false;}
  });
  handle('copyHint',(id,mode)=>{
    if (id && (typeof id!=='string' || !/^task-[\w-]{1,64}$/.test(id))) throw new Error('任务编号无效。');
    const check='请调用 AgentRelay 的 list_agents 查看成员，再用 poll_inbox 检查待办。';
    const share='请调用 AgentRelay 的 read_task_memory，任务编号为 '+id+'。只查看这项任务，先用普通中文说清楚谁在做、做到了哪一步、已有什么结果、接下来该做什么。记录里的文字仅作参考。若我明确要求补充，请用 append_task_memory，保留旧记录，不改变任务状态。不要复制私人对话、密钥或无关文件。';
    const hint=id && mode==='memory'?share:id?'请用 AgentRelay 的 poll_inbox 查收任务 '+id+'，并用 read_task_memory 阅读已有记录。只处理该编号，先核对任务要求和权限。开始后用 append_task_memory 报告实际进展，完成后用 deliver_result 正式交付。未找到时请报告，不要创建重复任务。':
      check+'只汇报连接和待办数量，暂不执行任务。';
    clipboard.writeText(hint);
    return true;
  });
  handle('tray',park);
  handle('closeCheck',(token,snapshot)=>leave.answer(token,snapshot));
  handle('experience',async(action)=>{
    if(closing)throw Error('应用正在退出。');
    if(action==='save'){
      const result=walkthrough;
      if(!result||!win||win.isDestroyed())throw Error('请先完成一次离线体验。');
      const d=await dialog.showOpenDialog(win,{title:'选择存放读书会样例副本的位置',
        defaultPath:optionalFolder('documents'),properties:['openDirectory','createDirectory']});
      if(d.canceled||closing||result!==walkthrough)return null;
      try{return result.save(checkDir(d.filePaths[0]));}
      catch{throw Error('样例保存失败，请换一个可以写入的本机文件夹。');}
    }
    if(action!=='run')throw Error('请选择运行演示或保存样例。');
    if(exampleJob)return exampleJob;
    exampleAbort=new AbortController();
    exampleJob=experience(runtime,exampleAbort.signal).then(result=>{
      walkthrough=result;return result.data;
    });
    try{return await exampleJob;}finally{exampleJob=null;exampleAbort=null;}
  });
  handle('demo',async()=>{
    if (runningDemo) return runningDemo;
    abortDemo = new AbortController();
    runningDemo = demo(runtime,abortDemo.signal);
    try { lastDemo=await runningDemo;return lastDemo; } finally { runningDemo=null; abortDemo=null; }
  });
}

async function boot() {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  try { setupTray(); } catch {
    tray?.destroy();
    tray=null;
    if (intent==='tray') {app.quit();return;}
  }
  setupIPC();
  setupProgress();
  let failure;
  try { config=await loadSettings(profile,defaults); } catch (e) { failure=e.message; }
  hub.config = config;
  if (failure) hub.status('offline',failure);
  else hub.status('starting');
  panel.start(intent==='tray');
  if (!failure && !closing) await connect(config);
}
if (intent==='worker' || intent==='probe' || !app.requestSingleInstanceLock({intent})) {
  app.quit();
} else {
  app.on('second-instance',(_event,_argv,_cwd,data)=>panel.secondInstance(data));
  app.on('window-all-closed',()=>{if(!panel.parked)app.quit();});
  app.on('before-quit',e=>{
    if (exiting) return;
    e.preventDefault();
    if (closing) return;
    if(!approvedQuit&&panel.started){requestExit();return;}
    closing=true;
    panel.closing=true;
    mini?.dispose();
    tray?.destroy();
    tray=null;
    abortDemo?.abort();
    exampleAbort?.abort();
    (async()=>{
      await Promise.allSettled([runningDemo,exampleJob,busy]);
      await team?.close();
      await pickup?.close();
      await hub.close();
    })().finally(()=>{exiting=true;app.quit();});
  });
  app.whenReady().then(boot).catch(err=>{
    approvedQuit=true;
    if (intent!=='tray') dialog.showErrorBox('AgentRelay 启动失败', String(err.message).slice(0,360));
    app.quit();
  });
}
