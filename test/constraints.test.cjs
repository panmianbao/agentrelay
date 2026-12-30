'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const money=require('../desktop/team/money-rules.cjs');
const {feeConflict,meter}=require('../desktop/team/fees.cjs');
const intent=require('../desktop/ui/requests.js');
const {selected}=require('../desktop/team/materials.cjs');
const {prepareProject}=require('../desktop/team/schedule.cjs');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
function scan(brief,writes,extra={}){
  const files=[];
  for(const [file,text] of writes)addFile(files,file,text);
  const job={brief,product:{summary:'供负责人核对。',document:'请看附件中的内容。',verification:'核对原稿。',files},...extra};
  return checkProduct(job);
}
const context={jobs:new Map(),materials:{choose(ctx,f,j){j.sources=f.list||[];}}};
const opts={leader:'codex',members:['codex'],reviewer:'codex'};
function make(fields,draft){return prepareProject(context,{mode:'direct',...fields},opts,draft);}
test('Different goals, spending limits, reply and revisions retain their own scope',()=>{
  const j={brief:'总预算不超过一万元，餐饮最多四千元。AI 费用上限为2元。',changes:[{text:'餐费不超过三千元。'}],
    replies:[{text:'总预算上限？',answer:'9,000 元',afterChange:1}]};
  assert.equal(money.rules(j).total.value,900000);
  assert.equal(money.rules(j).total.source,'补充回答');
  assert.deepEqual(money.rules(j).parts.map(x=>[x.name,x.value]),[['餐费',300000]]);
  assert.equal(money.rules({brief:'预算约1万，交通费用2000元。'}).total.hard,false);
  assert.equal(money.rules({brief:'餐费最多3000元，活动总预算控制在人民币10,000元'}).total.value,1000000);
  assert.equal(money.rules({brief:'AI 费用最多2元。'}).total,undefined);
  assert.throws(()=>make({brief:'经费不超过1w。'}),/金额不明确/);
  assert.equal(make({brief:'经费不超过1w。'},true).brief,'经费不超过1w。');
});
test('Expense sheets use cents, sum item rows and keep a total cap after a partial correction',()=>{
  const b='总预算不超过10000元，餐费最多3000元。';
  const sheet=(t,m)=>[['费用.csv','项目,金额\n往返交通,'+t+'\n午餐,'+m+'\n晚餐,1000']];
  assert.ok(scan(b,sheet(6500,1500)).ok);
  assert.ok(scan(b,sheet(7000,2000)).ok);
  assert.match(scan(b,sheet(6000,3000)).errors.join(' '),/餐费.*超出 1000 元/);
  assert.match(scan(b,sheet(8300,1500),{changes:[{text:'餐费最多3500元'}]}).errors.join(' '),/800 元/);
  assert.match(scan('活动',sheet(8300,1500),{replies:[{text:'总预算上限？',answer:'10000'}]}).errors.join(' '),/800 元/);
});
test('No-charge directions can only restrict a cap and block even at the final pre-send gate',()=>{
  for(const brief of ['别扣费','不要用付费模型','AI费用上限 0 元','只用免费模型','禁止消耗余额','本轮不花钱','活动策划不要扣费']){
    assert.equal(intent.spending(brief).max,0,brief);
    assert.throws(()=>make({brief}),/0 元/);
    assert.equal(make({brief,feeFen:0}).feeFen,0);
    assert.throws(()=>meter({brief,turns:[]},{driver:'dsh'},{mode:'native'}),e=>e.message==='budget'&&/0 元/.test(e.pause));
  }
  assert.equal(intent.spending('活动预算一万元，优先免费公园，不要付费场地。').max,null);
  assert.equal(intent.spending('AI花费最多0.25元').max,25);
  assert.equal(feeConflict({brief:'AI费用上限10元',feeFen:0}),null);
  assert.equal(feeConflict({brief:'准备活动',feeFen:20,changes:[{text:'不花钱'}]}).max,0);
  assert.equal(feeConflict({brief:'准备活动',feeFen:20},['只用免费模型']).max,0);
});
test('A supplied worksheet is not also required as output unless asked. Explicit manual conditions remain',()=>{
  const brief='我上传了名单.xlsx，只需要一段群通知。';
  assert.deepEqual(intent.inferred(brief,'',['名单.xlsx']),[]);
  assert.ok(intent.outputs('更新这张表并另存一份。',['名单.xlsx']).types.includes('xlsx'));
  assert.ok(intent.inferred('请交付名单.xlsx。','',['名单.xlsx']).length);
  assert.deepEqual(contract({brief:'请给我 Word 版的通知。',ignoredFiles:['type:docx']}).types,[]);
  assert.deepEqual(contract({brief,requirements:{names:'公告.docx'}}).names,['公告.docx']);
  assert.throws(()=>make({brief,requirements:{names:'公告.docx'},ignoredFiles:['name:公告.docx']}),/交付文件/);
});
test('Overlaps compare original row numbers and never cross recipients, sheets, revisions or columns',()=>{
  const part=(first,last)=>({name:'名单.xlsx',hash:'aaee12',allow:['codex'],kind:'sheet',selection:{first,last,sheet:'报名名单',total:40,columns:[0,1]},
    text:'编号,姓名\n'+Array.from({length:last-first+1},(_,i)=>[first+i,'张同学'].join(',')).join('\n')});
  const a=part(1,30),b=part(21,40);
  assert.deepEqual(intent.overlaps([a,b]).map(x=>[x.covered,x.duplicates]),[[40,10]]);
  assert.equal(intent.overlaps([a,a])[0].duplicates,30);
  for(const c of [part(31,40),{...b,hash:'ab'},{...b,allow:['dsh']},{...b,slots:[1]},{...b,selection:{...b.selection,sheet:'其他'}},{...b,selection:{...b.selection,columns:[0]}}])
    assert.equal(intent.overlaps([a,c]).length,0);
  const fields={brief:'整理报名信息。',list:[a,b]};
  assert.throws(()=>make(fields),/重复/);
  for(const [duplicateRows,count] of [['once',40],['keep',50]]){
    const rows=selected(make({...fields,duplicateRows}),'codex').materials.flatMap(f=>f.text.split('\n').slice(1));
    assert.equal(rows.length,count);assert.equal(new Set(rows).size,40);
  }
  assert.equal(b.text.split('\n').length,21);
});
test('Printing the same manuscript compares the current source, also after editing it',()=>{
  const a=['通知.docx','# 通知\n\n周六 9 点到东门集合。'],b=['通知.pdf','# 通知\n\n周日 9 点到西门集合。'];
  const brief='请交付 Word 和同稿 PDF。';
  const result=scan(brief,[a,b]);
  assert.match(result.errors.join(' '),/周六.*周日/);
  const link=['通知.pdf','@同稿 通知.docx'];
  assert.ok(scan(brief,[a,link]).ok);
  assert.equal(scan(brief,[a,link,[a[0],a[1].replace('9','10')]]).ok,false);
  assert.ok(scan('Word 详版，PDF 独立简版。',[a,b]).ok);
});
test('A settings-only draft never becomes an empty project or grants permission',()=>{
  const cfg={settingsOnly:true,brief:'',feeFen:0,requirements:{names:'春游公告.docx'}};
  const draft=make(cfg,true);
  assert.equal(draft.settingsOnly,true);assert.equal(draft.feeFen,0);assert.equal(draft.requirements.names,cfg.requirements.names);
  assert.throws(()=>make(cfg),/描述/);
});
