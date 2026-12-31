'use strict';
const fs=require('node:fs');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');
const {providers}=require('./roster.cjs');
const {attention}=require('./workspace.cjs');
const defaults={attention:false,single:true,privacy:true,bubble:false,waiting:false,failed:false,done:false};
function preferences(value){
  return Object.fromEntries(Object.keys(defaults).map(k=>[k,typeof value?.[k]==='boolean'?value[k]:defaults[k]]));
}
function readPrefs(file){
  try{if(fs.lstatSync(file).size<=2048)return preferences(JSON.parse(fs.readFileSync(file,'utf8')));}catch{}
  return preferences();
}
function savePrefs(file,value){
  const staging=file+'.'+randomUUID()+'.tmp';
  try{
    fs.writeFileSync(staging,JSON.stringify(preferences(value)),{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(staging,file);
  }catch{try{fs.unlinkSync(staging);}catch{}throw Error('设置没有保存，请检查工作区权限。');}
}
const provider=id=>Object.hasOwn(providers,id)?providers[id].name:'AI';
const safe=text=>String(text||'').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,105);
const state=j=>j.stage||({delivered:'done',running:'working'}[j.state]||j.state);
const labels={waiting:'等你补充',failed:'需要关注',paused:'已暂停',done:'已完成',merging:'正在整合',
  queued:'在排队',reviewing:'正在检查',final:'最后检查',exporting:'正在保存',working:'正在处理',planning:'安排分工'};
const notice={attention:'有项目需要你处理。请在看板查看原因。',connection:'连接已中断，工作已暂停。',waiting:'有问题等你补充。',failed:'有工作未完成，请检查。',done:'有新的成果可以查看。'};
// A new workspace or a restart is a baseline. There is no replay of old alerts.
class Changes{
  constructor(){this.last=new Map();this.blocks=new Map();}
  next(key,jobs,opts){
    const fresh=new Map(),hits=new Set(),same=!!key&&key===this.key;
    if(!same)this.blocks.clear();
    for(const j of jobs){
      const stage=state(j),previous=this.last.get(j.id);
      fresh.set(j.id,stage);
      const reason=j.stage?attention(j):['waiting','failed'].includes(stage)?stage:'';
      const block=reason&&reason!=='parked';
      // An unsuccessful retry may briefly go through 'working'. Only a new
      // question, new completed work or a different cause earns another alert.
      const signature=block?[reason,j.question?.id,j.turns?.filter(t=>t.state==='completed').length,j.steps?.filter(s=>s.phase==='verified').length].join('|'):'';
      const changed=signature!==this.blocks.get(j.id);
      if(signature)this.blocks.set(j.id,signature);
      if(stage==='done')this.blocks.delete(j.id);
      if(!same||!previous)continue;
      if(opts.attention&&block){if(changed)hits.add('attention');}
      else if(previous!==stage&&Object.hasOwn(notice,stage)&&opts[stage])hits.add(stage);
    }
    for(const id of this.blocks.keys())if(!fresh.has(id))this.blocks.delete(id);
    this.key=key;this.last=fresh;
    return [...hits];
  }
}
function visible({team,pickup,hub}){
  if(hub.phase!=='ready')return [];
  return [...(team.ctx?.jobs.values()||[]),...(pickup.context?.jobs.values()||[])]
    .filter(j=>!j.archived&&Object.hasOwn(labels,state(j))&&attention(j)!=='parked');
}
function status(jobs,privacy,ready=true){
  const counts={working:0,attention:0,queued:0,done:0};
  let rank=99,pick;
  for(const j of jobs){
    const stage=state(j);
    if(attention(j)==='parked'||stage==='ended')continue;
    const kind=['waiting','failed','paused'].includes(stage)?'attention':stage==='done'?'done':stage==='queued'?'queued':'working';
    counts[kind]++;
    const pos={waiting:1,failed:3,paused:4,queued:5,done:6}[stage]||2;
    if(pos<rank||pos===rank&&String(j.updated||'')>String(pick.updated||'')){rank=pos;pick=j;}
  }
  const base={ready,privacy,counts,stage:ready&&pick?state(pick):ready?'idle':'offline'};
  if(!ready||!pick||privacy)return base;
  const j=pick,stage=state(j),isProject=!!j.stage;
  const title=safe(isProject?j.currentTitle||j.plan?.title||j.brief:provider(j.driver)+' 接收的任务');
  const work=(j.steps||[]).flatMap((s,i)=>['running','reviewing'].includes(s.phase)?
    [provider(s.phase==='reviewing'?j.leader:s.owner)+' · '+(s.phase==='reviewing'?'检查':'')+safe(j.plan?.units?.[i]?.title)]:[]);
  if(!work.length)work.push(provider(stage==='final'?j.reviewer||j.leader:j.leader||j.driver)+' · '+
    (stage==='merging'&&j.mode==='direct'?'直接做':labels[stage]));
  return {...base,reason:attention(j),focus:{id:j.id,title,work:work.slice(0,2),project:isProject,
    message:safe(j.question?.text||j.questions?.[0]?.text||j.message||(isProject?'':stage==='done'?'请到任务看板验收。':'可在任务看板查看。')),
    files:stage==='done'&&isProject?j.product?.files?.length||0:0,
    approved:j.steps?.filter(s=>s.phase==='verified').length||0,total:j.steps?.length||0}};
}
function placement(area,anchor,width,height,ball=false){
  const fit=(value,base,end)=>Math.max(base+8,Math.min(value,base+end-8));
  const x=ball?area.x+area.width-width-14:anchor.x+Math.floor(anchor.width/2)-Math.floor(width/2);
  const y=ball?area.y+Math.round(area.height*.62):anchor.y-area.y>area.height/2?anchor.y-height-10:anchor.y+anchor.height+10;
  return {x:fit(x,area.x,area.width-width),y:fit(y,area.y,area.height-height)};
}
// Changes only update an existing renderer or a generic notification. They
// never create, reveal, move or focus a window.
class Mini{
  constructor({electron,profile,icon,tray,live,open,quit}){
    Object.assign(this,{electron,icon,tray,live,open,quit});
    this.file=join(profile,'progress.json');this.opts=readPrefs(this.file);
    this.changes=new Changes();this.views=new Map();this.alerts=new Set();
    this.page=join(__dirname,'..','ui','mini.html');
    this.url=pathToFileURL(this.page).href;
  }
  start(){
    const {ipcMain}=this.electron;
    ipcMain.handle('mini:use',async(e,action,id)=>{
      const view=[...this.views.keys()].find(v=>!v.isDestroyed()&&v.webContents===e.sender);
      if(!view||this.closed||e.senderFrame!==view.webContents.mainFrame||e.senderFrame.url!==this.url)return null;
      const mode=this.views.get(view),card=mode==='card';
      if(action==='read')return this.data(mode);
      if(action==='close'&&card)this.hide();
      else if(action==='card'&&!card)this.card(view.getBounds());
      else if(action==='privacy'&&card)return this.toggle('privacy',!this.opts.privacy);
      else if(action==='main'&&card)this.go();
      else if(action==='project'&&card){
        const focus=this.data('card').focus;
        if(focus?.id!==id||!focus)return false;
        this.go(focus.project?'team':'tasks',focus.project?id:undefined);
      }else if(action==='folder'&&card){
        const focus=this.data('card').focus;
        if(!focus?.files||focus.id!==id)return false;
        try{
          const folder=this.live().team.folder(id);
          if(await this.electron.shell.openPath(folder))return false;
        }catch{return false;}
        this.hide();
      }else if(action==='stop'&&!card)return this.toggle('bubble',false);
      else if(action!=='close')return false;
      return true;
    });
    this.tray.on('click',()=>{
      this.debounce();
      if(this.opts.single)this.delay=setTimeout(()=>{if(!this.closed)this.card();},360);
    });
    this.tray.on('double-click',()=>this.go());
    this.tray.on('right-click',()=>this.debounce());
    this.menu();if(this.opts.bubble)this.ball();
  }
  debounce(){clearTimeout(this.delay);}
  hide(){this.debounce();const v=this.cardView;if(v&&!v.isDestroyed()){this.cardView=null;v.destroy();}}
  go(page,id){this.hide();this.open(page,id);}
  toggle(key,enabled){
    if(!Object.hasOwn(defaults,key)||typeof enabled!=='boolean')return false;
    const next={...this.opts,[key]:enabled};
    try{savePrefs(this.file,next);}catch{this.menu();return false;}
    this.opts=next;this.onPrefs?.(next);
    if(key==='bubble'){
      if(enabled)this.ball();else this.ballView?.destroy();
    }
    this.menu();this.update();return true;
  }
  menu(){
    const check=(label,key)=>({label,type:'checkbox',checked:this.opts[key],click:c=>this.toggle(key,c.checked)});
    this.tray.setContextMenu(this.electron.Menu.buildFromTemplate([
      {label:'显示 AgentRelay',click:()=>this.go()},
      {label:'打开进度卡',click:()=>this.card()},
      check('单击托盘图标打开进度卡','single'),
      check('悬浮球','bubble'),
      check('隐私模式 · 只显示状态','privacy'),
      {label:'提醒我',submenu:[check('需要我处理时提醒','attention'),check('需要我补充时','waiting'),check('处理失败时','failed'),check('完成时','done')]},
      {type:'separator'},
      {label:'工作区设置',click:()=>this.go('settings')},
      {label:'退出 AgentRelay',click:()=>this.quit()}
    ]));
  }
  data(mode){
    const current=this.live();
    return {mode,...status(visible(current),mode==='ball'||this.opts.privacy,current.hub.phase==='ready')};
  }
  update(){
    if(this.closed)return;
    const current=this.live(),jobs=visible(current);
    const changed=this.changes.next(current.hub.phase==='ready'?current.team.ctx:null,jobs,this.opts);
    const readyNow=current.hub.phase==='ready';
    if(!readyNow&&this.wasWorking&&this.opts.attention)this.signal('connection');
    this.wasWorking=readyNow&&jobs.some(j=>['planning','working','merging','reviewing','final','exporting','queued'].includes(state(j)));
    for(const key of changed)this.signal(key);
    const {counts:c,ready}=status(jobs,true,current.hub.phase==='ready');
    const title=ready?[c.working&&c.working+' 项处理中',c.attention&&c.attention+' 项等你查看',c.queued&&c.queued+' 项排队',c.done&&c.done+' 项完成'].filter(Boolean).join('，')||'本机服务已连接':'本机服务未连接';
    this.tray.setToolTip('AgentRelay · '+title);
    for(const [view,mode] of this.views){
      if(!view.isDestroyed()&&!view.webContents.isDestroyed())view.webContents.send('mini:status',this.data(mode));
    }
  }
  signal(key){
    const {Notification}=this.electron;
    if(!Notification?.isSupported()||this.alerts.size>=3)return;
    try{
      const item=new Notification({title:'AgentRelay',body:notice[key],silent:true,icon:this.icon});
      this.alerts.add(item);
      const done=()=>this.alerts.delete(item);
      item.once('click',()=>{if(!this.closed)this.card();});
      item.once('close',done);item.once('failed',done);item.show();
      setTimeout(done,45000).unref();
    }catch{}
  }
  card(anchor){
    if(this.closed)return;
    this.debounce();
    if(this.cardView&&!this.cardView.isDestroyed()){this.hide();return;}
    this.create('card',anchor);
  }
  ball(){if(!this.closed&&!this.ballView)this.create('ball');}
  create(mode,origin){
    const {BrowserWindow,screen,app}=this.electron;
    const ball=mode==='ball';
    const bound=origin||this.tray.getBounds();
    const area=screen.getDisplayMatching(bound).workArea;
    const width=ball?74:350,height=ball?74:390;
    const view=new BrowserWindow({
      ...placement(area,bound,width,height,ball),width,height,frame:false,skipTaskbar:true,resizable:false,
      maximizable:false,minimizable:false,fullscreenable:false,show:false,alwaysOnTop:true,transparent:true,
      focusable:!ball,backgroundColor:'#00000000',title:'AgentRelay · 进度',icon:this.icon,
      webPreferences:{preload:join(__dirname,'..','ui','mini-preload.js'),sandbox:true,contextIsolation:true,
        nodeIntegration:false,webSecurity:true,webviewTag:false,devTools:!app.isPackaged,spellcheck:false}
    });
    if(ball)this.ballView=view;else this.cardView=view;
    this.views.set(view,mode);
    const web=view.webContents;
    web.setWindowOpenHandler(()=>({action:'deny'}));
    for(const event of ['will-navigate','will-attach-webview'])web.on(event,e=>e.preventDefault());
    web.on('before-input-event',(e,input)=>{
      if(!ball&&input.type==='keyDown'&&input.key==='Escape')this.hide();
    });
    if(!ball)view.once('blur',()=>{if(view===this.cardView)this.hide();});
    view.once('closed',()=>{
      if(view===this.ballView)this.ballView=null;
      if(view===this.cardView)this.cardView=null;
      this.views.delete(view);
    });
    view.once('ready-to-show',()=>{
      if(!this.closed&&!view.isDestroyed()&&this.views.has(view)){
        web.send('mini:status',this.data(mode));
        if(ball)view.showInactive();else view.show();
      }
    });
    view.loadFile(this.page).catch(()=>{if(!view.isDestroyed())view.destroy();});
  }
  dispose(){
    this.closed=true;this.cardView=null;this.debounce();this.electron.ipcMain.removeHandler('mini:use');
    for(const v of [...this.views.keys()])if(!v.isDestroyed())v.destroy();
    for(const alert of this.alerts)alert.close();
    this.alerts.clear();
  }
}
module.exports={Mini,preferences,Changes,status,placement,visible};
