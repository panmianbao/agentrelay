'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {Changes,status,visible,preferences}=require('../desktop/team/mini.cjs');
const {Departure,choices,active}=require('../desktop/team/departure.cjs');
const {attention,reason}=require('../desktop/team/workspace.cjs');

test('action reasons distinguish missing input, money, rounds, lost connection and intentional pauses',()=>{
  assert.equal(reason({message:'budget',pause:'已达到本项目 12 轮上限。'},{}),'rounds');
  assert.equal(reason({message:'budget',pause:'请检查费用。'},{}),'fee');
  assert.equal(reason({message:'channel-offline'},{}),'connection');
  assert.equal(reason({message:'plan-stop'},{}),'parked');
  assert.equal(attention({stage:'paused',message:'还需预留 1 元'}),'fee');
  assert.equal(attention({stage:'waiting',question:{text:'人数？'}}),'answer');
  assert.equal(attention({stage:'paused',message:'已暂停，保留完成的部分。'}),'parked');
  assert.equal(attention({stage:'ended',question:{text:'人数？'}}),'');
});
test('opt-in notices deduplicate retries and reconnects, ignore voluntary pauses, do not leak data',()=>{
  const j={stage:'working',id:'a',brief:'私人标题',steps:[],turns:[],leader:'codex'};
  const changes=new Changes(),opt=preferences({attention:true});
  const next=(stage,hold)=>{Object.assign(j,{stage,hold});return changes.next('workspace',[j],opt);};
  assert.equal(preferences().attention,false);
  assert.deepEqual(next('working'),[]);
  assert.deepEqual(next('paused','fee'),['attention']);
  assert.deepEqual(next('paused','fee'),[]);
  assert.deepEqual(next('working'),[]);
  assert.deepEqual(next('paused','fee'),[]);
  assert.deepEqual(next('paused','rounds'),['attention']);
  assert.deepEqual(next('paused','connection'),['attention']);
  assert.deepEqual(new Changes().next('workspace',[j],opt),[]);
  assert.doesNotMatch(JSON.stringify(status([j],true)),/私人|codex/);
  assert.deepEqual(next('paused','parked'),[]);
  assert.equal(status([j],true).counts.attention,0);
  assert.equal(visible({team:{ctx:{jobs:new Map([['a',j]])}},pickup:{},hub:{phase:'ready'}}).length,0);
  assert.deepEqual(next('ended'),[]);
});
function scenario({running=false,hidden=false,fail=false,index=0}={}){
  const actions=[],ctx={},record={patch:{draft:{brief:'没有发送的草稿'}}};
  const gate=new Departure({
    parked:()=>hidden,parkedData:()=>record,active:()=>running,canHide:()=>true,context:()=>ctx,locked:()=>false,
    ask:key=>actions.push(key),choose:async options=>{actions.push(options.buttons);return index;},
    warn:()=>actions.push('warn'),park:x=>{assert.deepEqual(x,record);actions.push('park');},
    persist:async p=>{assert.deepEqual(p,record.patch);if(fail)throw Error('save');actions.push('saved');},
    exit:()=>actions.push('exit')
  });
  return {gate,actions,record};
}
test('unsaved text closes only after an explicit choice, duplicate or stale replies cannot exit',async()=>{
  const {gate,actions,record}=scenario();
  await gate.request();await gate.request();
  assert.equal(actions.length,1);
  const token=actions[0];
  await gate.answer('stale',record);assert.equal(actions.length,1);
  await gate.answer(token,record);await gate.answer(token,record);
  assert.deepEqual(actions.slice(1),[['收至托盘','存草稿后退出','返回'],'park']);
  const x=scenario({index:2});
  await x.gate.request();await x.gate.answer(x.actions[0],x.record);
  assert.equal(x.actions.length,2);
  const y=scenario({index:1});
  await y.gate.request();await y.gate.answer(y.actions[0],{blocked:true});
  assert.equal(y.actions.at(-1),'warn');
});
test('tray quit saves before exit, stays open on failure, and an active job alone prompts to pause',async()=>{
  for(const fail of [true,false]){
    const {gate,actions}=scenario({hidden:true,index:1,fail});
    await gate.request();assert.deepEqual(actions.slice(1),fail?['warn']:['saved','exit']);
  }
  const {gate,actions}=scenario({running:true,index:1});
  await gate.request();await gate.answer(actions[0],{patch:{}});
  assert.deepEqual(actions.slice(1),[['收至托盘','暂停并退出','返回'],'exit']);
  assert.equal(active({line:{waiting:new Set(['job'])}}),true);
  assert.equal(active(null,{active:new Map(),context:{jobs:new Map([['a',{state:'queued'}]])}}),true);
  assert.equal(choices(false,false,true),undefined);
  assert.deepEqual(choices(true,false,false).options.buttons,['存草稿后退出','返回']);
});
test('selected files for later versions cannot be attached to old questions or sent to other slots',()=>{
  const {scope}=require('../desktop/team/editions.cjs');
  const {selected}=require('../desktop/team/materials.cjs');
  const j={leader:'codex',reviewer:'opencode',steps:[{owner:'dsh'},{owner:'dsh'},{owner:'qwenwork'}],
    plan:{units:[{needs:[]},{needs:[]},{needs:[1]}]},sources:[{slots:[1],text:'选中行',hash:'000000000000',allow:['dsh','codex','opencode','qwenwork']}]};
  assert.deepEqual(scope(j,{slots:[1]}),{affected:[1,3],required:['codex','opencode','dsh','qwenwork']});
  assert.equal(selected(j,'dsh',false,1).materials[0].text,'选中行');
  assert.deepEqual(selected(j,'dsh',false,2),{});
  assert.deepEqual(selected(j,'qwenwork',false,3),{});
  assert.equal(selected(j,'opencode').materials[0].text,'选中行');
  assert.equal(selected(j,'codex',true).materials[0].text,undefined);
});
