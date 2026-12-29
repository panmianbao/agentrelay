'use strict';
// Short, anonymized extracts of a previous synthetic case. These are never
// counted as calls in the offline exercise or as activity in the user's Hub.
const SampleView=(()=>{
  const record=[
    [13,"10:56:09","核算 · 验收通过","对照原始要求，交付列出的三组读者依次为8、6、5人，另预留2个座位，均与原文一致。原文未列志愿者，未额外计入。独立复算：读者人数＝8＋6＋5＝19人；总座位＝19＋2＝21个，符合验收值。"],
    [24,"10:57:16","变更要求","报名有变，新增 3 位志愿者，他们也要入座。原三组人数及 2 个预留位不变，总座位调整为 24 席，之前的合计已作废。"],
    [32,"10:58:06","核算 · 验收通过","按原始分工和变更记录24复核：三组读者8＋6＋5＝19人，另有3位志愿者，入座人数19＋3＝22人；预留2席不计入人数，总座位＝22＋2＝24席，符合验收值。交付明细和通知用语一致，算式齐全，未沿用作废合计。"],
    [39,"10:58:40","写通知和明细 · 退回修改","在 seats.csv 草稿的「第三组,5」与「预留,2」之间补一行「志愿者,3」。保留表头「类别,数量」和末行「总座位,24」，复核五项明细之和为8＋6＋5＋3＋2＝24席，与通知一致。"],
    [44,"10:59:13","写通知和明细 · 验收通过","依据变更记录24及已验收的前序核算，复核了沿用的 notice.html 完整草稿和本轮修订的 seats.csv。通知有中文标题，写明周六 15:00 在二楼阅览室举行，无外部资源引用。"],
    [47,"10:59:53","整个项目 · 验收通过","按变更记录24验收通过。两项均由 Codex 执行：第一项独立核算，事件31提交、32通过；第二项在事件34才分派，事件38首交、39因漏列志愿者退回、43补列后再交、44通过。"]
  ];
  const sections=['体验自动分工','真实模型记录','进阶 · 文件冲突'];
  let tab=0,index=0,data,running=false,timer,error='',destination='';
  const stop=()=>{clearTimeout(timer);timer=null;};
  const together=[
    [13,"13:20:22","OpenCode · 算出 19 名读者","只读获准分享的名单片段，把三组人数和计算过程写入共享记录。8 + 6 + 5 = 19 人。"],
    [14,"13:20:37","Codex · 核对名单","读者小计通过。第二项可以沿用这个结果，另加 2 席备用。"],
    [23,"13:21:38","Codex · 首次交付 21 席","整理好第一版入场通知和座位表，等候最后检查。"],
    [25,"13:21:38","需求有变 · 加 3 位志愿者","验收程序在这里模拟用户补充要求。三组名单和备用席都不变，志愿者单列。"],
    [26,"13:21:56","退回整合结果 · 只重做通知","保留第一项核算。Codex 重做第二项，在第 33 条通过复核，第 35 条重新交付网页和表格。"],
    [36,"13:23:28","Codex · 验收通过 24 席","19 位读者、2 个备用席、3 位志愿者，最终合计 24 席。第 37 条记录保存了交付凭据。"]
  ];
  let comparison=false;
  function recorded(){
    const select='<div class="sample-tabs cases" role="group" aria-label="选择实测记录">'+
      ['双工具 · 需求有变','单工具 · 检查出漏项'].map((s,i)=>'<button type="button" data-act="sample-case" data-value="'+i+
        '" aria-pressed="'+(comparison===!!i)+'">'+s+'</button>').join('')+'</div>';
    if(comparison)return select+prerecorded();
    return select+'<section class="panel replay-case"><div class="between"><h2>只多 3 位志愿者，需要从头再做吗？</h2>'+
      pill('真实模型 · 预录摘选','blue')+'</div>'+
      '<p>OpenCode 只算了一次名单。Codex 沿用 19 名读者的结果，更新通知和座位表。</p>'+
      '<div class="case-counts"><div><small>首次交付</small><strong>21 席</strong><span>19 名读者 ＋ 2 席备用</span></div>'+
      '<div><small>补充要求后</small><strong>24 席</strong><span>原有 21 席 ＋ 3 位志愿者</span></div></div>'+
      '<details class="sample-preview case-delta"><summary>对照两版座位表</summary>'+
      '<table aria-label="座位表前后对照"><thead><tr><th scope="col">类别</th><th scope="col">首次交付</th><th scope="col">重新交付</th></tr></thead><tbody>'+
      [['一组',8,8],['二组',6,6],['三组',5,5],['备用席',2,2],['志愿者','未要求',3],['总座数',21,24]].map(([label,a,b])=>
        '<tr><th scope="row">'+label+'</th><td>'+a+'</td><td>'+b+'</td></tr>').join('')+'</tbody></table></details>'+
      '<small>2026-12-28 · v0.9.0 双工具实测 · 以下按 37 条记录整理，时间为北京时间。这里只读回放，不会启动模型。</small>'+
      '<ol>'+together.map(([id,at,what,text])=>'<li'+([25,26].includes(id)?' class="caught"':'')+'><div><b>事件 '+id+'　'+esc(what)+'</b><small>'+esc(at)+'</small></div>'+
        '<p>'+esc(text)+'</p></li>').join('')+'</ol>'+
      '<small>这是虚构活动的真实演练。Codex 使用 gpt-6.3-astra，OpenCode 在当次授权下使用 DeepSeek Flash。应用里的 OpenCode 自动分工仍只用指定免费模型。</small></section>';
  }
  function prerecorded(){
    return '<section class="panel replay-case"><div class="between"><h2>临时多了 3 位志愿者，通知和明细都改对了吗？</h2>'+
      pill('真实模型 · 预录摘选','blue')+'</div>'+
      '<p>原来需要 21 席。增加 3 人后，合计改成了 24 席，但表格漏了一行。第 39 条记录里，复核人把它退回了。</p>'+
      '<small>2026-12-28 的 v0.7.1 验收样例 · Codex（gpt-6.3-astra） · 同一工具的 15 轮分工与复核。这里只读历史记录，不会启动模型。</small>'+
      '<ol>'+record.map(([id,at,what,text])=>'<li'+(id===39?' class="caught"':'')+'><div><b>事件 '+id+'　'+esc(what)+'</b><small>'+esc(at)+'</small></div>'+
        '<p>'+esc(text)+'</p></li>').join('')+'</ol><p>最终采用 24 席，通知和明细均通过复核。以上为 48 条记录中的 6 条节选。</p></section>';
  }
  function startCard(){
    return '<section class="panel example-card"><div>'+pill('离线模拟 · 免登录 · 不收费','green')+
      '<h2>19 位读者，准备 19 个座位够吗？</h2><p>三组读者分别有 8、6、5 人，另留 2 席。让两位模拟成员一起做一份入场通知和座位表。</p>'+
      '<p>看看少算的座位怎样被发现、退回和补上。演示使用临时工作区，自己的项目不会变化。</p>'+
      button('sample-run',running?'正在核对样例…':'体验一次自动分工','play','primary','',running)+'</div>'+
      '<div class="mini-page"><b>周六读书会</b><p>15:00 · 二楼阅览室</p>'+grid(1)+'<small>8 + 6 + 5 位读者　·　另留 2 席</small></div></section>';
  }
  function grid(n){
    return '<div class="seat-grid" aria-hidden="true">'+Array.from({length:21},(_,i)=>
      '<i class="'+(i<19?'filled':n<3?'missing':'reserved')+'">'+(i<19?'':n<3?'?':'+')+'</i>').join('')+'</div>';
  }
  function steps(){
    const d=data;
    return [
      ['分成两项','先算座位，再写通知',d.brief,'负责人把核算和写通知分开。后一项要等数字核对通过。',d.trace.slice(0,1)],
      ['发现少算','19 位读者，还需要几席？',d.wrong,'第一稿只算了三组读者。需求里还写了“另留 2 席”。',d.trace.slice(1,2)],
      ['退回修改','负责人退回了第一稿',d.correction,'写通知的成员继续等待，错误数字没有被拿去写通知。',d.trace.slice(2,3)],
      ['更正并通过','补上 2 席，核算通过',d.right,'负责人复核了新数字，把已通过的 21 席交给下一位。',d.trace.slice(3,6)],
      ['拿到成果','采用 21 席，已交付两份文件',d.notice,'通知和明细已同时核对。19 席的旧稿只留在本次回放里。',d.trace.slice(6)]
    ];
  }
  function evidence(){
    if(index===0)return '<div class="sample-split">'+data.plan.map((title,i)=>'<div>'+icon(i?'note':'users',21)+'<b>'+esc(title)+'</b>'+
      '<small>'+(i?'等待通过的数字':'先独立核算')+'</small></div>').join(icon('arrow',20))+'</div>';
    const ok=index>=3;
    return '<div class="seat-proof"><div>'+grid(index)+'<small>19 位读者　＋　2 个预留位</small></div>'+
      '<div class="seat-total'+(ok?'':' miss')+'"><b>'+(ok?'21':'19')+'</b> 席<small>'+(ok?'采用这一版':'少了 2 席')+'</small></div></div>';
  }
  function player(){
    const rows=steps(),last=index===rows.length-1;
    const [,heading,detail,reason,ids]=rows[index];
    return '<section class="panel offline-story"><div class="between"><h2>周六读书会 · 座位安排</h2>'+pill('离线模拟 · 本机刚刚运行','green')+'</div>'+
      '<div class="sample-steps" role="group" aria-label="跳到演示的一步">'+rows.map(([label],i)=>
        '<button data-act="sample-step" data-value="'+i+'" aria-current="'+(i===index?'step':'false')+'"><i>'+
        (i<index?icon('check',14):i+1)+'</i>'+label+'</button>').join('')+'</div>'+
      '<article aria-live="polite"><div><h2>'+esc(heading)+'</h2><p>'+esc(detail)+'</p>'+
      '<p class="why-sample">'+esc(reason)+'</p><small>对应事件 '+ids.join('、')+'　·　本轮共 '+data.events+' 条</small></div>'+
      evidence()+'</article>'+
      '<div class="between navigation"><div class="buttons">'+button('sample-toggle',timer?'暂停':last?'重播':'自动播放',timer?'pause':'play','primary slim')+
      button('sample-step','上一步','prev','slim',String(index-1),!index)+button('sample-step','下一步','next','slim',String(index+1),last)+'</div>'+
      button('sample-preview','打开样例成果','files','slim')+'</div>'+
      '<div class="sample-footer"><small>两位成员由脚本模拟。分工、退回、验收和文件核对都在临时工作区运行。没有调用模型。</small>'+
      button('sample-run','重新运行','refresh','link')+'</div></section>';
  }
  function mount(launch){
    $('body').innerHTML=title('协作演示','选一个例子，看看工作是怎么完成的。')+
      '<div class="sample-tabs" role="group" aria-label="演示类型">'+sections.map((name,i)=>
        '<button type="button" data-act="sample-section" data-value="'+i+'" aria-pressed="'+(tab===i)+'">'+name+'</button>').join('')+'</div>'+
      (tab===1?recorded():tab===2?launch()+
        '<div class="footnote">'+icon('shield',16)+'进阶演示使用真实的本机工具通信和模拟交付。不会改动你的项目。</div>':
        (error?'<div class="caution">'+esc(error)+'</div>':'')+(data&&!running?player():startCard()));
  }
  function preview(modal){
    // Only construct trusted elements. Never load generated HTML into this window.
    modal('读书会入场通知','<div class="sample-preview">'+pill('离线样例 · 已采用 21 席','green')+
      '<p>'+esc(data.notice)+'</p><table aria-label="座位表">'+data.rows.map((row,i)=>
        '<tr>'+row.map(text=>i?'<td>'+esc(text)+'</td>':'<th scope="col">'+esc(text)+'</th>').join('')+'</tr>').join('')+'</table>'+
      '<p>可保存通知网页和表格。两份文件通过了 '+data.checked+' 项检查。</p>'+
      '<details><summary>查看文件校验值</summary>'+data.files.map(f=>'<p>'+esc(f.name)+'</p><code>'+esc(f.sha256)+'</code>').join('')+'</details>'+
      '<p id="sample-saved" role="status">'+(destination?'已保存到 '+esc(destination):'')+'</p></div>',
      button('dismiss','关闭','','slim')+button('sample-save','保存两份文件…','files','primary'));
  }
  function choose(n){stop();tab=n;}
  async function act(key,value,{refresh,active,modal}){
    const redraw=()=>{if(active())refresh();};
    const step=n=>{if(data&&Number.isInteger(n)&&n>=0&&n<5)index=n;};
    const advance=()=>{
      if(!active()||tab!==0||index===4){stop();return;}
      timer=setTimeout(()=>{step(index+1);advance();redraw();},4000);
    };
    if(key==='sample-case'){
      comparison=value==='1';redraw();
      document.querySelector('[data-act="sample-case"][aria-pressed="true"]')?.focus({preventScroll:true});return;
    }
    if(key==='sample-section'){choose(Number(value));redraw();return;}
    if(key==='sample-run'){
      if(running)return;
      choose(0);running=true;error=destination='';data=null;index=0;redraw();
      try{data=await window.relay.experience('run');}
      catch(e){error=e.message||'请重新运行离线体验。';}
      finally{running=false;}
      if(data&&!matchMedia('(prefers-reduced-motion: reduce)').matches)advance();
      redraw();return;
    }
    if(!data)return;
    if(key==='sample-step'){stop();step(Number(value));redraw();}
    if(key==='sample-toggle'){
      if(timer)stop();else{if(index===4)index=0;advance();}
      redraw();
    }
    if(key==='sample-preview'){stop();redraw();preview(modal);}
    if(key==='sample-save'){
      const saved=await window.relay.experience('save');
      if(saved){destination=saved;if($('sample-saved'))$('sample-saved').textContent='已保存到 '+saved;}
    }
  }
  return {act,mount,stop,choose};
})();
