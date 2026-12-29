'use strict';
// Reuse the project editor on a single dispatch. Hold the original form as
// DOM nodes so cancellation and Escape do not erase a draft or submit it.
function createPickupTuning({modal,detail,epoch,tasks,sync,toast,problem}){
  const forms=new WeakMap();
  let editor;
  const hasPro=(p,driver)=>ModelScope.proStages({mode:'pickup',members:[driver]},p).length>0;
  function render(form,driver,pickup){
    const target=form.querySelector('[data-pickup-settings]');
    if(!target)return;
    const auto=form.dataset.action==='retryPickup'||form.elements.mode?.value==='auto';
    target.hidden=!auto;
    if(!auto)return;
    let context=forms.get(form);
    if(context?.driver!==driver){
      context={driver,tuning:pickup?.tuning,revision:pickup?.tuningRevision||0};
      forms.set(form,context);
    }
    const prefs=context.tuning;
    const label=hasPro(prefs,driver)?'含 Pro · 可能扣费':prefs&&(Object.keys(prefs.tools).length||prefs.preference!=='auto')?'自定义':'自动';
    target.innerHTML=button('pickup-ai','AI 设置 · '+label,'settings','link tune-link');
  }
  function attach(form,input){
    const ctx=forms.get(form);
    if(!ctx||!(input.mode==='auto'||form.dataset.action==='retryPickup'))return;
    if(ctx.tuning)input.tuning=ctx.tuning;
    if(form.dataset.action==='retryPickup')input.revision=ctx.revision;
  }
  function open(id){
    const dialog=$('modal');
    const task=id&&tasks().find(t=>t.id===id),pickup=task?.pickup;
    const form=dialog.querySelector('form'),saved=!id&&forms.get(form);
    const driver=pickup?.driver||saved?.driver;
    if(!driver||id&&!pickup)throw Error('请重新打开任务。');
    const currentEpoch=epoch(),nodes=form&&[...dialog.childNodes],scroll=dialog.scrollTop;
    const opts={mode:'pickup',members:[driver],leader:driver,reviewer:driver,models:{}};
    const pick=()=>{
      const p=tasks().find(t=>t.id===id)?.pickup;
      if(p?.driver===driver)return {...opts,id,tuning:p.tuning,tuningRevision:p.tuningRevision,
        recent:p.state==='running'?[{driver,role:'worker',slot:0,state:'running',at:p.round}]:[]};
    };
    const next=createTuning({modal,btn:(key,...args)=>button('pickup-'+key,...args),epoch,pick,read:()=>({...opts,tuning:saved?.tuning}),
      request:(op,fields)=>op==='tune'?window.relay.act('tunePickup',fields):window.relay.team(op,fields),
      ownerList:()=>opts,write:rules=>{saved.tuning=rules;render(form,driver);},sync,toast,problem});
    editor=next;
    next.act('ai',id).catch(problem);
    const body=$('tune-body');
    function close(){
      if(dialog.open&&body===$('tune-body'))return;
      dialog.removeEventListener('close',close);
      if(next!==editor)return;
      editor=undefined;
      if(epoch()!==currentEpoch||!body||body!==$('tune-body')||dialog.open)return;
      if(nodes){
        dialog.replaceChildren(...nodes);dialog.showModal();dialog.scrollTop=scroll;
        form.querySelector('[data-act=pickup-ai]')?.focus({preventScroll:true});
      }else if(tasks().some(t=>t.id===id))detail(id);
    }
    dialog.addEventListener('close',close);
  }
  return {render,attach,change:el=>editor?.change(el),typed:el=>editor?.typed(el),
    act:(key,id)=>key==='pickup-ai'?open(id):editor?.act(key.slice('pickup-'.length),id)};
}
