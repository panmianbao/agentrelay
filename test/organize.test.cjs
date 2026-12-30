'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const costs=require('../desktop/ui/costs.js');
const {meter,totals,example,checkFees}=require('../desktop/team/fees.cjs');
const templates=require('../desktop/team/templates.cjs');
const {contract}=require('../desktop/team/acceptance.cjs');
const {flash,pro}=require('../desktop/team/tuning.cjs');
const turn=(model=flash)=>({state:'running',driver:'dsh',allocation:{model,maxTokens:4096}});
const quote=(j,t)=>meter(j,t,{mode:'native',save(){},guard(){}});
test('cost wording rounds only for display, including one millionth, zero and unknown charges',()=>{
  assert.equal(costs.compact(0),'¥0.00');
  assert.equal(costs.compact(1),'不足 1 分');
  assert.equal(costs.compact(9999),'不足 1 分');
  assert.equal(costs.compact(10000),'¥0.01');
  assert.equal(costs.compact(59999,'down'),'至少 ¥0.05');
  assert.equal(costs.compact(50001,'up'),'最多 ¥0.06');
  assert.equal(costs.reserve(50001),'最多需预留 ¥0.06');
  assert.equal(costs.reserve(50000),'需预留 ¥0.05');
  assert.equal(costs.exact(1),'¥0.000001');
  assert.equal(costs.exact(54198),'¥0.054198');
  assert.equal(costs.compact(null),'未知');
  const j={turns:[{state:'completed',fee:{kind:'unknown'}},{state:'completed',driver:'codex',fee:{kind:'included'}}]};
  const text=costs.summary({usage:{fees:totals(j)},recent:j.turns});
  assert.match(text.tags.join(),/1 轮无法核算.*Codex 使用套餐/);
  assert.doesNotMatch(text.tags.join(),/¥0/);
  assert.match(text.details.join(),/单价/);
});
test('two limits respect the tighter one. A locally stopped 0 yuan turn was never sent, approved or charged',()=>{
  for(const key of ['feeFen','harnessFen']){
    const t=turn(pro),j={turns:[t],feeFen:99,harnessFen:99,[key]:0};
    assert.throws(()=>quote(j,t).reserve('发出前拦截'),e=>e.pause.includes('本轮未发送'));
    assert.ok(t.requiredFee>0);assert.ok(!t.fee);
    Object.assign(t,{localStop:true,state:'failed'});
    const view={stage:'paused',usage:{fees:totals(j)},recent:[t],message:'Pro 本轮未发送，0.054198 元'};
    assert.equal(costs.blocked(view).key,key==='feeFen'?'left':'harnessLeft');
    assert.match(costs.message(view),/Pro 本轮未发送，没有新增扣费/);
    assert.doesNotMatch(costs.message(view),/0\.054198/);
    const card=costs.summary(view);
    assert.match(card.details.join(),new RegExp(costs.exact(t.requiredFee).slice(1)));
    assert.doesNotMatch(card.tags.join(),/已估算|已预留/);
    assert.equal(totals(j).held,0);assert.equal(totals(j).missing,0);
  }
});
test('holds, receipts and amount displays do not change the exact authorization threshold',()=>{
  const t=turn(),j={turns:[t],feeFen:5};
  const m=quote(j,t);
  // 5.0000 fen at 422 UTF-8 prompt bytes, 5.0002 one byte later.
  m.reserve('x'.repeat(422));assert.equal(t.fee.reserve,50000);
  const t2=turn();assert.throws(()=>quote({turns:[t2],feeFen:5},t2).reserve('x'.repeat(423)));
  assert.equal(t2.requiredFee,50002);
  const show=()=>costs.summary({usage:{fees:totals(j)},recent:j.turns}).tags.join();
  assert.match(show(),/等待用量回执/);
  t.state='failed';assert.match(show(),/缺少用量回执/);assert.doesNotMatch(show(),/已估算/);
  m.receipt({inputTokens:10,outputTokens:3,totalTokens:14});assert.equal(totals(j).held,50000);
  m.receipt({inputTokens:10,outputTokens:3,totalTokens:13});checkFees(j);
  assert.equal(totals(j).held,0);assert.equal(totals(j).spent,44);assert.match(show(),/已估算 不足 1 分/);
  assert.equal(totals(j).left,49956);
});
test('cost estimates follow role-specific Pro settings and warnings identify only affected members',()=>{
  const tuning={preference:'auto',tools:{dsh:{worker:{model:pro,maxTokens:8192}}}};
  const q=example({tuning});
  assert.equal(q.role,'worker');assert.equal(q.model,'pro');assert.equal(q.reserve,12288*9+8192*27);
  assert.equal(example({lead:true,tuning}).model,'flash');
  const members=['dsh','qwenwork','codex'],channels={dsh:{mode:'chat'}};
  assert.deepEqual(costs.affected({members,harnessFen:100},channels),['DeepSeek Harness（聊天接班）']);
  assert.deepEqual(costs.affected({members,feeFen:200},{dsh:{mode:'native'}}),['千问办公']);
  assert.equal(costs.affected({members,feeFen:100},channels).length,2);
  assert.equal(costs.affected({members:['codex'],feeFen:0},channels).length,0);
  assert.equal(costs.affected({members:['dsh'],feeFen:0},{dsh:{mode:'native'}}).length,1);
});
test('built-in task templates separate examples from real input, and preserve actionable spreadsheet rules',()=>{
  const ctx={prefs:{}},list=templates.act(ctx,'taskTemplates');
  assert.deepEqual(list.map(t=>t.name),['活动方案','名单核算','会议纪要']);
  for(const t of list){
    const opts={template:t.id,revision:t.revision};
    assert.throws(()=>templates.act(ctx,'fillTemplate',opts),/填写|补充/);
    assert.throws(()=>templates.act(ctx,'deleteTemplate',{...opts,confirm:true}));
    const entry=templates.act(ctx,'fillTemplate',{...opts,info:'本期真实输入'});
    assert.match(entry.brief,/本期真实输入/);
    assert.ok(!entry.brief.includes(t.sample));
    assert.deepEqual(Object.keys(entry).sort(),['brief','mode','requirements']);
    const rules=contract(entry);
    if(t.id==='activity'){
      assert.deepEqual(rules.names,['活动方案.docx','活动预算.xlsx','活动方案.pdf']);
      assert.deepEqual(rules.columns,['项目','数量','单价（元）','金额（元）']);
      assert.match(entry.brief,/复算/);
    }
  }
});
test('custom templates store only approved generic fields and roles. Edits and deletion require the current revision',()=>{
  const ctx={prefs:{presets:['preserved']},preferences(prefs){this.prefs=prefs;}};
  const entry={name:'季度活动',inputs:'人数',task:'安排流程',checks:'核对分组',team:{members:['codex','opencode'],
    leader:'codex',reviewer:'opencode',strictTeam:true,models:{codex:'SECRET'}},tuning:{private:'SECRET'},
    sources:[{text:'SECRET'}],brief:'SECRET',feeFen:123,harnessFen:66,confirmPro:true,stamps:'SECRET'};
  const act=(action,args)=>templates.act(ctx,action,args);
  assert.throws(()=>act('saveTemplate',{entry}));
  const {id}=act('saveTemplate',{entry,confirm:true});
  assert.doesNotMatch(JSON.stringify(ctx.prefs.templates),/SECRET|sources|models|confirmPro|feeFen|harnessFen/);
  assert.equal(ctx.prefs.templates[0].team.reviewer,'opencode');
  const fields={template:id,revision:1,confirm:true};
  const drafted=act('fillTemplate',{...fields,info:'48 人'});
  assert.throws(()=>act('saveTemplate',{entry,confirm:true}),/同名/);
  assert.throws(()=>act('saveTemplate',{entry:{...entry,name:'坏格式',names:'..\\bad.exe'},confirm:true}));
  act('saveTemplate',{...fields,entry:{...entry,name:'季度出行'}});
  assert.throws(()=>act('deleteTemplate',fields),/变化/);
  assert.throws(()=>act('fillTemplate',{...fields,info:'25 人'}),/变化/);
  act('deleteTemplate',{...fields,revision:2});
  assert.deepEqual(ctx.prefs.templates,[]);
  assert.match(drafted.brief,/48 人/);assert.deepEqual(ctx.prefs.presets,['preserved']);
});
