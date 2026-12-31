'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const intent=require('../desktop/ui/requests.js');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const money=require('../desktop/team/money-rules.cjs');
const {verifyFigures}=require('../desktop/team/trip-figures.cjs');
const {spreadsheet}=require('../desktop/team/workbook.cjs');
const {read,compare}=require('../desktop/team/sheet-impact.cjs');
const office=['docx','pptx','xlsx'];
const classroom='周五班会材料要有演讲稿（Word）、汇报（PPT）和预算表（Excel）。';
const single='请交付一个能在浏览器离线运行的网页版小游戏，只有一个 HTML 文件。';
const base='从北京出发去上海旅行，4人，2天1晚，1月1日至1月2日，总预算1000元。攻略用 Word，汇报用 PPT，经费用 Excel。';
const body='# 上海出游\n全队4人，2天1晚，总预算1000元。\n'+
  '**经费速览**：计划开销760元，预备金40元，费用合计（含预备金）800元。\n全程人均200元，预算余额200元。\n'+
  '## 1月1日 外滩\n全队小计660元：住宿560元＋餐饮100元。\n'+
  '## 1月2日 返程\n全队100元：早饭25元＋午餐75元。\n'+
  '## 住宿说明\n两间房，按每间夜280元估算。\n## 支出说明\n每日小计不含预备金，预算余额200元。';
const book='项目,数量,单价（元）,金额（元）,备注\n住宿,2,280,560,两间夜\n餐饮,2,100,200,两天\n预备金,1,40,40,备用\n合计,,,800,含预备金';
const page='<html><body>在本地打开即可查看内容。</body></html>';
const remote=page.replace('</body>','<img src="https://example.invalid/picture.png"></body>');
const bundle=(word=body,deck=body,table=book)=>({'攻略.docx':word,'汇报.pptx':deck,'花销.xlsx':table});
function job(brief=base,files=bundle(),more={}){
  const j={brief,...more,plan:{title:'核对成品'},product:{summary:'提交成果。',document:'请查看附件。',files:[]}};
  j.criteria=contract(j);
  for(const [name,text] of Object.entries(files))addFile(j.product.files,name,text);
  return j;
}
const errors=(...args)=>checkProduct(job(...args)).errors.join('。');
function same(brief,types,counts={}){
  const seen=intent.outputs(brief),spec=contract({brief});
  for(const x of [seen,spec]){
    a.deepEqual([...x.types].sort(),[...types].sort(),brief);
    a.deepEqual(x.counts||{},counts,brief);
  }
}
test('1.6.2 · 括号给出的格式必须全部交齐，普通文字不能顶替三份文件',()=>{
  for(const text of [classroom,'班会需要演讲稿(Word)、汇报(PPT)和预算表(Excel)。','要有策划书（Word）、汇报（PPT）和报价单（Excel）。']){
    same(text,office);
    const reason=errors(text,{'正文.md':'请大家周五开班会。'});
    for(const f of office)a.match(reason,new RegExp(f));
  }
  a.equal(errors(classroom,bundle()),'');
});
test('1.6.2 · 参考文件、排除项和要提交的清单分别计算',()=>{
  same('参考演讲稿（Word）、汇报（PPT）和预算表（Excel），只交 PDF。',['pdf']);
  same('不要演讲稿（Word）、汇报（PPT）和预算表（Excel）。',[]);
  same('用Word里的人数算经费，预算表用Excel，汇报用PPT。',['xlsx','pptx']);
  same('参考预算表（Excel）写成演讲稿（Word）。',['docx']);
  same('参考这些材料，给我一份演示文稿（PPT），不做 Excel。',['pptx']);
});
test('1.6.2 · 口语指令与重复交付清单，不把重述算成新文件',()=>{
  same('材料分三份，社团策划书用Word、汇报用PPT、经费用Excel，各一份。最后交Word、PPT和Excel。',office);
  for(const word of ['另给','再给','另交'])same('制作一张通知网页，'+word+' Excel 报名表，别做 PPT。',['html','xlsx']);
  same('交付两张不同的 HTML 网页。',['html'],{html:2});
  same('给我一份 HTML，再给一份 HTML。',['html'],{html:2});
  same('给我两份演讲稿（Word），一份汇报（PPT）。',['docx','pptx'],{docx:2});
});
test('1.6.2 · 只问步骤不用生成文件，文字模式也可中途调整',()=>{
  const ask='我想知道怎么把Word转成PPT，给文字步骤就行，不用生成任何文件。';
  same(ask,[]);
  a.deepEqual(contract({brief:classroom,changes:[{text:ask}]}).types,[]);
  same('不用生成任何文件。后来改主意了，请交一份 PPT。',['pptx']);
  same('给我一个网页，文字说明不要单独做文件。',['html']);
  a.deepEqual(contract({brief:ask,requirements:{formats:['pdf']}}).types,['pdf']);
});
test('1.6.2 · 网页和 HTML 可说明同一份成品，单文件仍须能独立加载',()=>{
  for(const s of [single,'做一个离线网页，只交一份HTML 文件。','做一个网页版小游戏，最后给我一个 HTML 文件。']){
    same(s,['html']);
    const game=page.replace('</body>','<button onclick="this.textContent=Number(this.textContent)+1">0</button></body>');
    a.equal(errors(s,{'游戏.html':game}),'');
  }
  for(const files of [{'游戏.html':page,'帮助.html':page},{'游戏.html':remote},{'游戏.html':page,'游戏.js':'// 单独依赖'},{'游戏.html':page.replace('</body>','<img src="logo.png"></body>')}]){
    a.match(errors(single,files),/单文件|单个 HTML/);
  }
});
test('1.6.2 · 后加离线要求、取消要求、沿用要求、回答中补充，按用户确认顺序核对',()=>{
  const brief='交付 index.html，做一个活动网页。',files={'index.html':remote};
  const off={text:'请支持离线运行。'},free={text:'不用支持离线，改为联网运行。'};
  a.equal(errors(brief,files),'');
  for(const more of [{changes:[off]},{changes:[off,{text:'可以联网查资料。'}]},{replies:[{answer:'断网也能用。'}]},{edition:{terms:[{status:'use',...off}]}}])
    a.match(errors(brief,files,more),/离线/);
  a.equal(errors(brief,files,{changes:[off,free]}),'');
  a.match(errors(brief,files,{changes:[off,free,off]}),/离线/);
});
test('1.6.2 · 同一句改为最终数或累计加减，金额保留到分',()=>{
  for(const [brief,amount] of [['预算从5000元提高到10000元',10000],['预算5000元再增加5000元',10000],['总预算从五千元调整到一万元',10000],['总预算5000元上调至1万',10000],['预算上限从10000元降至8500元',8500],['原来经费1000元减少500再减少300元',200],['预算0.10元加0.20元',0.3]]){
    const r=money.rules({brief});a.equal(r.total?.value,Math.round(amount*100),brief);a.equal(r.unknown.length,0);
  }
  const j={brief:'总预算不超过5,000元再加500元'};
  a.equal(money.rules(j).total.hard,true);
  a.equal(money.overview(j)[0].delta,50000);
  const change={id:9,text:'预算从5500元提高到7500元，再加500元'};
  a.equal(money.rules({...j,changes:[change,change]}).total.value,800000);
});
test('1.6.2 · 调整分项不增加全队预算，模型费、人数、假设和币种要分开',()=>{
  const start='总预算上限5000元，';
  for(const suffix of ['AI 费用上限1元提高到2元','模型费用上限从1元增加到2元','AI 费用上限1元，再加1元','增加2个人','预算表增加3列','如果预算增加500元','可能再加1000元']){
    a.equal(money.rules({brief:start+suffix}).total.value,500000,suffix);
  }
  const r=money.rules({brief:start+'住宿上限从1200元调至1600元，餐费上限100元再加30元'});
  a.equal(r.total.value,500000);
  a.deepEqual(r.parts.map(p=>[p.name,p.value]),[['住宿',160000],['餐费',13000]]);
  a.equal(money.rules({brief:start+'增加200美元'}).unknown.length,1);
  a.equal(money.rules({brief:'旅行预算50元再减少51元'}).unknown.length,1);
});

test('1.6.2 · 人均和余额可使用人民币符号、千分位、完整金额字段',()=>{
  const probe=(s,alternatives=false)=>{
    const bad=[],notes=[],all=[];
    verifyFigures([{name:'演示稿.pptx',body:s}],'四人上海游',{sum:984000,limit:1000000},{people:4},alternatives,
      (item,ok,error)=>{all.push(item);if(!ok)bad.push(error);},v=>notes.push(v));
    return {bad:bad.join('。'),notes,all};
  };
  for(const s of ['全程人均￥4,920，预算余额160元。','人均费用4,920。','全程人均人民币4920','人均 CNY 4920.00','人均 RMB4920']){
    a.match(probe(s).bad,/2460/,s);
  }
  for(const s of ['预算余额￥1,600','还剩￥900.50。','预算余额1600，待核实。'])a.match(probe(s).bad,/160/);
  for(const s of ['全程人均￥2,460，预算余额¥160.00。','人均2460元，剩余160元。']){
    const r=probe(s);a.equal(r.bad,'');a.equal(r.all.length,2);
  }
  for(const s of ['餐费人均100元，餐饮每天人均450元。','人均3份，剩余2人。','若预算余额100元就取消。','美食人均80元；可玩3次。'])a.equal(probe(s).bad,'',s);
  a.ok(probe('人均￥4900',true).notes.length);
});
test('1.6.2 · 标题后的计划开销和预备金需与表格一致，指明错误的文件',()=>{
  a.equal(errors(base,bundle()),'');
  a.match(errors(base,bundle(body.replace('开销760','开销780'))),/攻略\.docx.*计划开销.*780.*760/);
  a.match(errors(base,bundle(body,body.replace('计划开销760','计划开销750'))),/汇报\.pptx.*750.*760/);
});
test('1.6.2 · 当天小计、算式和全程计划开销分别核对',()=>{
  a.match(errors(base,bundle(body.replace('小计660','小计760'))),/攻略\.docx.*760.*660/);
  a.match(errors(base,bundle(body,body.replace('住宿560','住宿5600'))),/汇报\.pptx.*5700/);
  const swapped=body.replace('660元：住宿560','760元：住宿660');
  a.match(errors(base,bundle(swapped)),/2 天小计.*860.*760/);
  a.equal(errors(base,bundle(body.replace('住宿560元＋餐饮100元','住宿560元起＋餐饮100元左右'))),'');
  a.equal(errors(base,bundle(body.replace('住宿560元＋餐饮100元','住宿优惠后560元＋餐饮100元'))),'');
});
test('1.6.2 · 只有唯一可比的间夜单价才比较，旧价与假设不能参与验收',()=>{
  const wrong=body.replace('每间夜280元','每间夜380元');
  a.match(errors(base,bundle(wrong)),/攻略\.docx.*380.*花销\.xlsx.*280/);
  a.equal(errors(base,bundle(body+'\n若每间夜350元，需另算。')),'');
  a.equal(errors(base,bundle(wrong,body,book.replace('两间夜','两晚打包价'))),'');
  a.equal(errors(base,bundle(wrong+'分开住，每晚不同。')),'');
});
test('1.6.2 · 改价以本机可见单元格重算，查找原稿中的单价、日程、人均和余额',()=>{
  const j=job(),f=j.product.files[2];
  const old=spreadsheet(f.name,f.text),before=read(old);
  const changed=read(spreadsheet(f.name,book.replace('280,560','400,800').replace('800,含','1040,含')));
  const {impact}=compare(j,f,before,changed,3);
  a.equal(impact.total,104000);a.match(impact.warning,/40 元/);
  const [word,ppt]=impact.documents;
  a.ok(word.hits.some(x=>/间夜/.test(x.text)));
  a.ok(word.hits.some(x=>/住宿560/.test(x.text)));
  a.ok(word.hits.some(x=>/每日小计/.test(x.text)));
  a.ok(word.hits.some(x=>/人均200/.test(x.text)));
  a.ok(ppt.pages.length>=4);
  a.ok(!word.hits.some(x=>/早饭25/.test(x.text)));
  a.equal(f.text,book);a.deepEqual(j.product.files.map(f=>f.text),[body,body,book]);
});
test('1.6.2 · 旧版已保存的成果沿用原验收清单，新交付才使用新规则',()=>{
  const j=job(classroom,{'正文.md':'已保存正文。'});
  j.criteria=contract({brief:'只要文字。'});
  a.equal(checkProduct(j,j.product,{saved:true}).ok,true);
  a.equal(checkProduct(j).ok,false);
  const old=job('预算上限从1000元改为600。提交一份 Excel。',{'花销.xlsx':book});
  a.equal(checkProduct(old,old.product,{saved:true}).ok,true);
  a.match(checkProduct(old).errors.join(''),/高于|超出/);
  a.equal(checkProduct(job()).revision,12);
});

test('1.6.2 · “包含”列出的三种办公成果都必须交付，参考与正文举例不算成品',()=>{
  const phrase='帮我做上海旅行攻略，包含 Word 攻略、PPT 汇报、Excel 预算表。';
  for(const s of ['包含','包括','内容包括'])same(phrase.replace('包含',s),office);
  same('活动材料包括 Word、PPT 和 Excel。',office);
  a.match(errors(phrase,{'汇报.pptx':body,'费用.xlsx':book}),/Word/);
  same('给我一份 PPT，里面包含 Word 教程。',['pptx']);
  same('参考已有的 Word 攻略，做一份汇报用的 PPT。',['pptx']);
});
test('1.6.2 · 交付要求与另行指定的参考材料分开',()=>{
  same('一份 Word，一份 Excel，都只作为参考。请给一份 PPT。',['pptx']);
  same('请给我一份 Word，原有的 PPT 和 Excel 都只作为参考。',['docx']);
  same('请做一份 Word，PPT 和 Excel 都只作为参考。',['docx']);
  same('做一份 Word，PPT 和 Excel 不要重复交。',['docx']);
  same('预算表（Excel）作为参考，请交付演讲稿（Word）和汇报（PPT）。',['docx','pptx']);
  same('一份预算表（Excel）仅供参考。只交一份 PDF。',['pdf']);
  same('请交付一份预算表（Excel）作为参考。',['xlsx']);
  same('演讲稿（Word）用作参考，请把费用另做成 Excel。',['xlsx']);
  same('演讲稿（Word）和汇报（PPT）要交付，另给预算表（Excel）。',office);
});
test('1.6.2 · 区分独立文档、明细表与正文中的表格',()=>{
  same('旅行攻略用文档，明细用表格，再做一份可编辑的 PPT 汇报。',office);
  same('活动方案用文档，费用用表格。',['docx','xlsx']);
  same('给我一份文档，明细用表格列出。',['docx']);
  same('做一份文档，费用用表格展示在文内。',['docx']);
  same('旅行攻略用文档，明细用表格写在正文里。',['docx']);
});
test('1.6.2 · 只要文字步骤和不要交文件，两个说法都能取消附件',()=>{
  for(const q of ['怎么把 Word 转成 PPT？','怎么把 Excel 做成 PPT？只给我步骤。','请只用文字告诉我怎么从 Excel 做 PPT。','只给操作步骤，告诉我如何从 Excel 做 PPT。'])same(q,[]);
  same('怎么把 Word 转成 PPT？另外帮我做一份 PDF。',['pdf']);
  for(const end of ['不要交任何文件','不用交付任何文件','不用给我任何文件','不需要生成文件'])
    same('请只用文字告诉我怎么从 Excel 做 PPT，'+end+'。',[]);
  same('不用交任何文件。后来改成要一份 Word。',['docx']);
  same('请做一份 PPT，操作步骤不用交文件。',['pptx']);
});
test('1.6.2 · “涨到”表示调整到最终金额，不会让单价或模型费覆盖总额',()=>{
  for(const phrase of ['今年房价涨到10000元','目前单价提高到10000元','每间每晚涨到500元'])
    a.equal(money.rules({brief:'旅行预算上限5000元，'+phrase}).total.value,500000);
  for(const s of ['旅行的预算从5000元涨到10000元。','总预算上限从五千元涨至一万元。','总预算原来15000元跌至10000元。','总预算 10000 元，房价从 280 元涨到 320 元。','总预算 10000 元，AI 费用从 1 元涨到 2 元。','总预算10000元，如果预算涨到12000元就改行程。']){
    a.equal(money.rules({brief:s}).total?.value,1000000,s);
  }
});
test('1.6.2 · 单个网页的 CSS 本地图片也要内嵌，允许页面内引用和数据图片',()=>{
  const sheet=url=>page.replace('</body>','<script>let score=0;document.addEventListener("keydown",()=>document.title=String(++score))</script><style>.box{background-image:url('+url+')}</style></body>');
  for(const source of ['bg.png',' ../img/bg.webp ','"bg.jpg"'])a.match(errors(single,{'游戏.html':sheet(source)}),/单文件/);
  for(const source of ['#logo','data:image/png;base64,dGVzdA==','"data:image/png;base64,dGVzdA=="'])a.equal(errors(single,{'游戏.html':sheet(source)}),'');
});
