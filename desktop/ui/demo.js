'use strict';
// A playback is a frozen list, separate from the live workspace. Each frame
// is reconstructed from events up to that step, never from the final state.
function diagram(planner='Planner', builder='Builder', topic='math.js', conflict=false) {
  return '<div class="diagram'+(conflict?' collision':'')+'">'+
    '<div><span class="orb">'+icon('branch',22)+'</span><b>'+esc(planner)+'</b></div>'+
    '<i>'+icon('arrow',17)+'</i><div><span class="orb">'+icon(conflict?'alert':'files',24)+'</span><b>'+esc(topic)+'</b></div>'+
    '<i>'+icon('arrow',17)+'</i><div><span class="orb">'+icon('code',23)+'</span><b>'+esc(builder)+'</b></div></div>';
}
class Player {
  constructor(data, example) {
    this.events = data.events.slice();
    this.example = example;
    this.names = nameMap(data.agents);
    this.index = 0;
    this.speed = 1;
  }
  mount() {
    const hasConflict=this.events.some(e=>e.type==='claim.conflict');
    $('body').innerHTML=title(this.example?'协作演示':'历史回放',this.example
      ? '两个模拟客户端通过真实 MCP 完成交接。演示使用临时数据库，不会改写项目文件。'
      : '按时间顺序查看本次打开时的工作区记录。回放只读，不会重新执行任务。',
    this.example ? button('sample-back','返回分工体验','back')+button('run','重新运行','refresh') : jump('events','返回事件列表','back',''))+
      '<div class="replay"><section class="panel player">'+
      '<div id="scene"></div><div class="transport">'+
      '<input id="scrub" type="range" min="1" max="'+this.events.length+'" value="1" aria-label="回放进度">'+
      '<div class="between"><div class="buttons">'+
        '<button type="button" id="prev" data-act="prev" class="btn icon" aria-label="上一步">'+icon('prev')+'</button>'+
        '<button type="button" id="play" data-act="play" class="btn primary"></button>'+
        '<button type="button" id="next" data-act="next" class="btn icon" aria-label="下一步">'+icon('next')+'</button>'+
        '<select id="speed" aria-label="播放倍速">'+[0.5,1,2,4].map(n=>'<option value="'+n+'"'+(this.speed===n?' selected':'')+'>'+n+'×</option>').join('')+'</select>'+
      '</div>'+button('conflict','跳到冲突','alert','link warm','',!hasConflict)+'</div></div></section>'+
      '<section class="panel stepper">'+cap('事件序列','',this.events.length)+'<div id="steps"></div></section></div>'+
      '<div class="footnote">'+icon('shield',16)+(this.example
        ? '演示结果已核对　·　交付已验收　·　冲突已触发　·　文件占用已释放'
        : '每步展示当时写入的事件。你可以拖动进度条，或点击右侧记录定位。')+'</div>';
    $('scrub').oninput=e=>this.seek(Number(e.target.value)-1);
    $('speed').onchange=e=>{
      this.speed=Number(e.target.value);
      if (this.timer) {this.stop();this.play();}
    };
    this.listStart=-1;
    this.paint();
  }
  paint() {
    const i=this.index, e=this.events[i], [label,ico,tone]=labelFor(e);
    const last=i===this.events.length-1;
    if (last) this.stop();
    const p=e.payload;
    let diagramHTML='';
    if (this.example) {
      let status='', holder='';
      for (const ev of this.events.slice(0,i+1)) {
        const v=ev.payload;
        if (ev.type.startsWith('task.')) status=v.status;
        if (list(v.paths).includes('src/utils/math.js')) {
          if (ev.type==='claim.acquired') holder=this.names.get(v.agent_id);
          if (ev.type==='claim.released') holder='';
        }
      }
      diagramHTML=diagram('Planner','Builder','math.js',e.type==='claim.conflict')+
        '<div class="stage-facts"><span>任务 '+(status ? badge(status) : pill('尚未派发'))+'</span><span>math.js '+
        pill(holder ? holder+' 占用':'可用',holder?'gold':'green')+'</span></div>';
    } else {
      const extra=p.result?.verification || p.description || p.deliverable;
      const conflict=p.conflicts?.[0];
      const who=id=>this.names.get(id) || id || '—';
      let context='';
      if (conflict) {
        context=diagram(who(conflict.held_by),who(p.agent_id),conflict.path.split('/').at(-1),true);
      } else if (e.type.startsWith('task.')) {
        context=diagram(who(p.from_agent),who(p.to_agent),statusLabels[p.status]?.[0] || '任务');
      } else {
        context=field('成员',p.name || who(p.agent_id))+field('工具',p.harness);
      }
      diagramHTML='<div class="stepinfo">'+context+field('事件编号','#'+e.id+'  ·  '+e.type,true)+
        field('任务',e.type.startsWith('task.') ? p.id : p.task_id,true)+
        field('补充信息',extra)+filesList(p.result?.changed_files || p.files || p.paths)+'</div>';
    }
    $('scene').innerHTML='<div class="stage '+(tone==='red'?'warning':'')+'"><div class="between">'+
      '<span class="number">步骤 '+String(i+1).padStart(2,'0')+' <span>/ '+this.events.length+'</span></span>'+
      time(e.ts,'long')+'</div>'+diagramHTML+'</div>'+
      '<div class="moment"><div class="row">'+square(ico,tone,21)+'<h2>'+esc(label)+'</h2></div>'+
      '<p>'+esc(describe(e,this.names))+'</p>'+(e.type==='claim.conflict'
        ? '<small>另一位成员已声明占用。协调释放后再申请，避免同时修改。</small>':'')+'</div>';
    $('scrub').value=i+1;
    $('prev').disabled=i===0;
    $('next').disabled=last;
    $('play').innerHTML=this.timer ? icon('pause',16)+'暂停' : icon('play',16)+(last?'重播':'播放');
    const box=$('steps'), start=Math.floor(i/1000)*1000;
    if (this.listStart!==start) {
      this.listStart=start;
      box.innerHTML=this.events.slice(start,start+1000).map((item,k)=>{
        const j=start+k,[name,symbol,color]=labelFor(item);
        return '<button type="button" data-act="step" data-value="'+j+'" class="step">'+
          '<span class="number">'+String(j+1).padStart(2,'0')+'</span><span class="'+color+'">'+icon(symbol,15)+'</span>'+
          '<b>'+esc(name)+'</b>'+time(item.ts,'time')+'</button>';
      }).join('');
    }
    const old=box.querySelector('.selected'), selected=box.children[i-start];
    old?.classList.remove('selected');
    old?.removeAttribute('aria-current');
    selected.classList.add('selected');
    selected.setAttribute('aria-current','step');
    box.scrollTop=selected.offsetTop-box.clientHeight/2+selected.offsetHeight/2;
  }
  stop() { clearInterval(this.timer); this.timer=null; }
  seek(i) {
    this.stop();
    this.index=Math.max(0,Math.min(i,this.events.length-1));
    this.paint();
  }
  play() {
    if (this.timer) return this.seek(this.index);
    if (this.index>=this.events.length-1) this.index=0;
    this.timer=setInterval(()=>{ this.index++;this.paint(); },1700/this.speed);
    this.paint();
  }
  conflict() {
    let i=this.events.findIndex((e,k)=>k>this.index && e.type==='claim.conflict');
    if (i<0) i=this.events.findIndex(e=>e.type==='claim.conflict');
    if (i>=0) this.seek(i);
  }
}
