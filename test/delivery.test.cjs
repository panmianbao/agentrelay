'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {checkProduct,contract,table}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const {fen,budgetOf}=require('../desktop/team/amounts.cjs');
const {Materials,selected,validateSaved}=require('../desktop/team/materials.cjs');
const {office,outputs}=require('../desktop/ui/requests.js');
const scope=require('../desktop/ui/model-scope.js');
const consent=require('../desktop/team/pro-consent.cjs');

function files(entries,summary='',document=''){
  const out={files:[],summary,document};
  for(const [name,text] of Object.entries(entries))addFile(out.files,name,text);
  return out;
}
const job={brief:'40人团建，至少3轮小游戏，预算约10000元。',requirements:{names:'方案.md，团建预算.csv',columns:'项目，金额（元）'}};
const report=(rows,amount='9,400',j=job)=>checkProduct(j,files({
  '方案.md':'40人团建，共3轮小游戏。费用合计 **'+amount+' 元**。',
  '团建预算.csv':'项目,金额（元）\r\n'+rows
}));
const rows='出行,4000\n餐饮,4700\n预备金,700\n合计,9400';
test('recompute itemized cash and compare the stated figure, document and soft target independently',()=>{
  const original=report(rows);
  assert.equal(original.ok,true);
  assert.match(original.notes.join(' '),/低于目标 10000 元，相差 600 元/);
  const lost=report(rows.replace('预备金,700\n',''));
  assert.equal(lost.ok,false);
  assert.match(lost.errors.join(' '),/8700 元.*9400 元.*相差 700 元/);
  const high=report(rows.replace('4000','5000'));
  assert.equal(high.ok,false);
  assert.match(high.errors.join(' '),/10400 元.*相差 1000 元/);
  assert.match(high.notes.join(' '),/高于目标 10000 元，相差 400 元/);
  assert.match(report(rows,'8600').errors.join(' '),/方案.md.*相差 800 元/);
  assert.equal(report(rows.replace('预备金,700','预备金,')).ok,false);
  assert.equal(report(rows.replace('4000','5000').replace('9400','10400'),'10400').ok,true);
});
test('distinguish meal and travel subtotals from global totals, including neighbouring punctuation',()=>{
  const csv='项目,金额（元）\n交通,3200\n吃喝,3320\n其他,980\n预备金,2500\n合计,10000';
  const audit=body=>checkProduct(job,files({'方案.md':body,'团建预算.csv':csv}));
  const original='**费用合计：10000元。** 其中往返包车3200元，吃喝合计3320元。';
  assert.equal(audit(original).ok,true);
  assert.match(audit(original.replace('10000','9800')).errors.join(' '),/相差 200 元/);
  for(const phrase of ['车费合计3200元','用餐与饮水共计3320元','吃喝费用合计 3,320 元','零食费用总计800元','餐饮合计3320元','基础费用合计7500元']){
    assert.ok(audit(phrase+'。全程费用合计 10000 元。').ok,phrase);
    assert.ok(!audit(phrase+'。全程费用合计 9900 元。').ok,phrase);
  }
  for(const prefix of ['含交通和餐饮。','含午餐，','物资\n','已计入交通，全部','餐饮及其他，活动','费用明细如下，全程']){
    assert.match(audit(prefix+'费用合计 9700 元。').errors.join(' '),/相差 300 元/);
  }
});
test('amounts stay in integer fen, including negative adjustments, grouped values and emphasis',()=>{
  for(const value of ['9,400','9400.00','¥9400','￥9，400.00','**9400**','9400 元','人民币 9,400.00']){
    assert.equal(fen(value),940000,value);
    assert.equal(checkProduct({brief:'核对数值',requirements:{numbers:'总预算=9,400'}},files({'报告.md':'总预算为'+value})).ok,true,value);
  }
  for(const value of ['1,00','12.345','1.0.0','USD 10','元','¥-+12'])assert.equal(fen(value),null,value);
  assert.equal(report('出行,"9,400.00"\n餐饮,0.1\n零食,0.20\n折让,-0.30\n合计,9400').ok,true);
  assert.equal(report('出行,9400.01\n合计,9400').ok,false);
});
test('explicit caps are hard bounds, soft targets and model costs are separate',()=>{
  for(const s of ['总预算不超过1万元','费用上限为10,000元','1 万以内','团建控制在一万以内','预算 ≤ 10000','团建预算10000元封顶'])
    assert.deepEqual(budgetOf(s),{value:1000000,hard:true},s);
  assert.equal(budgetOf('模型预算2元，人均费用50元'),null);
  assert.equal(budgetOf('定40人，至少3轮游戏'),null);
  assert.deepEqual(budgetOf('预算约 10,000 元，AI 费用上限 2 元'),{value:1000000,hard:false});
  const r=report(rows.replace('4000','5000').replace('9400','10400'),'10400',{...job,brief:'总预算 1 万元以内'});
  assert.match(r.errors.join(' '),/合计 10400 元，高于上限 10000 元，超出 400 元/);
  const natural=checkProduct({brief:'请安排40人团建，起码3轮小游戏，1万以内。'},files({'报告.md':'55人活动，仅有1个游戏，花费13000元'}));
  assert.match(natural.errors.join(' '),/人数.*游戏轮数.*高于上限/);
  assert.equal(checkProduct(job,files({'方案.md':'40人团建，分4队，每队10人参加，分3轮游戏。第 1 轮游戏进行15分钟。费用合计9400元。','团建预算.csv':'项目,金额（元）\n'+rows})).ok,true);
});
test('ambiguous tables and nested totals are flagged without treating subtotals as new expenses',()=>{
  for(const rows of ['交通,4000\n交通小计,4000\n餐饮,5400\n餐饮小计,5400\n合计,9400','交通,100美元\n餐饮,5400元\n合计,9400','旅途,300\n小计,300\n合计,300']){
    const r=report(rows);
    assert.equal(r.ok,true,r.errors.join(' '));
    assert.match(r.notes.join(' '),/人工核对/);
    assert.ok(!r.items.some(x=>x.label.includes('项明细合计')));
  }
});
test('unsupported formats require explicit consent and cannot fall through to a single default document',()=>{
  for(const [brief,label] of [['保存为旧稿.doc','Word'],['给我名单.xls','Excel'],['制作课件.PPT','旧版或含宏的 PPT'],['交付演示.pptm','旧版或含宏的 PPT']]){
    assert.throws(()=>contract({brief}),new RegExp(label));
    assert.deepEqual(contract({brief},{allowUnsupported:true}).unsupported,[label]);
  }
  assert.throws(()=>contract({brief:'做文档',requirements:{names:'甲.docm，乙.xlsm'}}),/Word、Excel/);
  for(const t of ['参考 Word 提纲，不必输出 Word','不需要 Word 和 Excel，只交付方案.md','导入 Excel 后生成网页','把 Word 和 Excel 转成网页','只需 Excel 可以打开的 CSV 表格','如何使用 Excel 公式','以 Word 文档为参考，给我一页网页'])
    assert.deepEqual(office(t).choices,[],t);
  assert.deepEqual(outputs('只需 Excel 可以打开的 CSV 表格').types,['csv']);
  assert.deepEqual(outputs('这份 Word 文件转为 PDF').types,['pdf']);
  assert.deepEqual(outputs('把 Word 转成 PDF').types,['pdf']);
  const a=office('交付方案.doc和预算.xls','方案.doc，预算.xls');
  assert.deepEqual(a.choices.map(x=>x.key),['word','excel']);
  assert.equal(a.nextNames,'方案.html，预算.csv');
  const changed={brief:a.nextBrief,requirements:{names:a.nextNames}};
  assert.equal(checkProduct(changed,files({'工作成果.md':'只有正文'})).ok,false);
  assert.equal(checkProduct(changed,files({'方案.html':'<html><body>团建</body></html>','预算.csv':'项目,金额\n车费,12'})).ok,true);
  assert.equal(office('给我一份提纲.doc和一份方案.doc').nextNames,'提纲.html，方案.html');
});
test('adjacent Chinese names, counts and corrected requests remain binding',()=>{
  for(const brief of ['做一份方案.md和一张团建预算.csv','分别交付方案.md和团建预算.csv','交付文件：方案.md、团建预算.csv']){
    assert.deepEqual(contract({brief}).names,['方案.md','团建预算.csv'],brief);
    assert.equal(checkProduct({brief},files({'方案.md':'只有正文'})).ok,false);
  }
  assert.deepEqual(outputs('基于 input.csv 写 report.html').names,['report.html']);
  assert.deepEqual(contract({brief:'导出两份 CSV'}).counts,{csv:2});
  assert.equal(checkProduct({brief:'导出两份 CSV'},files({'1.csv':'a\n1'})).ok,false);
  assert.equal(checkProduct({brief:'导出两份 CSV'},files({'1.csv':'a\n1','2.csv':'a\n2'})).ok,true);
  const item={brief:'给一份报告',changes:[{text:'改为 Word 旧稿.doc'}]};
  assert.throws(()=>contract(item),e=>e.pause.includes('Word'));
  item.changes.push({text:'改为通知.html'});
  assert.deepEqual(contract(item).names,['通知.html']);
});
test('file slices cover the requested records only, including the first row after the default cutoff',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Relay-materials-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const make=(n,width=1)=>{
    const filename=path.join(dir,'表格.csv');
    fs.writeFileSync(filename,'编号,私密,班级\n'+Array.from({length:n},(_,i)=>(i+1)+',隐去'+i+',班'+'级'.repeat(width)).join('\n'));
    const m=new Materials(),file=m.open(filename);
    return {m,file,get:(first,last,columns=[0,2])=>m.act(null,null,null,'preview',{handle:file.handle,first,last,columns})};
  };
  for(const n of [30,31,40]){
    const {m,file,get}=make(n);
    const start=get(1,30);
    assert.deepEqual(start.selection,{first:1,last:30,total:n,columns:[0,2]});
    assert.equal(table(start.text,',').length,31);
    assert.throws(()=>get(1,n+1),/起止行/);
    assert.throws(()=>get(1,n,[0,0]),/勾选/);
    const part=get(1,n);
    const j={members:['codex','dsh'],leader:'codex'};
    m.choose({},{sources:[{token:part.token,allow:['codex']}]},j);
    const records=selected(j,'codex').materials[0];
    assert.equal(table(records.text,',').length,n+1);
    assert.equal(table(records.text,',').at(-1)[0],String(n));
    assert.equal(selected(j,'dsh').materials,undefined);
    assert.doesNotMatch(JSON.stringify(j.sources),/私密|隐去/);
    assert.equal(m.act(null,null,null,'canRecut',{handle:file.handle,hash:file.hash}),true);
    validateSaved(j);j.sources[0].selection.last=n+1;assert.throws(()=>validateSaved(j));
  }
  const {get}=make(40,500);
  assert.throws(()=>get(1,40),/可先选第 1–23 行.*18,000/);
  assert.equal(get(24,40).selection.first,24);
});
test('expensive-model approval belongs to one job and to stages that can still run',()=>{
  const tuning={tools:{dsh:{final:{model:scope.pro}}}};
  const task={members:['dsh'],mode:'direct',leader:'dsh',reviewer:'dsh',steps:[],tuning};
  assert.deepEqual(scope.proStages(task),[]);
  consent.authorize(task,false,{reset:true});
  task.mode='team';assert.deepEqual(consent.required(task),['final']);
  assert.throws(()=>consent.authorize(task,false),/确认.*总验收/);
  assert.throws(()=>consent.guard(task,{model:scope.pro,stage:'final'}));
  consent.authorize(task,true);
  consent.guard(task,{model:scope.pro,stage:'final'});
  assert.throws(()=>consent.guard(task,{model:scope.pro,stage:'worker'}));
  assert.deepEqual(consent.required(structuredClone(task)),['final']);
  task.steps=[{owner:'dsh',phase:'verified'}];
  assert.deepEqual(scope.proStages(task,{tools:{dsh:{worker:{model:scope.pro},plan:{model:scope.pro}}}}),[]);
  assert.deepEqual(scope.proStages({...task,planOnly:true}),[]);
  task.stage='done';assert.deepEqual(scope.proStages(task),[]);
  assert.deepEqual(scope.proStages({...task,stage:'working',mode:'direct'},{tools:{dsh:{all:{model:scope.pro},direct:{model:'auto'}}}}),[]);
});
