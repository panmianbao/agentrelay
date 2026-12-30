'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),{join}=require('node:path'),{tmpdir}=require('node:os');
const carry=require('../desktop/team/carry.cjs');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile,exportProduct}=require('../desktop/team/product.cjs');
const {archive,officeZip}=require('../desktop/team/ooxml.cjs');
const impact=require('../desktop/team/sheet-impact.cjs');
const {inspect,saveCalculation}=require('../desktop/team/preview.cjs');
const {spreadsheet}=require('../desktop/team/workbook.cjs');
const {selected}=require('../desktop/team/materials.cjs');
const office=require('../desktop/team/office.cjs');
function job(brief,writes,requirements={},extras={}){
  const files=[];
  for(const [name,text] of writes)addFile(files,name,text);
  return {brief,requirements,product:{files,summary:'供核对',document:'整理完成'},...extras};
}
const audit=(...args)=>checkProduct(job(...args));
const budget='项目,数量,单价（元）,金额（元）\n餐食,40,80,3200\n往返,1,4500,4500\n场地,1,300,300\n合计,,,8000';
const split=[['交通.xlsx','项目,金额\n包车,6000\n合计,6000'],['餐费.xlsx','项目,金额\n午餐,4800\n合计,4800']];
const limit='总预算不超过 10000 元。';
const owner={id:'v-one',stage:'done',changes:[{text:'地点在湖滨广场。'}],replies:[
  {text:'总预算上限是多少？',answer:'10000'},{answer:'2020-03-01 集合。请看附件。密码是私密内容。'}]};
const picked={leader:'lead',reviewer:'lead',members:['lead','other'],brief:'制作活动方案'};
const choices=()=>carry.suggestions(owner).map((s,i)=>({ref:s.ref,status:i?'skip':'use',recipients:carry.recipients(picked)}));
test('edition carries references in chronological order, skips old answers and stops when readers change',()=>{
  const all=carry.suggestions(owner);
  assert.deepEqual(all.map(t=>t.label),['金额','日期或时间','地点']);
  assert.equal(all[1].past,true);
  assert.equal(carry.hasPastDate('2020年2月31日'),false);
  const terms=carry.select(owner,picked,choices().reverse(),false);
  const next={...picked,edition:{parent:owner.id,terms}};
  carry.validate(next);
  assert.match(carry.request(next),/10000/);
  assert.doesNotMatch(JSON.stringify(next),/广场|密码|附件|2020-/);
  assert.match(JSON.stringify(selected(next,'other',false,1)),/10000/);
  const changed={...next,reviewer:'other'};
  assert.throws(()=>carry.validate(changed),/接收/);
  assert.throws(()=>carry.select(owner,changed,choices(),false),/重新选择/);
  assert.equal(carry.select(owner,changed,choices(),true)[0].status,'pending');
  assert.equal(carry.restore(next,owner)[2].text,'地点在湖滨广场');
  assert.throws(()=>carry.select(owner,next,choices().slice(1),false),/变化/);
  const req=choices();req[0].text='加到五万元';
  assert.doesNotMatch(JSON.stringify(carry.select(owner,next,req,false)),/五万/);
  assert.equal(audit('活动方案',split,{tableMode:'joint'},next).ok,false);
  assert.equal(audit('活动方案',split,{tableMode:'joint'},{...picked,edition:{terms:carry.select(owner,picked,choices().map(x=>({...x,status:'skip'})),false)}}).ok,true);
});
test('readable titles, explicit budget relationships, and separate dated conditions in a single answer',()=>{
  const {shortTitle}=require('../desktop/team/workspace.cjs'),intent=require('../desktop/ui/requests.js');
  const label='按本次名单规划 40 人的团建活动，预算约 10000 元';
  assert.equal(shortTitle(label+'。\n制作可执行的活动方案与可调整的明细预算。方案的 Word 与 PDF 应同稿。'),label);
  assert.equal(shortTitle('甲'.repeat(51)+' WordDocument'),'甲'.repeat(51)+'…');
  assert.ok(shortTitle('🦋'.repeat(37)).isWellFormed());
  const request='总预算不超过 10000 元，交通和餐饮分别出两张 Excel。';
  assert.equal(intent.askBudget(request),true);
  assert.equal(intent.askBudget(request+'两份方案互为备选。'),false);
  assert.equal(intent.askBudget(request+'共同计入总预算。'),false);
  assert.equal(intent.askBudget('做两张 Excel，分别核对出勤人数。'),false);
  assert.equal(intent.askBudget('做一套方案',['车费.xlsx','餐费.xlsx']),true);
  assert.equal(intent.askBudget('团建活动总预算不超过10000元。',['车费.xlsx','吃喝.xlsx','统计.xlsx']),true);
  assert.equal(intent.askBudget('做一套方案',['预算.xlsx','出席名单.xlsx']),false);
  const list=carry.suggestions({...owner,changes:[],replies:[{answer:'总预算 10,000 元，地点在东门，集合时间周六上午 9 点。'}]});
  assert.deepEqual(list.map(x=>x.text),['总预算 10,000 元','地点在东门','集合时间周六上午 9 点']);
});
test('group row integers, reserve seats and non-additive roles have distinct handling',()=>{
  const count=text=>audit('给我报名人数表。',[['报名.xlsx',text]]);
  const bad=count('组别,人数\n一组,20\n二组,18\n合计,40');
  assert.match(bad.errors.join(''),/20＋18＝38.*相差 2/);
  assert.equal(count('组别,人数\n一组,20\n二组,18\n合计,38').ok,true);
  assert.equal(count('组别,人数\n一组,20\n二组,18\n备用席位,2\n合计,40').ok,true);
  const overlap=count('角色,人数\n管理,20\n兼任,18\n合计,35');
  assert.equal(overlap.ok,true);assert.match(overlap.notes.join(''),/人工/);
  assert.equal(count('部门,人数\n甲,20\n乙,18').ok,true);
});
test('game headings and numbered lists are checked against the claim, without counting repeated schedules twice',()=>{
  const run=s=>audit('40人团建，分为5组，23男17女，至少三轮小游戏。',[['说明.docx','# 安排\n活动人数40人，分为5组，23男17女。\n'+s]]);
  for(const items of [['第一轮 传球','第二轮 拼图','第三轮 投袋'],['游戏安排：\n1. 传球','2. 拼图','3. 投袋'],['游戏清单\n- 传球','- 拼图','- 投袋']]){
    assert.match(run('有三轮游戏。\n'+items.slice(0,2).join('\n')).errors.join(''),/游戏轮数/);
    assert.equal(run(items.join('\n')).ok,true);
  }
  assert.equal(run('第一轮 传球\n第二轮 拼图\n第一轮 传球\n第二轮 拼图').ok,false);
  const mismatch=run('总人数40人，男22人女18人。分为4组。');
  assert.match(mismatch.errors.join(''),/男性人数.*女性人数.*分组数/);
  assert.match(run('具体安排见下次通知。').notes.join(''),/尚未核对.*游戏/);
  assert.equal(audit('团建',[['稿.md','# 计划\n稍后补充']]).ok,false);
  assert.equal(audit('团建',[['说明.txt','待填写']]).ok,false);
});
test('a CSV cannot stand in for an Excel deliverable or its specified number. Legacy receipts stay readable',()=>{
  const req='请生成 Word 和一张 Excel，表头：部门，人数。';
  const files=[['通知.docx','# 通知\n人数40人。'],['报名.xlsx','组别,总数\n甲,20\n乙,20'],['附加.csv','部门,人数\n行政,40']];
  const modern=job(req,files);
  assert.match(checkProduct(modern).errors.join(''),/报名.xlsx 缺列 部门、人数/);
  const prior={...modern,criteria:{names:[],types:['docx','xlsx'],columns:['部门','人数'],numbers:[]}};
  assert.equal(checkProduct(prior,prior.product,{legacy:true}).ok,true);
  const fileRules=[{name:'报名.xlsx',columns:'部门，人数',numbers:'人数=20+20'}];
  const bound=rows=>audit('给我一张报名表。',[...files.slice(0,1),['报名.xlsx',rows],files.at(-1)],{fileRules});
  assert.equal(bound('部门,人数\n甲,20\n乙,20\n合计,40').ok,true);
  assert.match(bound('部门,人数\n甲,39').errors.join(''),/报名.xlsx.*39/);
  assert.match(audit('报名',[['改名.xlsx','部门,人数\n甲,40']],{fileRules}).errors.join(''),/缺少指定文件 报名/);
  assert.throws(()=>contract({brief:'通知',requirements:{fileRules:[{name:'../外部.xlsx'}]}}),/文件名/);
  assert.throws(()=>contract({brief:'通知',requirements:{fileRules:[...fileRules,...fileRules]}}),/重复/);
});
test('a PDF can be bound to its named manuscript even with several originals',()=>{
  const files=[['甲.docx','# 通知\n周一见。'],['乙.docx','# 通知\n周二见。'],['打印.pdf','@同稿 甲.docx']];
  const bind=sameAs=>audit('提交三份材料',files,{fileRules:[{name:'打印.pdf',sameAs}]});
  assert.equal(bind('甲.docx').ok,true);
  assert.match(bind('乙.docx').errors.join(''),/指定原稿是 乙.docx/);
});
test('joint, alternate and summary sheets avoid double counting and never certify an unknown relationship',()=>{
  const combined=audit(limit+'两份费用共同计入总预算。',split);
  assert.match(combined.errors.join(''),/超出 800 元/);
  const alternatives=audit(limit,split,{tableMode:'alternative'});
  assert.equal(alternatives.ok,true);
  assert.equal(audit('预算不超过5500元。两份方案二选一。',split).ok,false);
  const summary=[['汇总.xlsx','项目,金额\n出行,6000\n吃喝,4800\n合计,10800'],...split];
  const right=audit('总预算上限11000元。',summary,{tableMode:'summary',summaryName:'汇总.xlsx'});
  assert.equal(right.ok,true);assert.match(JSON.stringify(right.items),/不重复计入/);
  summary[0][1]='项目,金额\n费用,10900\n合计,10900';
  assert.match(audit('一总多明细。',summary).errors.join(''),/相差 100 元/);
  assert.match(audit(limit,split).notes.join(''),/待确认.*分别复算/);
  const other=audit(limit,[...split,['未税.csv','项目,金额,币种\n其他,120,USD']],{tableMode:'joint'});
  assert.match(other.notes.join(''),/未税.csv 未计入/);
  assert.doesNotMatch(JSON.stringify(other.items),/共同计入/);
});
const tab='xl/worksheets/sheet1.xml';
function rewrite(bytes,change){
  const book=archive(bytes);
  const parts=Object.fromEntries(['xl/workbook.xml','xl/styles.xml','xl/_rels/workbook.xml.rels',tab].map(k=>[k,book.read(k)]));
  parts[tab]=change(parts[tab]);
  return officeZip('xl/workbook.xml',{'xl/workbook.xml':'spreadsheetml.sheet.main','xl/styles.xml':'spreadsheetml.styles',[tab]:'spreadsheetml.worksheet'},parts);
}
test('cached results are separate from absent, edited or range-changed formulas. Expressions never reach the preview',()=>{
  const bytes=spreadsheet('预算.xlsx',budget),before=impact.read(bytes);
  function read(s){return impact.read(rewrite(bytes,s));}
  const without=read(s=>{let n=0;return s.replace(/<f>.*?<\/f>/g,x=>n++<3?'':x);});
  assert.deepEqual(before.values,without.values);
  const result=impact.formulas(before,without);
  assert.deepEqual(result.changes.map(x=>x.place),['D2','D3','D4']);
  assert.equal(result.lost,3);
  assert.match(result.coverage,/预算明细.*A1:D5/);
  assert.equal(impact.formulas(before,read(s=>s.replace('s="4"','s="3"'))).count,0);
  const shorter=impact.formulas(before,read(s=>s.replaceAll('D2:D4','D2:D3')));
  assert.equal(shorter.changed,1);
  assert.deepEqual(shorter.changes[0],{place:'D5',kind:'changed',from:'D2:D4',to:'D2:D3'});
  const changed=impact.formulas(before,read(s=>s.replace(/<f>.*?<\/f>/,'<f>PRIVATE_STRING_NEVER_EVALUATE</f>')));
  assert.equal(changed.changed,1);assert.doesNotMatch(JSON.stringify(changed),/PRIVATE_STRING/);
  assert.equal(impact.formulas(before,read(s=>s.replace('<row r="3"','<row hidden="1" r="3"'))).partial,true);
});
test('a stale cached amount is not the new total. Local drafts are recalculated, read back and never overwrite the original',async t=>{
  const folder=fs.mkdtempSync(join(tmpdir(),'relay-local-draft-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true,maxRetries:4}));
  const j=job('预算上限8010元',[['预算.xlsx',budget],['通知.docx','# 通知\n费用合计 8000 元。']],{},
    {id:'team-'+'c'.repeat(32),stage:'done',updated:'now',plan:{title:'本机复算'}});
  await office.prepare(j,()=>{},()=>{});
  const source=exportProduct(folder,j);
  j.root={id:'task-only-test',phase:'verified'};
  const ctx={jobs:new Map([[j.id,j]]),dest:{resolve:()=>folder}};
  const team={output:folder,require:()=>ctx,inspect:require('../desktop/team/engine.cjs').Team.prototype.inspect};
  const fields={id:j.id,index:0,mode:'disk',updated:j.updated};
  const file=join(source,'预算.xlsx'),original=fs.readFileSync(file);
  const edit=(n,m)=>fs.writeFileSync(file,rewrite(original,s=>s.replace('<v>'+n+'</v>','<v>'+m+'</v>')));
  edit(80,81);
  const first=inspect(team,ctx,j,fields).diff.impact;
  assert.equal(first.delta,4000);
  assert.equal(first.total,804000);
  assert.match(first.lines[0],/40 × 81 元.*还没同步/);
  assert.equal(first.documents[0].hits[0].line,2);
  assert.match(first.warning,/30 元/);
  edit(4500,4501);
  assert.throws(()=>saveCalculation(team,{...fields,digest:first.digest},folder),/已变化/);
  const modified=fs.readFileSync(file),second=inspect(team,ctx,j,fields).diff.impact;
  assert.equal(second.delta,100);
  const result=saveCalculation(team,{...fields,digest:second.digest},folder);
  const saved=impact.read(fs.readFileSync(join(folder,result.filename)));
  assert.equal(saved.values.at(-1).at(-1),'8001');assert.equal(saved.signatures.size,4);
  assert.deepEqual(fs.readFileSync(file),modified);
  assert.equal(j.product.files[0].text,budget);
});
