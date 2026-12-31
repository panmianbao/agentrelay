'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const intent=require('../desktop/ui/requests.js');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {prepareProject}=require('../desktop/team/schedule.cjs');
const {addFile}=require('../desktop/team/product.cjs');
function makeFiles(content){
  const files=[];
  for(const [name,text] of Object.entries(content))addFile(files,name,text);
  return {files,summary:'请查看成品。',document:'请查看附件。',verification:'已整理。'};
}
const word='# 上海攻略\n先到外滩。',sheet='项目,数量,单价（元）,金额（元）\n车费,2,20,40\n合计,,,40';
function expect(brief,types,names=[],sources=[]){
  const a=intent.outputs(brief,sources);
  const b=contract({brief,sources:sources.map(name=>({name}))});
  for(const result of [a,b]){
    assert.deepEqual(result.names,names,brief+' · 文件');
    assert.deepEqual([...result.types].sort(),[...types].sort(),brief+' · 格式');
  }
}
test('普通说法能同时要到文档和可改价的工作表，无需指定后缀',()=>{
  for(const text of [
    '请给我一份文档和一份可改价的预算表','做一份上海旅行攻略文档，再附一张能修改单价的费用表。',
    '我要一份旅行攻略文档以及一份可编辑的预算明细表','帮我写一份旅行攻略文档和预算表',
    '给我一份 Word 旅行攻略和一份 Excel 预算表','分别制作 Word 文档、Excel 预算表',
    '交付物：一份文档 + 一份可以改价格的预算表','行程要一份文档，费用另做一张可调整单价的表格',
    '出行5天，给两个人做一份攻略文档，并给一份可改价的预算表。'
  ])expect(text,['docx','xlsx']);
  expect('帮我写一份旅行攻略文档，预算1万元',['docx']);
  expect('写一个贪吃蛇的简单小游戏',[]);
  const {advise}=require('../desktop/ui/work-intent.js');
  assert.equal(advise('给我一份通知文档和一份可改价的预算表。').mode,'team');
  assert.equal(advise('参考名单.xlsx和说明.docx，只写一段通知。').mode,'direct');
});
test('逐项拆开中英文文件名，保留名字本身的和、与、空格和目录',()=>{
  for(const join of ['和',' 和',' 和 ','与','以及','及','、','＋','，','\n','并附上']){
    expect('给我一份旅行攻略.docx'+join+'预算明细.xlsx',['docx','xlsx'],['旅行攻略.docx','预算明细.xlsx']);
  }
  expect('帮我写一份旅行攻略文档和预算明细.xlsx',['docx','xlsx'],['预算明细.xlsx']);
  expect('交付文件：方案.docx和预算.xlsx',['docx','xlsx'],['方案.docx','预算.xlsx']);
  expect('给我“上海 旅行.docx”和预算明细.xlsx',['docx','xlsx'],['上海 旅行.docx','预算明细.xlsx']);
  expect('给我旅行攻略文档 和预算明细.xlsx',['docx','xlsx'],['预算明细.xlsx']);
  expect('查看原稿.pptx、旧表.xls，给我一份文档，请勿另做表格。',['docx']);
  expect('提交“和平与发展.xlsx”和“和谐.docx”',['xlsx','docx'],['和平与发展.xlsx','和谐.docx']);
  expect('请生成和平.xlsx 和《上海 与 杭州.docx》',['xlsx','docx'],['和平.xlsx','上海 与 杭州.docx']);
  expect('输出 上海行程_v2.docx 和 budget2027.xlsx',['docx','xlsx'],['上海行程_v2.docx','budget2027.xlsx']);
  expect('请交付 src/game.js、index.html 和说明.md',[],['src/game.js','index.html','说明.md']);
});
test('原始资料、附件与转换的来源均不进入交付清单',()=>{
  expect('根据旧表.xlsx生成旅行攻略.docx和预算明细.xlsx',['docx','xlsx'],['旅行攻略.docx','预算明细.xlsx']);
  expect('把报名名单.xlsx整理成通知.docx和预算表.xlsx',['docx','xlsx'],['通知.docx','预算表.xlsx']);
  expect('请读取 行程.docx 和 报价.xlsx，只给我一段建议。',[]);
  expect('参考一份文档和一张预算表，帮我写一份旅游攻略文档。',['docx']);
  expect('根据附件里的 Word 文档和 Excel 表格，生成一份 PDF 文件。',['pdf']);
  expect('导入旧.xlsx和旧.docx，再交付一份文档和一份可改价的预算表。',['docx','xlsx']);
  expect('旧表.xlsx 是原始资料，给我一段通知。',[],[],['旧表.xlsx']);
  expect('请交付旧表.xlsx。',['xlsx'],['旧表.xlsx'],['旧表.xlsx']);
  expect('以名单.xlsx为参考，生成通知.docx。',['docx'],['通知.docx']);
  expect('从 input.csv 提取名单，交付 report.html',[],['report.html']);
  expect('帮我将 Word 文档转换为 PDF',['pdf']);
  assert.equal(intent.office('参考课件.pptx和名单.xls，写一份旅游攻略文档。').choices.length,0);
});
test('拒绝表格、只要正文或在正文排表时不会硬要一个工作簿',()=>{
  for(const text of ['周末旅行预算3000元，只要一段建议，不用表格','不要 Word 和 Excel，也不需要 PPT，就写一段话',
    '不需要预算表或文档。','帮我算下预算，交通费 300 元，餐费 500 元。',
    '教我如何制作 Excel 预算表','读取我提供的文档，写个简单通知','列出一份预算明细，在回复里用表格展示'])expect(text,[]);
  for(const text of ['帮我写一份旅行攻略文档，不要表格','不要预算表，只给我一份攻略文档。','给一份文档，不需要 Excel、PPT。',
    '给我一份文档，里面用表格列出预算。','给我一份文档，预算表放在正文里。','提供一份含预算表的旅行攻略文档',
    '给我旅行文档和预算表，但不要表格。'])expect(text,['docx']);
  expect('不要文档，只给我一份可编辑的预算表。',['xlsx']);
  expect('只需 Excel 可以打开的 CSV 表格',['csv']);
  expect('请生成一份 PDF 文档和一份 CSV 预算表。',['pdf','csv']);
});
test('替代格式先征得同意，输入原稿、明确排除项和文件名不会被误换',()=>{
  const brief='参考原稿.pptx，做一份旅行攻略文档和一份PPT。';
  assert.deepEqual(contract({brief}).types,['docx','pptx']);
  assert.deepEqual(intent.office(brief).choices,[]);
  const oldRequest='参考原稿.pptx，做一份旅行攻略文档和课件.ppt。';
  const alt=intent.office(oldRequest);
  assert.deepEqual(alt.choices.map(x=>x.key),['legacySlides']);
  assert.match(alt.nextBrief,/原稿\.pptx/);
  assert.throws(()=>contract({brief:oldRequest}),/PPT/);
  const rules=contract({brief:alt.nextBrief,requirements:{names:alt.nextNames}});
  assert.ok(rules.types.includes('docx'));assert.deepEqual(rules.names,['课件.pptx']);
  assert.equal(intent.office('生成一份文档，不要表格和 PPT').choices.length,0);
  assert.equal(intent.office('交付“和平与发展.pptx”和“预算.xls”').nextNames,'和平与发展.pptx，预算.csv');
});
test('自然语言的份数按交付物分组，格式别名不重复计算',()=>{
  const two='交付两份旅行攻略文档和一张可改价的预算表。';
  assert.deepEqual(contract({brief:two}).counts,{docx:2});
  assert.deepEqual(contract({brief:'给我一份行程文档和一份酒店文档'}).counts,{docx:2});
  assert.equal(contract({brief:'给我一份 Word 文档和一张 Excel 预算表。'}).counts,undefined);
  assert.equal(checkProduct({brief:two},makeFiles({'攻略.docx':word,'预算表.xlsx':sheet})).ok,false);
  assert.equal(checkProduct({brief:two},makeFiles({'攻略.docx':word,'攻略二.docx':word,'预算表.xlsx':sheet})).ok,true);
});
test('直接做、协作和草稿以同一清单验收，少交一份或交错类型均不能通过',()=>{
  const brief='帮我做一份上海旅游攻略，要求给我一份文档和一份可改价的预算表。';
  const ctx={jobs:new Map(),materials:{choose(_ctx,_fields,j){j.sources=[];}}};
  const prefs={leader:'codex',reviewer:'codex',members:['codex']};
  for(const mode of ['direct','team'])for(const draft of [false,true]){
    if(!draft)assert.throws(()=>prepareProject(ctx,{brief,mode},prefs),/先补充/);
    const j=prepareProject(ctx,{brief:draft?brief:brief+'只做估算。',mode},prefs,draft);
    assert.deepEqual(j.criteria.types,['docx','xlsx']);
    const only=checkProduct(j,makeFiles({'攻略.docx':word,'预算.csv':sheet}));
    assert.equal(only.ok,false);assert.match(only.errors.join(' '),/Excel/);
    assert.equal(checkProduct(j,makeFiles({'预算.xlsx':sheet})).ok,false);
    assert.equal(checkProduct(j,makeFiles({'攻略.docx':word,'预算.xlsx':sheet})).ok,true);
  }
});
test('手动调整只有一个同名选项，取消一个名称不会残留同一自动格式或放宽其他条件',()=>{
  const brief='给我旅行攻略.docx 和预算明细.xlsx';
  assert.deepEqual(intent.inferred(brief).map(v=>v.key),['name:旅行攻略.docx','name:预算明细.xlsx']);
  const j={brief,ignoredFiles:['name:预算明细.xlsx']};
  assert.deepEqual(contract(j).names,['旅行攻略.docx']);
  assert.deepEqual(contract(j).types,['docx']);
  assert.equal(checkProduct(j,makeFiles({'旅行攻略.docx':word})).ok,true);
  assert.equal(checkProduct({...j,requirements:{names:'指定.xlsx'}},makeFiles({'旅行攻略.docx':word})).ok,false);
});
test('变更金额、人数和交付项各自生效，保留无关要求',()=>{
  const revise=(...changes)=>contract({brief:'请交付攻略.docx和预算.xlsx',changes:changes.map(text=>({text}))});
  assert.deepEqual(revise('人数改为4人，预算增加5000。').names,['攻略.docx','预算.xlsx']);
  assert.deepEqual(revise('不要表格了。').names,['攻略.docx']);
  assert.deepEqual(revise('不要攻略.docx，其他不变').names,['预算.xlsx']);
  assert.deepEqual(revise('预算表改成 CSV。').types,['docx','csv']);
  assert.deepEqual(revise('预算表改成 CSV。').names,['攻略.docx']);
  assert.deepEqual(revise('再给我一份说明文档').counts,{docx:2});
  assert.deepEqual(revise('只要正文').types,[]);
  assert.deepEqual(revise('另加一份 PPT','无需 PPT，其他不变。').names,['攻略.docx','预算.xlsx']);
});
test('旧版已验收的原稿另存时使用当时的交付清单，仍然核对文件和数字',()=>{
  const brief='给我一份文档和一份可改价的预算表';
  const old={brief,criteria:{names:[],types:['docx'],numbers:[],columns:[]},product:makeFiles({'旧稿.docx':word})};
  assert.equal(checkProduct(old,old.product,{saved:true}).ok,true);
  assert.equal(checkProduct(old).ok,false);
  assert.equal(checkProduct(old,makeFiles({'错误.md':'只有正文'}),{saved:true}).ok,false);
  old.criteria.numbers=[{label:'总人数',value:5}];
  assert.equal(checkProduct(old,old.product,{saved:true}).ok,false);
});
test('数量不会误用人数，用户明确排除项、指定格式和资料前缀各自有效',()=>{
  expect('请给我提供一份从北京出发的旅行攻略文档，附预算表。',['docx','xlsx']);
  expect('制作一份文档，在文档里用表格展示价格，不单独提供表格。',['docx']);
  expect('请提交新名单.xlsx',['xlsx'],['新名单.xlsx'],['名单.xlsx']);
  expect('收到旧表.xlsx，只要一条群通知。',[]);
  expect('参考名单.xlsx、行程.docx，提供一份文档，不必另外做表格',['docx']);
  expect('Word 和 Excel 不要，只要 PDF',['pdf']);
  expect('做一份贪吃蛇小游戏，单文件网页。',['html']);
  assert.equal(intent.outputs('给我两个人住的行程文档').counts.docx,undefined);
  for(const brief of ['请交两个文件：攻略.docx和预算.xlsx','请给我两份成品：一份文档和一份可改价的预算表']){
    assert.equal(contract({brief}).counts,undefined);
    assert.equal(intent.items(intent.outputs(brief)).length,2);
  }
});
test('断网也能玩是实际的网页验收条件，缺文件或依赖外部脚本不能通过',()=>{
  for(const term of ['电脑断网也能直接玩','没网也可以打开','无网络时照样玩','不用联网','离线运行']){
    const j={brief:'写个贪吃蛇小游戏，做成单文件 index.html，'+term+'。'};
    assert.deepEqual(contract(j).names,['index.html']);
    assert.equal(contract(j).offline,true);
    assert.equal(checkProduct(j,makeFiles({'index.html':'<html><body><canvas></canvas><script src="https://example.org/game.js"></script></body></html>'})).ok,false);
    assert.equal(checkProduct(j,makeFiles({'index.html':'<html><body><canvas></canvas></body></html>'})).ok,false);
    assert.equal(checkProduct(j,makeFiles({'index.html':'<html><body><canvas></canvas><script>onkeydown=e=>document.body.dataset.key=e.key</script></body></html>'})).ok,true);
  }
});
test('新一版调整沿用条件在前后端一致，本次明确追加仍须交付',()=>{
  const edition={terms:[{status:'use',text:'再附一张可以改价的预算表。'},{status:'skip',text:'提供 PDF'}]};
  const j={brief:'给我一份攻略文档',edition,ignoredFiles:['type:xlsx']};
  const text=require('../desktop/team/carry.cjs').request(j);
  const preview=intent.adjusted(intent.outputs(text),j.ignoredFiles);
  assert.deepEqual(contract(j).types,preview.types);
  assert.deepEqual(contract(j).types,['docx']);
  assert.deepEqual(contract({...j,changes:[{text:'再加一张预算表'}]}).types,['docx','xlsx']);
});
test('新要求中“只要正文”可撤掉自动要求，不能撤掉手动指定的文件',()=>{
  const brief='帮我写一份行程文档和预算表，算了，只要正文。';
  expect(brief,[]);
  assert.deepEqual(contract({brief,requirements:{names:'行程.docx'}}).names,['行程.docx']);
  expect('请制作一份包含预算表和注意事项的行程文档',['docx']);
  expect('使用 Microsoft Word 撰写一篇文档',['docx']);
  expect('一份行程文档和一份可以调整日期的行程表',['docx','xlsx']);
  expect('旅行攻略里列出行程表和预算金额。',[]);
});
