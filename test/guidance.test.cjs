'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const rules=require('../desktop/ui/work-intent.js');
const {decision}=require('../desktop/team/decisions.cjs');
const {draftSettings,settings,catalogue}=require('../desktop/team/roster.cjs');
const {adjust}=require('../desktop/team/usage.cjs');
test('Short writing tasks stay short, while named jobs and real calculations still need a plan',()=>{
  const direct=['帮我写一句端午节通知。','帮我润色一下这句话：“方案已确认，请查收。”','只把这句翻成英语：请明早带上名单。',
    '帮我把Hello翻译成中文。','写首四行小诗。','把“明日会议九点钟召开”改得更礼貌。','只需要一句话：请大家明天交预算。',
    '列3条周末野餐建议。','我上传了报名名单.xlsx，只需要一段通知。','再翻译一下：请先复核预算表再提交。'];
  const team=['复核这张预算表，再生成一份出行方案。','写一段群通知，让 Codex 和 OpenCode 分别起草和检查。',
    '写通知并核算交通费用。','做一份 Word 通知和同稿 PDF。','请独立复核下面这段话。','在周末举办团建，编制预算并统计参加人数。'];
  for(const s of direct)assert.equal(rules.advise(s).mode,'direct',s);
  for(const s of team)assert.equal(rules.advise(s).mode,'team',s);
});
test('Role proposals are explicit, identify separate tools and resolve aliases',()=>{
  const a=rules.roles('请让 OpenCode 负责起草、Codex 最后检查，写一段通知。');
  assert.deepEqual(a,{worker:'opencode',work:'起草',reviewer:'codex'});
  assert.deepEqual(rules.roles('OpenCode 和 Codex 分别起草和检查。'),a);
  const b=rules.roles('让千问办公带队，DeepSeek Harness 核算，LM Studio 审核。');
  assert.deepEqual(b,{leader:'qwenwork',worker:'dsh',work:'核算',reviewer:'lmstudio'});
  assert.equal(rules.roles('不要让 Codex 起草，OpenCode 审核。'),null);
  assert.equal(rules.roles('改写“请 Codex 复核”这一句话。'),null);
  assert.equal(rules.roles('比较 Codex 与 OpenCode 的功能。'),null);
  assert.throws(()=>rules.validate(a,{mode:'team',leader:'codex',reviewer:'opencode',members:['opencode','codex']}),/不一致/);
  assert.throws(()=>rules.validate(a,{mode:'direct',leader:'codex',reviewer:'codex',members:['codex']}),/不一致/);
});
test('Storing a disconnected named worker in a draft does not permit a live dispatch',()=>{
 const c=catalogue({codex:true,opencode:false});
 const assignment={leader:'codex',members:['codex','opencode'],reviewer:'codex',models:{}};
 const draft=draftSettings(c,assignment);
 assert.deepEqual(draft,assignment);
 assert.throws(()=>settings(c,draft,true),/尚未就绪/);
 assert.equal(settings(catalogue({opencode:true})).leader,'opencode');
 assert.equal(settings(catalogue({ollama:['local']})).leader,'ollama');
 assert.equal(settings(catalogue({lmstudio:['local']})).leader,'lmstudio');
});
test('A lead cannot mark a plan complete by giving only unrelated work to the requested writer',async()=>{
 const a=rules.roles('请让 OpenCode 起草，Codex 复核。');
 const d=decision('plan',{available:{codex:{},opencode:{}},requestedRoles:a},()=>{});
 const unit=(title,owner)=>({title,owner,why:'已确认分工',brief:'完成该项',acceptance:'不漏原文',needs:[]});
 const p={title:'发布通知',goal:'生成完整正文',units:[unit('核对原件','opencode'),unit('起草通知','codex')]};
 await d.call('read_project');
 await assert.rejects(d.call('submit_plan',p),/起草/);
 assert.equal(d.result(),undefined);
 p.units[0].owner='codex';p.units[1].owner='opencode';
 await d.call('submit_plan',p);
 assert.equal(d.result().units[1].owner,'opencode');
});
test('Reassigning a plan checks inherited scopes and leaves it unchanged on failure',()=>{
 const j={mode:'team',members:['codex','opencode'],models:{},leader:'codex',reviewer:'codex',
  sources:[{allow:['codex']}],root:{},stage:'paused',budgetHold:true,
  plan:{title:'核算预算',goal:'给出结果',units:[{title:'列出明细',owner:'codex',brief:'整理明细',why:'有权限',acceptance:'清楚',needs:[]},
   {title:'核算明细',owner:'codex',brief:'核算',why:'复核',acceptance:'准确',needs:[1]}]}};
 j.steps=j.plan.units.map(u=>({owner:u.owner,phase:'queued',round:0,passes:0}));
 const before=structuredClone(j);
 assert.throws(()=>adjust(j,{owners:['codex','opencode']},catalogue({codex:true,opencode:true})),/权限/);
 assert.deepEqual(j,before);
});
