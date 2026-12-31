'use strict';
// Short-lived rendezvous for a personal client that cannot start chats by API.
// No new Hub endpoint, durable queue, port, public task event or stored code.
const net=require('node:net');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createHmac,randomBytes,randomUUID}=require('node:crypto');
const targets=['qwenwork','dsh'];
const member=randomUUID();
const done={done:true,next:'本次接班已结束，请停止调用。'};
function address(token,driver,code){
  if(!token||!targets.includes(driver)||!(/^[a-f0-9]{20}$/).test(code))throw Error('shift-offline');
  const key=purpose=>createHmac('sha256',token).update([purpose,driver,code].join('/')).digest('hex');
  const name='agentrelay-'+key('path').slice(0,32);
  return {pipe:process.platform==='win32'?'\\\\.\\pipe\\'+name:join(tmpdir(),name+'.sock'),proof:key('auth')};
}
function receive(socket,callback){
  let buffer='';
  socket.setEncoding('utf8');
  function read(s){
    buffer+=s;
    if(buffer.length>650000){socket.destroy();return;}
    const end=buffer.indexOf('\n');
    if(end===-1)return;
    socket.off('data',read);
    try{callback(JSON.parse(buffer.slice(0,end)));}catch{socket.destroy();}
  }
  socket.on('data',read);
}
function exchange({token,driver,code,receipt,answer,signal}){
  return new Promise((resolve,reject)=>{
    const {pipe,proof}=address(token,driver,code);
    const fail=()=>reject(Error('接班已结束或工作区不匹配。请停止调用，回到 AgentRelay 检查连接。'));
    if(signal?.aborted)return fail();
    const socket=net.createConnection(pipe);
    const stop=()=>socket.destroy();
    signal?.addEventListener('abort',stop,{once:true});
    socket.setTimeout(30000,stop);
    socket.on('error',fail);
    socket.once('close',()=>{signal?.removeEventListener('abort',stop);fail();});
    receive(socket,value=>{resolve(value);socket.end();});
    socket.once('connect',()=>socket.write(JSON.stringify({proof,member,receipt,answer})+'\n'));
  });
}
class Shift{
  constructor({token,driver,changed,wait=22000,ttl=1800000}){
    this.code=randomBytes(10).toString('hex');
    Object.assign(this,address(token,driver,this.code),{driver,changed,wait,ttl});
    this.id='chat-'+randomUUID();
    this.expires=Date.now()+120000;
    this.calls=0;this.idle=0;this.ended=false;this.tasks=new Set();
    this.clients=new Set();
  }
  async listen(){
    const server=this.server=net.createServer(socket=>{
      this.clients.add(socket);
      socket.setTimeout(27000,()=>socket.destroy());
      socket.on('error',()=>socket.destroy());
      socket.once('close',()=>{
        this.clients.delete(socket);
        if(this.waiter===socket){this.waiter=null;clearTimeout(this.idleTimer);}
      });
      receive(socket,input=>this.contact(socket,input));
    });
    server.maxConnections=5;
    await new Promise((resolve,reject)=>{
      const fail=()=>reject(Error('shift-offline'));
      server.once('error',fail);
      server.listen(this.pipe,()=>{server.off('error',fail);server.on('error',()=>this.close());resolve();});
    });
    this.watch=setInterval(()=>{if(Date.now()>this.deadline())this.close();},1000);
    this.watch.unref?.();server.unref();
  }
  deadline(){return this.member&&!this.pending?Math.min(this.expires,this.last+50000):this.expires;}
  get ready(){return !this.ended&&!!this.member&&Date.now()<this.deadline();}
  contact(socket,input){
    const {proof,member,receipt,answer}=input||{};
    if(this.ended||Date.now()>=this.deadline()||proof!==this.proof||typeof member!=='string'||
      !/^[0-9a-f-]{36}$/.test(member)||(this.member&&this.member!==member)||this.waiter)return socket.end(JSON.stringify(done)+'\n');
    if(receipt!==undefined||answer!==undefined){
      const current=this.pending;
      if(!current?.sent||current.receipt!==receipt||!answer||typeof answer!=='string'||answer.length>360000)
        return socket.end(JSON.stringify(done)+'\n');
      if(answer.includes(this.code)){
        socket.end(JSON.stringify(done)+'\n');this.close();return;
      }
      this.pending=null;
      current.signal.removeEventListener('abort',current.stop);
      current.resolve(answer);
    }else if(this.pending?.sent)return socket.end(JSON.stringify(done)+'\n');
    const joining=!this.member;
    this.last=Date.now();
    if(joining){this.member=member;this.expires=this.last+this.ttl;}
    this.waiter=socket;
    this.idleTimer=setTimeout(()=>{
      if(++this.idle>=(this.project?12:5))return this.close();
      this.respond({idle:true,next:'尚无新任务。用相同 code 再调用 relay_shift，省略 receipt 和 answer。'});
    },this.wait);
    if(joining)this.changed();
    if(this.calls>=40){this.respond(done);return;}
    this.flush();
  }
  respond(data){
    const socket=this.waiter;
    if(!socket)return;
    clearTimeout(this.idleTimer);
    this.waiter=null;
    if(!socket.destroyed)socket.end(JSON.stringify(data)+'\n');
  }
  flush(){
    if(!this.waiter||this.waiter.destroyed||!this.pending||this.pending.sent)return;
    const pending=this.pending;
    try{pending.beforeSend?.();}
    catch(error){
      pending.signal.removeEventListener('abort',pending.stop);
      this.pending=null;
      pending.reject(error);
      return;
    }
    this.idle=0;this.pending.sent=true;this.calls++;
    this.pending.markSent?.();
    const {prompt,role,receipt}=this.pending;
    this.respond({role,receipt,prompt,next:'按 prompt 的格式，将完整结果作为 answer，用同一 code 和这里的 receipt 调用 relay_shift。不要调用其他工具。'});
  }
  allows(project,taskId){
    if(this.calls>=40)throw Error('channel-limit');
    if((this.project&&project!==this.project)||(this.tasks.size&&(project||(!this.tasks.has(taskId)&&this.tasks.size>=3))))
      throw Error('shift-scope');
  }
  send({prompt,role='worker',signal,opened,sent:markSent,beforeSend,project,task}){
    signal.throwIfAborted();
    if(!this.ready||this.pending)throw Error('shift-offline');
    this.allows(project,task.id);
    if(project)this.project=project;else this.tasks.add(task.id);
    opened({session:this.id,model:(this.driver==='dsh'?'DeepSeek Harness':'千问办公')+' · 聊天接班'});
    return new Promise((resolve,reject)=>{
      const stop=()=>this.close();
      this.pending={receipt:randomUUID(),prompt,role,resolve,reject,signal,stop,markSent,beforeSend};
      signal.addEventListener('abort',stop,{once:true});
      this.flush();
    });
  }
  close(){
    if(this.ended)return;
    this.ended=true;
    clearInterval(this.watch);clearTimeout(this.idleTimer);
    this.respond(done);
    this.server?.close();
    for(const socket of this.clients)if(!socket.writableEnded)socket.destroy();
    if(this.pending){
      this.pending.signal.removeEventListener('abort',this.pending.stop);
      this.pending.reject(Error('shift-offline'));this.pending=null;
    }
    this.changed();
  }
}
module.exports={Shift,targets,exchange};
