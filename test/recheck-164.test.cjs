'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const intent=require('../desktop/ui/requests.js');
const money=require('../desktop/team/money-rules.cjs');
const questions=require('../desktop/team/questions.cjs');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const {Team}=require('../desktop/team/engine.cjs');
const fileRules=require('../desktop/team/file-rules.cjs');

function build(brief,files={},extra={}){
  const j={brief,sources:[],requirements:{},changes:[],replies:[],...extra,plan:{title:'核对交付'},product:{summary:'已交稿。',document:'请核对附件。',files:[]}};
  j.criteria=contract(j);
  for(const [name,text]of Object.entries(files))addFile(j.product.files,name,text);
  return j;
}
function pass(j){const c=checkProduct(j);a.ok(c.ok,c.errors.join('\n'));return c;}
function fail(j,reason){const c=checkProduct(j);a.equal(c.ok,false,j.brief);a.match(c.errors.join('\n'),reason);return c;}
function want(text,expected){
  const shape=o=>Object.fromEntries(o.types.map(t=>[t,o.counts?.[t]||1]));
  a.deepEqual(shape(intent.outputs(text)),expected,text);
  a.deepEqual(shape(build(text).criteria),expected,text);
}
const request='写一个活动介绍页（HTML）和一份报名表（Excel）。';
const sheet={'报名表.xlsx':'姓名,组别\n小明,阅读组'};
const page={'介绍.html':'<html><body>周六下午两点到阅览室。</body></html>'};
const letter={'通知.docx':'# 读书会\n周六下午两点到阅览室。'};
const script={'说明.docx':'# 活动说明\n请带一本书。'};
const play='把贪吃蛇做成网页，给我一份独立的 HTML，浏览器双击能玩。';
const game={'index.html':'<html><body>方向键移动<canvas></canvas><script>onkeydown=e=>document.body.dataset.key=e.key</script></body></html>'};

test('1.6.4 · 括号、用途、并列格式和参考资料不能互相覆盖',()=>{
  for(const s of [request,'写一个活动介绍网页（HTML）和一份报名表（Excel）。','请提供招新介绍页面 (HTML) 及报名表 (Excel)。','做一份介绍页（HTML），再交 Excel 报名表。']){
    want(s,{html:1,xlsx:1});pass(build(s,{...page,...sheet}));
    fail(build(s,page),/缺少Excel/);fail(build(s,sheet),/缺少网页/);
  }
  want('参考活动介绍页（HTML）和报名表（Excel），只交 PDF。',{pdf:1});
  want('介绍 HTML 和 Excel 怎么使用，只要文字。',{});
  want('如何制作活动介绍页（HTML）与报名表（Excel）？只写文字步骤。',{});
});
test('1.6.4 · 共同格式继承前文总份数，多种格式仍然分开算',()=>{
  for(const s of ['读书会要两个文件，通知和讲解稿，都做成 Word。','我要两份材料，邀请函、回执，均用 Word。','交付2个文件，通知和说明，统一保存为 Word。']){
    want(s,{docx:2});fail(build(s,letter),/需要 2 份/);pass(build(s,{...letter,...script}));
  }
  want('交两份文件，通知用 Word，活动汇报用 PPT。',{docx:1,pptx:1});
  want('参考两份材料，合并成一份 Word。',{docx:1});
});
test('1.6.4 · “独立的 HTML”描述同一网页，明确另给一份仍保留',()=>{
  for(const s of [play,'把活动做成网页，只交一份独立的 HTML。','做个网页，给我一个独立 HTML 文件即可。']){
    want(s,{html:1});pass(build(s,game));
  }
  want('做一份网页，另外再给一份独立 HTML。',{html:2});
  want('做个网页，另交一份独立的 HTML。',{html:2});
});
test('1.6.4 · 手动改份数与清单、快捷选择、验收同步',()=>{
  const s='请提交两份 Word 文件。',raw=intent.outputs(s);
  const settings={fileCounts:{docx:1}};
  a.deepEqual(fileRules.fields(settings),settings);
  const preview=intent.choices(raw,'',[],[],settings.fileCounts);
  a.equal(preview.rows[0].count,1);
  pass(build(s,letter,{requirements:settings}));
  fail(build('做一个活动通知。',letter,{requirements:{formats:['docx'],fileCounts:{docx:2}}}),/只收到 1 份/);
  pass(build(s,{...letter,...script},{requirements:{fileCounts:{docx:2}}}));
  a.equal(intent.askBudget('给我两份预算表。',[],[],[],[],{xlsx:1}),false);
  a.equal(intent.askBudget('给我一份预算表。',[],[],[],[],{xlsx:2}),true);
});
test('1.6.4 · 数量必须属于现有项目，不得抵消点名文件与必备字段',()=>{
  for(const fileCounts of [{docx:0},{xlsx:-1},{pdf:1.5},{pptx:13},{docx:'2'},{private:1},[],null]){
    a.throws(()=>fileRules.fields({fileCounts}),/份数/);
  }
  a.throws(()=>build('给我 Word。',{}, {requirements:{fileCounts:{xlsx:2}}}),/份数/);
  a.throws(()=>build('给我 Word 和 PDF。',{}, {requirements:{fileCounts:{docx:12}}}),/12/);
  a.throws(()=>build('给我两份 Word 文件。',{}, {requirements:{names:'a.docx,b.docx',fileCounts:{docx:1}}}),/文件名/);
  fail(build('交付两份 Excel。',sheet,{requirements:{columns:'教室',fileCounts:{xlsx:1}}}),/教室/);
});
test('1.6.4 · 暂停后只改数量，本机复核复用现稿，多人项目不会自行继续',async()=>{
  const j=Object.assign(build('读书会要两个文件，通知和讲解稿，都做成 Word。',letter),
    {id:'held',updated:'v2',mode:'team',stage:'paused',root:{id:'root',delivery:{}},events:[],turns:[{state:'completed'}],limit:1});
  j.checks=checkProduct(j);a.equal(j.checks.ok,false);
  const ctx={jobs:new Map([[j.id,j]])},stub={require:()=>ctx,save:()=>{},begin:()=>a.fail('禁止发起请求')};
  const run=f=>Team.prototype.act.call(stub,'correctOutput',{id:j.id,updated:j.updated,ignoredFiles:[],...f});
  const before=JSON.stringify(j);
  await a.rejects(run({fileCounts:{docx:3}}),/只收到/);
  await a.rejects(run({fileCounts:{docx:0}}),/份数/);
  await a.rejects(run({updated:'v0',fileCounts:{docx:1}}),/已变化/);
  a.equal(JSON.stringify(j),before);
  await run({fileCounts:{docx:1}});
  a.ok(j.checks.ok);a.ok(j.reuseDelivery);a.equal(j.stage,'paused');a.equal(j.turns.length,1);
  a.equal(j.limit,1);a.deepEqual(j.requirements.fileCounts,{docx:1});a.equal(j.criteria.counts,undefined);
  a.deepEqual(j.product,JSON.parse(before).product);
});
test('1.6.4 · 简单的空提纲退回，完整短句、明确要的提纲、预告和空白模板保留',()=>{
  const outline={'方案.docx':'# 新生读书会活动方案\n一、活动目的\n二、活动流程\n三、注意事项'};
  for(const file of [outline,{'方案.docx':'# 读书会安排'},{'方案.docx':'# 读书会\n## 目标\n## 地点'}])
    fail(build('交付一份 Word 活动方案。',file),/空提纲|缺少实际正文/);
  pass(build('交付一份 Word 方案提纲。',outline));
  pass(build('请给一份 Word 空白模板。',outline));
  pass(build('写一份 Word 活动通知。',letter));
  pass(build('交付一个 HTML 预告页。',{'index.html':'<html><body>敬请期待</body></html>'}));
});
test('1.6.4 · 没有玩法的静态游戏被指出，说明页允许，仅作静态检查',()=>{
  for(const body of ['<button>开始</button>方向键移动。','<canvas></canvas><script>/* addEventListener("keyup",f) */</script>','<button>开始</button><script type="application/json">{"x":"onkeydown=f"}</script>','<canvas></canvas><script>const demo=true;</script>']){
    const files={'index.html':'<html><body>'+body+'</body></html>'};
    fail(build(play,files),/操作逻辑/);
    pass(build('做一个贪吃蛇游戏介绍页，交付 HTML。',files));
  }
  pass(build(play,game));
  pass(build(play,{'蛇.html':'<html><body>方向控制<script>window.addEventListener("keydown", k=>console.log(k));throw new Error("not executed");</script></body></html>'}));
});
test('1.6.4 · 历史已确认版本仍可读，新交付纠正静态游戏和漏项',()=>{
  const old=build(play,{'旧.html':'<html><body><canvas></canvas></body></html>'});
  old.checks={revision:10,ok:true};
  a.ok(checkProduct(old,old.product,{saved:true}).ok);fail(old,/操作逻辑/);
  const missing=build(request,sheet);missing.criteria={names:[],types:[],columns:[],numbers:[]};missing.checks={revision:10,ok:true};
  a.ok(checkProduct(missing,missing.product,{saved:true}).ok);fail(missing,/缺少网页/);
});

const cash=j=>Object.fromEntries(money.overview(j).map(x=>[x.name,x.amount/100]));
const book=(lines,head='项目,数量,单价（元）,金额（元）')=>[head,...lines.map(([what,n,rate])=>[what,n,rate,n*rate].join(',')),'合计,,,'+lines.reduce((acc,[,n,v])=>acc+n*v,0)].join('\n');
const bill=(brief,rows,more)=>build(brief+'。请交一份 Excel 预算表。',{'经费.xlsx':book(rows)},more);
const base='活动总预算上限6000元。';
const sample=(item='打印费',price=200,rent=5600)=>bill(base+'其中'+item+'上限300元', [['场地',1,rent],[item,1,price]]);
test('1.6.4 · 16 个不同名称和新名词，换成超支只拦这一笔或总额，不把场地布置并入场租',()=>{
  for(const name of '奖品 小吃 茶歇 打印费 下午茶 物料费 音响租赁费 志愿者补贴 场地布置 布景费 横幅制作费 证书费 摄影费 文具费 海报印刷 快递费 书签刻字'.split(' ')){
    const j=sample(name),m=cash(j),key=name==='物料费'?'物料':name;
    a.deepEqual(m,{总额:6000,[key]:300});
    a.equal(pass(j).finance.sum,580000);
    const sub=fail(sample(name,350),/超出 50 元/);a.equal(sub.errors.length,1);
    a.ok(sub.errors[0].includes(key));a.equal(sub.finance.limit,600000);
    const total=fail(sample(name,200,5900),/超出 100 元/);a.equal(total.errors.length,1);
    a.equal(total.finance.sum,610000);
  }
});
test('1.6.4 · 直接说、追问后选单项、重载后详细答复都按原来的打印费核对',()=>{
  for(const answer of ['仅此项','仅打印费，打印费上限300元，总预算6000元。','仅打印费','全队总预算','仅此项，改为320元','仅打印费，改为320元']){
    const j=bill(base+'打印费这项最多300元',[['场地',1,5600],['打印费',1,350]]);
    a.throws(()=>money.verifyLimits(j,{ask:true}),e=>/打印费.*300 元/.test(e.waiting));
    a.throws(()=>questions.answers(j,{answer:'300'}),/范围/);
    questions.answers(j,{answer})();
    const restored=JSON.parse(JSON.stringify(j));
    money.verifyLimits(restored);
    const total=answer==='全队总预算',changed=answer.includes('320');
    a.deepEqual(cash(restored),total?{总额:300}:{总额:6000,打印费:changed?320:300},answer);
    fail(restored,total?/超出 5650 元/:changed?/打印费.*超出 30 元/:/打印费.*超出 50 元/);
  }
});
test('1.6.4 · 多次增补按项目独立计算，合并行、没写费用名与无法识别的费用留待核实',()=>{
  const j=sample();
  j.changes=[{id:'a',text:'打印费增加100元。'},{id:'a',text:'打印费增加100元。'},{id:'b',text:'总预算提高到7000元，打印费改为380元。'}];
  a.deepEqual(cash(j),{总额:7000,打印费:380});pass(j);
  for(const name of ['文具及打印','其他费用','物料（含打印费）']){
    const k=bill(base+'其中打印费封顶300元',[[name,1,600]]);
    a.match(pass(k).notes.join(''),/打印费.*待核实/);
  }
  const unnamed={brief:base+'其中这部分上限300元。',changes:[],replies:[]};
  a.equal(money.rules(unnamed).total.value,600000);a.throws(()=>money.verifyLimits(unnamed,{ask:true}),e=>!!e.waiting);
  const short=bill(base+'其中打印费不超过300元',[['打印',1,350]]);
  fail(short,/打印费.*超出 50 元/);
  const old=sample();old.checks={revision:10,ok:false};
  a.match(checkProduct(old,old.product,{saved:true}).errors.join(''),/超出 5500 元/);pass(old);
});
const hotel='全程总预算上限10000元。两间房住四晚，';
const nights=(price=280,other=6000)=>[['住宿（间夜）',8,price],['往返高铁（单程张）',8,other/8]];
test('1.6.4 · 同时列出全程、住宿小计与每间夜，按具体行的价格算超额',()=>{
  for(const phrase of ['房价每间每晚不超过250元','酒店每晚每间上限250元','住宿按每间每晚250元封顶','每间夜单价不超过250元','住宿不超过250元/间夜']){
    const j=bill(hotel+phrase,nights());
    a.deepEqual(cash(j),{总额:10000,住宿每间每晚:250},phrase);
    const c=fail(j,/每间每晚超出 30 元.*共超出 240 元/);a.equal(c.errors.length,1);
    a.equal(c.finance.limit,1000000);pass(bill(hotel+phrase,nights(250)));
  }
  const both=bill(hotel+'酒店住宿合计最多2000元。每间每晚不超过250元。',nights(280,8400));
  a.deepEqual(cash(both),{总额:10000,住宿:2000,住宿每间每晚:250});
  const c=fail(both,/住宿合计.*超出 240 元/);a.equal(c.errors.length,3);
  a.match(c.errors.join(''),/超出 640 元/);
});
test('1.6.4 · 每份和四份合计分别检查，票价、缺单位及无单价列不混淆',()=>{
  const b=hotel+'四份小吃每份最多12元，四份小吃合计上限60元。';
  const j=bill(b,[['下午小吃（份）',4,15]]);
  a.deepEqual(cash(j),{总额:10000,小吃每份:12,小吃:60});
  a.equal(fail(j,/每份超出 3 元.*共超出 12 元/).errors.length,1);
  fail(bill(b,[['小吃（份）',3,10],['小吃（份）',1,15]]),/每份超出 3 元/);
  fail(bill(hotel+'每张高铁票最高不超过500元',nights(280,4400)),/每张超出 50 元.*共超出 400 元/);
  for(const file of [book([['住宿',8,280]]),'项目,金额（元）\n住宿（间夜）,2240\n合计,2240']){
    const k=build(hotel+'每间每晚不超过250元。交一份 Excel 表。',{'预算.xlsx':file});
    const c=pass(k);a.match(c.notes.join(''),/每间每晚不超过 250 元.*尚未核对/);
    a.ok(!c.items.some(x=>x.ok&&/每间每晚/.test(x.label)));
  }
  a.deepEqual(cash({brief:hotel+'按每间夜280元的估算。AI费用上限1元。'}),{总额:10000});
});
test('1.6.4 · Excel 修改后只重算本机副本，原稿和总预算不变，单价与小计超额均可见',()=>{
  const j=bill(hotel+'住宿合计上限2000元，每间每晚不超过250元',nights(250));
  pass(j);
  const {read,compare}=require('../desktop/team/sheet-impact.cjs');
  const {spreadsheet}=require('../desktop/team/workbook.cjs');
  const file=j.product.files[0],encoded=JSON.stringify(file);
  const convert=s=>read(spreadsheet(file.name,s));
  const {impact}=compare(j,file,convert(file.text),convert(book(nights(280))),2);
  a.equal(impact.sum,800000);a.equal(impact.total,824000);a.equal(impact.delta,24000);
  a.match(impact.warning,/每间每晚超出 30 元/);a.match(impact.warning,/住宿合计.*超出 240 元/);
  a.equal(JSON.stringify(file),encoded);a.equal(cash(j).总额,10000);
});

test('1.6.4 · 格式写在括号里、并列文件分别保存，与仅参考旧稿分开',()=>{
  want('写一份活动介绍（Word），另附报名表（Excel）。',{docx:1,xlsx:1});
  want('写一份介绍社团的 Word 文档。',{docx:1});
  want('做一个活动介绍（PPT），另附一份报名表(Excel)。',{pptx:1,xlsx:1});
  want('两份文档(Word)加一份表格(Excel)',{docx:2,xlsx:1});
  for(const s of ['通知、讲解稿分别保存为Word文件。','要通知和讲解稿，都做成 Word。','两个文件通知和讲解稿分别做成 Word。'])want(s,{docx:2});
  want('把通知和讲解稿合并，交一份 Word 文件。',{docx:1});
  want('参考活动介绍（Word），只交一份 PDF。',{pdf:1});
  want('写一份 Word 文档，介绍如何制作网页。',{docx:1});
});
test('1.6.4 · “费用”全称、分句单列和无元字的明确单价保留各自上限',()=>{
  for(const s of ['打印费单列一行，预算上限300元','其中打印费，单独上限300元','打印费用上限300元'])a.deepEqual(cash({brief:base+s}),{总额:6000,打印费:300});
  const j=bill(base+'胶装费用不超过300元',[['胶装',1,350]]);
  fail(j,/胶装费.*超出 50 元/);a.equal(cash(j).总额,6000);
  a.deepEqual(cash({brief:base+'每份小吃最多12。'}),{总额:6000,小吃每份:12});
});

test('1.6.4 · 四份小吃的均价不能替每一份背书，均价本身超标仍拦住',()=>{
  const j=bill(base+'四份小吃每份不超过15元',[['小吃（份）均价',4,13]]);
  const c=pass(j);a.match(c.notes.join(''),/每份.*均价 13 元.*核对每一笔/);
  a.ok(!c.items.some(x=>x.ok&&/小吃每份/.test(x.label)));
  fail(bill(base+'四份小吃每份不超过12元',[['小吃（份）均价',4,13]]),/均价.*平均超出 1 元/);
});
test('1.6.4 · 未另报价的改道建议不跳过主行程人均核算，标价的备选仍须确认',()=>{
  const {verifyFigures}=require('../desktop/team/trip-figures.cjs');
  for(const [fallback,mistake]of [['停航改乘地铁，计入市内交通。',true],['免费步行，或者公交另加20元。',false],['免费步行，打车另付。',false]]){
    const bad=[],notes=[];
    verifyFigures([{name:'攻略.docx',ext:'docx',body:'费用合计9700元，全程人均2000元，预算余额500元。\n备选：'+fallback}],
      '4人旅行。备选方案要分清是否计价。',{sum:970000,limit:1000000},{people:4},false,
      (title,ok,error)=>{if(!ok)bad.push(error);},note=>notes.push(note),{headers:['项目','金额'],rows:[['合计','9700']]});
    a.equal(bad.length,mistake?2:0,fallback);a.match(notes.join(''),mistake?/原行程明细/:/待核对人均/);
  }
});
