'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const intent=require('../desktop/ui/requests.js');
const pre=require('../desktop/ui/preflight.js');
const {advise}=require('../desktop/ui/work-intent.js');
const {windows,headings}=require('../desktop/team/trip-dates.cjs');
const {refreshTitle}=require('../desktop/team/revisions.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const money=require('../desktop/team/money-rules.cjs');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {verifyFigures}=require('../desktop/team/trip-figures.cjs');
const {prepareProject}=require('../desktop/team/schedule.cjs');
const all=['docx','pptx','xlsx'];
const brief='做一份上海旅行攻略，先来2个人，再加2个人，从北京出发，全队总预算10000元，1月1日至5日，五天四晚。只做估算。攻略用 Word，汇报用 PPT，经费用 Excel。列出每日安排。';
const words='# 上海四人美食旅行\n全队4人，5天4晚，总预算10000元。\n## 行程\n费用合计9800元（含预备金），人均2450元，预算余额200元。\n'+
 [1,2,3,4,5].map((d,i)=>'## 1月'+d+'日｜'+['到达','散步','合影','参观','返程'][i]+'\n全队在上海共同活动。').join('\n');
const book='项目,数量,单价（元）,金额（元）,备注\n住宿,8,280,2240,两间双人房共住4晚\n其他,1,7060,7060,含交通\n预备金,1,500,500,备用\n合计,,,9800,全队4人';
function make(text=brief,files={'行程.docx':words,'演示.pptx':words,'支出.xlsx':book},extra={}){
  const j={brief:text,...extra,plan:{title:'上海旅行'},product:{summary:'已整理',document:'请查看文件。',files:[]}};
  j.criteria=contract(j);
  for(const [k,v] of Object.entries(files))addFile(j.product.files,k,v);
  return j;
}
function trial(word=words,ppt=words,spec=brief,sheet=book){
  return checkProduct(make(spec,{'行程.docx':word,'演示.pptx':ppt,'支出.xlsx':sheet}));
}
const errors=(...args)=>trial(...args).errors.join('。');
function figures(text,settings={}){
  const errors=[],notes=[],checks=[];
  const {people=4,sum=980000,limit=1000000,alternate=false}=settings;
  verifyFigures([{name:'旅行.docx',body:text}],'全队出行',{sum,limit},{people},alternate,(label,ok,error)=>{checks.push(label);if(!ok)errors.push(error);},s=>notes.push(s));
  return {errors:errors.join('。'),notes:notes.join('。'),checks};
}
test('1.6.1 · 分别指定形式，不能用正文顶替 Word、PPT、Excel',()=>{
  const s='帮我写个活动方案，方案用 Word，汇报用 PPT，经费用 Excel。';
  const j=make(s,{'工作成果.md':'请查看附件。'});
  a.deepEqual(j.criteria.types,all);
  a.deepEqual(intent.outputs(s).types,all);
  a.equal(checkProduct(j).errors.filter(t=>t.includes('缺少')).length,3);
  a.equal(advise(s).mode,'team');
});
test('1.6.1 · 汇报用的 PPT 与输入名单、教程和禁用格式分开',()=>{
  for(const s of ['交付一份Word通知和一份汇报用PPT。','整理读书会名单，参考名单.xlsx，输出Word通知和汇报用PPT，不用新表格。']){
    a.deepEqual(intent.outputs(s).types,['docx','pptx']);a.equal(advise(s).mode,'team');
    a.match(checkProduct(make(s,{'通知.docx':'# 读书会\n下周六，请到学校阅览室。'})).errors.join(''),/pptx/);
  }
  for(const s of ['方案用 Word 里的数据，不要新表格。','参考名单.xlsx，不用 Word 和 PPT。','我有 Word 和 Excel。','请给我 PPT 大纲，不要幻灯片。','介绍一下怎么用 Excel。'])
    a.deepEqual(intent.outputs(s).types,[],s);
  a.deepEqual(intent.outputs('用 Excel 里的数据做一份汇报用 PPT').types,['pptx']);
});
test('1.6.1 · 同份清单重述不加份数，另做和不同版本仍需足件',()=>{
  const one='做个可改价的预算表和汇报PPT，方案用Word。请交付Word、PPT和Excel。';
  a.deepEqual(intent.outputs(one).counts,{});
  a.deepEqual(new Set(intent.outputs(one).types),new Set(all));
  a.equal(intent.outputs('做两份不同版本的 PPT').counts.pptx,2);
  a.equal(intent.outputs('给我一份 PPT，再做一份 PPT。').counts.pptx,2);
  a.equal(intent.outputs('交付一份Word，另做一份Word。').counts.docx,2);
  a.equal(intent.outputs('请生成 A.docx 和 B.docx').names.length,2);
});
test('1.6.1 · 单文件 HTML 仅在明确要求时指定名字，拒绝漏交、外链和独立脚本',()=>{
  const s='贪吃蛇小游戏用 HTML 单文件交付，不要 Word、PPT 或 Excel。';
  const file='<html><body><canvas></canvas><script>onkeydown=e=>document.body.dataset.key=e.key</script></body></html>';
  a.deepEqual(intent.outputs(s),{names:[],types:['html'],counts:{}});
  a.equal(checkProduct(make(s,{'蛇.html':file})).ok,true);
  for(const files of [{'文字.md':'已完成'},{'蛇.html':file,'蛇2.html':file},{'蛇.html':file,'蛇.js':'const x=2'},
    {'蛇.html':file.replace('<script>','<script src="main.js">')},{'蛇.html':file.replace('<script>','<script src="https://example.org/x.js">')}]){
    a.equal(checkProduct(make(s,files)).ok,false);
  }
  a.match(checkProduct(make('写贪吃蛇，断网能运行，只给一个 index.html。',{'蛇.html':file})).errors.join(''),/index.html/);
});
test('1.6.1 · 选择成品后模式建议和验收一致，保存草稿不修改原文或金额',()=>{
  const s='写一份 Word 通知。',raw=intent.outputs(s);
  a.equal(advise(s).mode,'direct');
  const chosen=intent.toggle(raw,'',[],[],'pptx',true);
  const view=intent.choices(raw,'',chosen.ignored,chosen.formats);
  a.equal(advise(s,view.current).mode,'team');a.equal(view.current.length,2);
  const ctx={jobs:new Map(),materials:{choose(c,o,j){j.sources=[];}}};
  const j=prepareProject(ctx,{brief:s,feeFen:0,requirements:{formats:chosen.formats}},{leader:'codex',members:['codex'],reviewer:'codex'},true);
  a.deepEqual(j.criteria.types,['docx','pptx']);a.equal(j.brief,s);a.equal(j.feeFen,0);
  a.throws(()=>contract({brief:s,requirements:{formats:['exe']}}),/交付格式/);
  a.throws(()=>contract({brief:s,requirements:{formats:'docx'}}),/交付格式/);
  a.throws(()=>contract({brief:s,requirements:{formats:['__proto__']}}),/交付格式/);
});
test('1.6.1 · 显式名称与数量锁定，取消勾选后可恢复，变更晚于起始选择',()=>{
  const raw=intent.outputs('给我两份Word和PPT。');
  const a1=intent.toggle(raw,'',[],[],'docx',false);
  a.deepEqual(intent.selected(raw,a1.ignored,a1.formats).types,['pptx']);
  const a2=intent.toggle(raw,'',a1.ignored,a1.formats,'docx',true);
  a.equal(intent.selected(raw,a2.ignored,a2.formats).counts.docx,2);
  a.equal(intent.choices(raw,'会议.docx',[],[]).rows[0].locked,true);
  a.deepEqual(intent.toggle(raw,'会议.docx',[],[],'docx',false).ignored,[]);
  const j=contract({brief:'写通知',requirements:{formats:['pdf','docx']},changes:[{text:'不要 PDF，另给我 PPT。'}]});
  a.deepEqual(j.types,['docx','pptx']);
});
test('1.6.1 · 同句追加、分次追加、明确最终数、覆盖、房间和未确定人数',()=>{
  for(const [words,expected] of [
    [['先来2个人，再加2个人'],4],[['先来两人','再加两人'],4],[['2人','朋友两个要加入，也是1男1女，预算增加5000。'],4],
    [['2个人，后来又来了2个人。'],4],[['两人再加两人再加三人'],7],[['2人，再加2人，最终4人'],4],
    [['2人，最终4人（含新增2人）'],4],[['4人，改成2人'],2],[['4人','每间住2人，可能再来2人。'],4],
    [['4人，每房可住2人，入住2间。'],4],[['4人，再加2人待定'],4],[['我和两个朋友'],3],[['2名大人和1名儿童'],3],[['两大一小'],3]
  ])a.equal(pre.facts(words).people,expected,words.join('。'));
});
test('1.6.1 · 口语旅行需要追问，已知预算不重复追问，模型费不算旅费',()=>{
  for(const s of ['帮我做份上海攻略，文档加PPT，再弄个能调价格的表。','我们寝室周末去上海玩，帮我们规划一下，出个PPT和预算表。']){
    const result=pre.inspect(s,intent.outputs(s));a.ok(result.trip);a.deepEqual(result.questions.map(t=>t.id),['days','people','origin','budget']);
    a.ok(intent.outputs(s).types.includes('xlsx'));
  }
  const s='上海旅游攻略，我和两个朋友从北京出发，五天，三个人总共7500元，预算表和PPT都要。';
  a.deepEqual(pre.inspect(s).questions,[]);a.equal(money.rules({brief:s}).total.value,750000);
  a.ok(pre.inspect('我和两个朋友从北京去上海玩五天，做旅游攻略，AI费用不超2元。').questions.some(q=>q.id==='budget'));
  for(const s of ['写一个贪吃蛇小游戏','写一份旅行通知','帮我润色这段话，周末去上海玩，帮我安排。'])a.equal(pre.travel(s),false);
});
test('1.6.1 · 确认变化后修正主标题里的美食摄影人数，不改原计划、双人房或双人游戏',()=>{
  const j={brief:'从北京去上海玩五天，做旅行攻略，2人。',changes:[{id:1,text:'再加2个人'}],plan:{title:'北京往返上海2人美食摄影之旅｜双人房'}};
  refreshTitle(j);a.equal(j.currentTitle,'北京往返上海4人美食摄影之旅｜双人房');
  a.match(j.plan.title,/2人/);
  a.match(errors(words,words.replace('四人美食','双人美食')),/全队人数/);
  a.equal(trial(words.replace('四人美食','双人房与四人美食')).ok,true);
});
test('1.6.1 · 三件套同时核对人均、余额，指出具体错误与正确金额',()=>{
  a.equal(trial().ok,true,errors());
  a.match(errors(words,words.replace('人均2450','人均4900')),/演示\.pptx.*4900.*2450/);
  a.match(errors(words.replace('预算余额200','预算还剩1200')),/行程\.docx.*1200.*200/);
  a.match(errors(words,words,brief,book.replace('含交通','人均4900元')),/支出\.xlsx.*2450/);
  a.match(errors(words,words.replace('四人美食','双人美食'),brief.replace('，五天四晚','')),/全队人数/);
});
test('1.6.1 · 金额以分计算，万元、四舍五入、刚好花完与超支方向',()=>{
  for(const [s,c] of [['人均2,450.00元，预算剩余200元',{}],['人均0.25万元',{sum:1000000}],
    ['预算余额0元',{sum:1000000}],['超支120元',{sum:1012000}],['预算余额-120元',{sum:1012000}],
    ['人均33.33元',{sum:10000,people:3}],['人均33.34元',{sum:10001,people:3}],['人均约33元',{sum:10001,people:3}],
    ['预算还剩1万元',{sum:0}]]){
    const r=figures(s,c);a.equal(r.errors,'',s);a.ok(r.checks.length,s);
  }
  for(const [s,c] of [['人均33.32元',{sum:10000,people:3}],['超支200元',{}],['还剩120元',{sum:1012000}],['结余1元',{sum:1000000}]]){
    a.ok(figures(s,c).errors,s);
  }
});
test('1.6.1 · 餐饮、每人每天和单项金额不按全程均摊，歧义须标为待核对',()=>{
  a.equal(figures('餐费人均100元，门票人均80元，餐饮每人每天100元。').errors,'');
  for(const s of ['儿童价另算，人均1800元。','不含预备金人均1800元。','分摊不均，人均1800元。','两套报价，人均1800元。','人民币与美元混合，人均1800元。']){
    const r=figures(s);a.ok(r.notes,s);a.equal(r.errors,'');
  }
  a.ok(figures('人均1800元。',{alternate:true}).notes);
});
test('1.6.1 · 行程真实日期与跨年、闰年、错误范围、重复日期',()=>{
  for(const s of ['1月1日到5日','1月1日至1月5日','1.1-1.5','2026-01-01至2026-01-05'])a.equal(windows([s]).trip.dates.length,5,s);
  a.deepEqual(windows(['12月31日到1月2日']).trip.dates.map(d=>d.date),['12月31日','1月1日','1月2日']);
  a.equal(windows(['2028年2月28日到3月1日']).trip.dates.length,3);
  a.equal(windows(['2月28日到3月1日']).trip.unclear,true);
  a.equal(windows(['2026年2月30日到3月1日']).trip.unclear,true);
  a.equal(headings('1.1-1.5\n票价3.20元。').length,0);
  a.match(errors(words,words.replace('1月3日','1月8日')),/缺少 1月3日.*超出日期范围 1月8日/);
  a.match(errors(words.replace('1月3日','1月2日')),/重复 1月2日/);
  a.match(errors(words,words.replace(/1月([34])日/g,(_,d)=>'1月'+(7-Number(d))+'日')),/顺序与行程不一致/);
});
test('1.6.1 · 住宿晚数有依据才核对，未明示不把五天当成四晚',()=>{
  const no=brief.replace('五天四晚','五天'),bad=words.replace('5天4晚','5天1晚');
  a.match(errors(words,bad,no),/住宿晚数互相矛盾/);
  a.match(errors(words,bad,no+'1月1日入住，5日退房。'),/住宿晚数.*4晚/);
  a.equal(windows(['入住12月30日，退房1月2日']).hotel.dates.length,4);
  a.equal(trial(bad,bad,no,book.replace('共住4晚','共住1晚')).ok,true);
});
test('1.6.1 · 严格页数按实际版面核对，历史验收原稿仍可另存',()=>{
  const s='做一份严格10页的 PPT。',j=make(s,{'展示.pptx':words});
  a.match(checkProduct(j).errors.join(''),/严格 10 页.*实际/);
  a.equal(checkProduct(j,j.product,{saved:true}).ok,true);
  a.equal(intent.pageTarget('PPT 至多 10 页'),undefined);
  const old=make('帮我写个活动方案，方案用 Word，汇报用 PPT，经费用 Excel。',{'工作成果.md':'正文。'});
  old.criteria={names:[],types:[],numbers:[],columns:[]};
  a.equal(checkProduct(old).ok,false);a.equal(checkProduct(old,old.product,{saved:true}).ok,true);
});