'use strict';
(()=>{
  const host=document.getElementById('content');
  const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const labels={waiting:'等你补充',failed:'需要关注',paused:'已暂停',done:'已完成',merging:'正在整合',
    queued:'在排队',reviewing:'正在检查',final:'最后检查',exporting:'正在保存',working:'正在处理',planning:'安排分工',idle:'暂无工作',offline:'本机未连接'};
  const action=(key,word,ico,style='')=>'<button type="button" class="'+style+'" data-key="'+key+'">'+icon(ico,15)+word+'</button>';
  let last='',id,error='';
  function render(data){
    if(!data||last===JSON.stringify(data))return;
    last=JSON.stringify(data);
    const {mode,stage,privacy,focus:f,counts:c}=data;
    const current=document.activeElement?.dataset?.key;
    const tone=c.attention?'attention':c.working?'working':stage==='offline'?'offline':'done';
    const label=({fee:'需调整费用',rounds:'需调整轮数',connection:'需检查连接',answer:'等我回答'})[data.reason]||labels[stage]||'待处理';
    id=f?.id;
    if(mode==='ball'){
      host.innerHTML='<div class="ball '+tone+'"><span class="grip" title="按住这里拖动"></span>'+
        '<button type="button" data-key="card" title="查看进度" aria-label="打开进度卡">'+
        icon(c.attention?'alert':c.working?'activity':'check',17)+'<strong>'+escape(label)+'</strong></button>'+
        '<button data-key="stop" title="关闭悬浮球" aria-label="关闭悬浮球">'+icon('close',12)+'</button></div>';
      return;
    }
    const empty=stage==='idle'||stage==='offline';
    const main=privacy||empty?'<section class="quiet">'+icon(privacy?'shield':'activity',25)+'<b>'+
      (empty?label:'隐私模式已开启')+'</b><p>'+(stage==='offline'?'打开看板检查本机服务。':empty?'新工作开始后，可以在这里查看进度。':'已隐藏工作内容。只有你点开详情时，才会显示项目和问题。')+'</p></section>':
      '<section class="focus"><h2>'+escape(f.title)+'</h2>'+
      '<div class="assign">'+f.work.map(x=>'<p>'+escape(x)+'</p>').join('')+'</div>'+
      (f.total?'<div class="step"><progress max="'+Number(f.total)+'" value="'+Number(f.approved)+'"></progress> 分工通过 '+Number(f.approved)+' / '+Number(f.total)+'</div>':'')+
      '<div class="message" tabindex="0">'+escape(f.message)+'</div></section>';
    host.innerHTML='<article class="card '+tone+'"><header><img width="22" height="22" src="../assets/icon.png" alt=""><b>AgentRelay</b>'+
      action('privacy',privacy?'显示详情':'隐藏详情','shield','privacy')+
      '<button type="button" aria-label="收起进度卡" data-key="close">'+icon('close',16)+'</button></header>'+
      '<div class="numbers">'+[['处理中',c.working],['待查看',c.attention],['排队中',c.queued],['已完成',c.done]]
        .map(([key,value])=>'<div><b>'+value+'</b>'+key+'</div>').join('')+'</div>'+
      '<div class="label"><i></i>'+escape(label)+(f?.files?'　·　'+Number(f.files)+' 个文件':'')+'</div>'+
      main+'<div class="error" role="status"'+(error?'':' hidden')+'>'+escape(error)+'</div>'+
      '<footer>'+(f?.files?action('folder','打开文件夹','files'):'')+
      (f?action('project',f.project?(stage==='waiting'?'去补充':'查看项目'):'查看任务','right','primary'):action('main','打开看板','right','primary'))+'</footer></article>';
    if(current)host.querySelector('[data-key="'+current+'"]')?.focus({preventScroll:true});
  }
  host.addEventListener('click',async e=>{
    const key=e.target.closest('[data-key]')?.dataset.key;
    if(!key)return;
    try{
      if(await window.progress.use(key,id)===false)throw Error();
    }catch{
      const el=host.querySelector('.error');
      error=key==='folder'?'文件有变化，请到项目里核对。':'操作未完成，请重新打开进度卡。';
      if(el){el.textContent=error;el.hidden=false;}
    }
  });
  window.progress.receive(render);
  window.progress.use('read').then(render);
})();
