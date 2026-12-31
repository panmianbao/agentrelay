'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const intent=require('../desktop/ui/requests.js');
const pre=require('../desktop/ui/preflight.js');
const money=require('../desktop/team/money-rules.cjs');
const questions=require('../desktop/team/questions.cjs');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {prepareProject}=require('../desktop/team/schedule.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const {Team}=require('../desktop/team/engine.cjs');

function job(brief,files={},extra={}){
  const j={brief,requirements:{},sources:[],changes:[],replies:[],...extra,plan:{title:'核对交付'},product:{summary:'本轮成果。',document:'请核对附件。',files:[]}};
  j.criteria=contract(j);
  for(const [name,text] of Object.entries(files))addFile(j.product.files,name,text);
  return j;
}
function types(text,expected){
  const j=job(text),shape=r=>Object.fromEntries(r.types.map(t=>[t,r.counts?.[t]||1]));
  a.deepEqual(shape(j.criteria),expected,text);a.deepEqual(shape(intent.outputs(text)),expected,text);
}
function pass(j){const checks=checkProduct(j);a.ok(checks.ok,checks.errors.join(' '));return checks;}
function fail(j,reason){const checks=checkProduct(j);a.equal(checks.ok,false);a.match(checks.errors.join(' '),reason);return checks;}
const web='请制作一张招新介绍网页，另给 Excel 报名表。';
const sheet={'报名表.xlsx':'编号,姓名,意向部门\n1,待填写,待填写'};
const page={'招新.html':'<!doctype html><html><body><h1>摄影社纳新</h1><p>周五下午三点在图书馆集合，填写报名表即可。</p></body></html>'};
const snake='做一份本机离线可玩的网页版贪吃蛇，方向键控制，给我一个 HTML 文件。';
const game={'index.html':'<html><body><p>方向键移动，空格暂停。</p><canvas></canvas><script>onkeydown=e=>document.body.dataset.key=e.key;throw new Error("never execute")</script></body></html>'};
const budget='团建总预算上限6000元。给优胜队买奖品，合计不超过300元。提交Excel预算表。';
function bill(brief,rows,more){
  const total=Object.values(rows).reduce((a,b)=>a+b,0);
  return job(brief,{'经费.xlsx':['项目,金额（元）',...Object.entries(rows).map(r=>r.join(',')),'合计,'+total].join('\n')},more);
}
const award=(gift=200,total=5800)=>job(budget,{'经费.xlsx':'项目,数量,单价（元）,金额（元）\n场地,1,'+(total-gift)+','+(total-gift)+'\n奖品,4,'+gift/4+','+gift+'\n合计,,,'+total});
const amounts=(brief,extra)=>Object.fromEntries(money.overview({brief,...extra}).map(x=>[x.name,x.amount/100]));
test('1.6.3 · 介绍网页与报名表是两份文件，少任何一件都不能交付',()=>{
  for(const b of [web,'请帮摄影社制作一个介绍网页，再交一份报名表（Excel）。','做一份 HTML 网页介绍社团，再给一份 Excel 报名表。']){
    types(b,{html:1,xlsx:1});fail(job(b,sheet),/缺少.*网页/);fail(job(b,page),/缺少Excel/);pass(job(b,{...page,...sheet}));
  }
});
test('1.6.3 · 制作介绍页与介绍制作方法、参考附件、内容嵌入区分开',()=>{
  types('介绍如何做网页，只给文字。',{});
  types('参考报名表，只做网页。',{html:1});
  types('给我做一份介绍网页的 PPT。',{pptx:1});
  types('参考报名表（Excel），只交介绍网页。',{html:1});
  types('写一份团建策划书和一个可编辑的幻灯片，预算附单独的 Excel 表。',{docx:1,pptx:1,xlsx:1});
  types('写一份团建策划书和一个可编辑的幻灯片，策划书用 PDF。',{pdf:1,pptx:1});
  types('帮忙写一份团建策划书，只要正文。',{});
});
test('1.6.3 · 限额同时保留，奖品和整场预算分别检查，临界金额可通过',()=>{
  a.deepEqual(amounts(budget),{总额:6000,奖品:300});
  pass(award());pass(award(300,6000));
  fail(award(400),/奖品.*超出 100 元/);fail(award(200,6200),/超出 200 元/);
  a.equal(fail(award(400,6200),/奖品/).errors.length,2);
});
test('1.6.3 · 小吃没有独立行时不拿所有餐饮对比，列明后按小吃合计核对',()=>{
  for(const phrase of ['下午每人挑一样小吃，四份共不超过60元','四份小吃共不超过60元','下午买小吃，合计最多60元']){
    const b='全队总预算上限10000元。'+phrase+'。请给我 Excel 预算表。';
    a.deepEqual(amounts(b),{总额:10000,小吃:60});
    for(const meal of ['餐饮','餐费（含小吃）','餐饮及小吃','餐饮+小吃']){
      const notes=pass(bill(b,{交通:7700,[meal]:2200})).notes;
      a.match(notes.join(' '),/小吃.*待核实/);
    }
    pass(bill(b,{交通:7700,餐饮:2140,小吃:60}));
    fail(bill(b,{交通:7700,餐饮:2140,小吃:70}),/小吃.*超出 10 元/);
    fail(bill(b,{交通:8000,餐饮:2200}),/超出 200 元/);
  }
});
test('1.6.3 · 明细项目的加减与总额、模型费用、数量互不影响',()=>{
  const text='全队总预算上限5000元，下午小吃上限50元，AI费用上限2元。';
  const changes=[{id:'one',text:'追加5000元。'},{id:'one',text:'追加5000元。'},{text:'小吃增加10元。'}];
  a.deepEqual(amounts(text,{changes}),{总额:10000,小吃:60});
  a.deepEqual(amounts(text,{changes:[{text:'总预算提高到10000元。'},{text:'减少500元'}]}),{总额:9500,小吃:50});
  a.deepEqual(amounts('总预算不超过6000元，奖品总预算上限300元。'),{总额:6000,奖品:300});
  a.deepEqual(amounts('给我一份Excel预算上限6000元'),{总额:6000});
  a.deepEqual(amounts('小吃预算从50元改到60元，房价每晚300元。总预算上限6000元。'),{总额:6000});
  a.deepEqual(amounts('全程总预算上限10000元。第一天餐费上限500元。'),{总额:10000,第1天餐费:500});
});
test('1.6.3 · 未明确的四份先询问，不能把一个没写用途的数字当整场限额',()=>{
  for(const [answer,expected] of [['仅此项',{总额:6000,单项待核实:60}],['全队总预算',{总额:60}],['这四份小吃',{总额:6000,小吃:60}]]){
    const j=job('团建总预算上限6000元。四份共不超过60元。');
    a.throws(()=>money.verifyLimits(j,{ask:true}),e=>/四份.*60 元.*全队总预算/.test(e.waiting));
    a.throws(()=>questions.answers(j,{answer:'60'}),/范围/);
    a.equal(j.replies.length,0);a.equal(money.rules(j).total.value,600000);
    questions.answers(j,{answer})();money.verifyLimits(j);
    a.deepEqual(amounts(j.brief,j),expected);
  }
});
test('1.6.3 · 网页用途与格式合并，另一个、再给一个或明确两份仍分别核对',()=>{
  types(snake,{html:1});pass(job(snake,game));
  types('做一个介绍网页，给我一个 HTML 文件。',{html:1});
  for(const b of ['做一个网页，另给一个 HTML 文件。','给我一份 HTML，再给一份 HTML。','给我两个 HTML 文件。','做一个网页，另一个网页展示排名。']){
    types(b,{html:2});fail(job(b,game),/只收到 1 份/);pass(job(b,{...game,...page}));
  }
  fail(job(snake,{'index.html':'<html><body>游戏<script src="other.js"></script></body></html>'}),/单文件|依赖/);
});
test('1.6.3 · 除去介绍语，文件名本身以“是”开头仍完整保留',()=>{
  const names=['上海4人旅行攻略.docx','是夏天.pptx','旅费.xlsx'];
  for(const head of ['文件名分别是','文件名分别为','文件名依次是','文件名分别是：']){
    const text=head+names.join('、')+'。';
    a.deepEqual(job(text).criteria.names,names,text);
    a.deepEqual(intent.outputs(text).names,names,text);
  }
  a.deepEqual(job('文件名为「是你.docx」。').criteria.names,['是你.docx']);
  fail(job('文件名分别是招新.html、报名表.xlsx。',sheet),/缺少指定文件 招新/);
});
test('1.6.3 · 备注是原文件要求，不能自己多加一份预算表',()=>{
  const list='交付 Word、PPT 和 Excel。';
  const b=list+'三份文件预算明细表末行的备注请写清改价后以合计为准。';
  types(b,{docx:1,pptx:1,xlsx:1});
  types('提交一份 Excel 预算表。预算表的合计行写清改价后以表格合计为准。',{xlsx:1});
  types('请交付两份 Excel 预算表。',{xlsx:2});
  const pair=job(list,{}, {changes:[{text:'三份文件预算明细表末行的备注请写清改价后以合计为准。'}]});
  a.equal(intent.items(pair.criteria).reduce((n,t)=>n+t.quantity,0),3);
});
const ppt={'新生.pptx':'# 校园生活\n## 欢迎各位新生\n内容正在准备中，稍后补充。'};
const teaser={'index.html':'<html><head><title>贪吃蛇</title></head><body><h1>贪吃蛇</h1><p>游戏正在准备中，敬请期待。</p><script>/*模拟很多字*/</script></body></html>'};
test('1.6.3 · 符合格式但只有占位文字时拦截，原稿可供继续',()=>{
  fail(job('请写一份新生入学 PPT。',ppt),/只有占位/);
  fail(job('请写一份新生入学 PPT。不要空白模板。',ppt),/只有占位/);
  fail(job(snake,teaser),/只有占位.*游戏/);
  fail(job('给我一个 HTML 文件。',{'index.html':'<html><body><h1>Welcome</h1><p>Coming soon</p></body></html>'}),/只有占位/);
  fail(job('写一份Word通知。',{'通知.docx':'# 通知\n正文待补充。'}),/占位/);
  fail(job('做一份PPT与一张空白表格，报名表格式为 Excel。',{...ppt,...sheet}),/只有占位/);
});
test('1.6.3 · 短通知、明确要求的空白模板与预告页可交付',()=>{
  pass(job('做一份 Word 通知。',{'通知.docx':'# 通知\n请各班同学于周三下午三点到图书馆报到。'}));
  pass(job('交付一份 PPT 空白模板。',ppt));
  pass(job('做一个预告页，只显示“敬请期待”，交付 HTML 文件。',teaser));
  const partial=pass(job('给我 Word 通知。',{'通知.docx':'# 开学\n周五下午三点东门见。\n其他事项稍后补充。'}));
  a.match(partial.notes.join(' '),/部分文字.*核实/);
});
test('1.6.3 · 已知往返两地、日期和预算，不再重复追问',()=>{
  const text='4个人，北京往返上海，1月1日至1月5日，共5天，预算10000元，做份旅行攻略。';
  for(const route of ['北京往返上海','北京 ↔ 上海','从北京往返上海']){
    const out=pre.inspect(text.replace('北京往返上海',route));
    a.deepEqual(out.route,{from:'北京',to:'上海'});a.deepEqual(out.questions,[]);
  }
  for(const phrase of ['当地往返酒店','高铁往返上海','往返车票']){
    const out=pre.inspect(text.replace('北京往返上海',phrase));
    a.equal(out.route,undefined);a.ok(out.questions.some(q=>q.id==='origin'));
  }
});
test('1.6.3 · 主动要求先问人数时可存草稿，开始前必须回答，估算也不能跳过',()=>{
  const ctx={jobs:new Map(),materials:{choose(_,__,j){j.sources=[];}}};
  const options={leader:'codex',reviewer:'codex',members:['codex']};
  const brief='做一份全班上海五日游方案，从北京出发，全队预算上限1万元。请先确认人数。';
  for(const mode of ['direct','team']){
    for(const b of [brief,brief+'只做估算。','组织班级团建。开始前请先问我人数。']){
      a.deepEqual(pre.inspect(b).questions.map(q=>[q.id,q.required]),[['people',true]]);
      a.throws(()=>prepareProject(ctx,{brief:b,mode},options),/确认人数.*尚未发送/);
      a.doesNotThrow(()=>prepareProject(ctx,{brief:b,mode},options,true));
      for(const v of ['40','40人','四十人','共40人','40位同学']){
        const reply=pre.answer('people',v);
        a.equal(pre.facts([reply]).people,40,reply);
        a.doesNotThrow(()=>prepareProject(ctx,{brief:b+reply,mode},options));
      }
    }
  }
  a.ok(!pre.inspect('按估算即可，不要先确认人数。').questions.some(q=>q.required));
});
test('1.6.3 · 旧版已保存成果仍可另存，未保存的新稿不能绕过当前核对',()=>{
  const j=job(web,sheet);
  j.criteria={...j.criteria,types:['xlsx']};j.checks={revision:9,ok:true};
  a.equal(checkProduct(j,j.product,{saved:true}).ok,true);
  fail(j,/网页/);
  const old=job('做一个HTML游戏。',teaser);old.checks={revision:9,ok:true};
  a.ok(checkProduct(old,old.product,{saved:true}).ok);fail(old,/占位/);
  const b=award();b.checks={revision:9,ok:false};
  a.match(checkProduct(b,b.product,{saved:true}).errors.join(' '),/超出 5500 元/);
  pass(b);
});
test('1.6.3 · 复查旧错误不能放松原要求，不增加用量，不发起模型，不改已完成记录',async()=>{
  const j=Object.assign(award(),{id:'old',updated:'v1',root:{id:'root',delivery:{}},checks:{revision:9,ok:false},mode:'team',stage:'paused',events:[],turns:[{state:'completed'}],limit:1});
  const ctx={jobs:new Map([['old',j]])},stub={require:()=>ctx,save:()=>{},begin:()=>a.fail('must not invoke')};
  const act=fields=>Team.prototype.act.call(stub,'recheckOriginal',{id:'old',updated:'v1',...fields});
  await a.rejects(act({updated:'stale'}),/项目已变化/);
  const before=JSON.stringify(j.product);
  await act({ignoredFiles:['type:xlsx']});
  a.equal(j.checks.ok,true);a.equal(j.ignoredFiles,undefined);a.equal(j.stage,'paused');
  a.equal(j.turns.length,1);a.equal(j.limit,1);a.equal(JSON.stringify(j.product),before);
  j.checks={revision:9,ok:false};j.product=award(400).product;
  await a.rejects(act({}),/超出 100 元/);
  j.stage='done';await a.rejects(act({}),/已变化/);
});
test('1.6.3 · 幻灯片时间、比例和链接中的冒号不会被当成分栏标志',()=>{
  const deck=require('../desktop/team/powerpoint.cjs');
  for(const line of ['下午约15:00回方浜中路，每人自选一样。','上午9：30开始','比例1:2混合','下午3 : 15见','https://example.invalid/res']){
    const text='# 当日安排\n## 1月3日\n'+line+'\n第二行补充具体地点。';
    const first=deck.layout(text)[1].blocks[0];
    a.equal(first.label,'',line);a.equal(first.value,line);
    const bytes=deck.presentation(text);
    deck.verify(bytes,text);a.ok(JSON.stringify(deck.readSlides(bytes)).includes(line));
  }
  for(const line of ['集合：下午约15:00','集合｜下午约15:00']){
    const b=deck.layout('# 当日安排\n## 出行\n'+line+'\n周五出发。')[1].blocks[0];
    a.equal(b.label,'集合');a.equal(b.value,'下午约15:00');
  }
});

test('1.6.3 · 单套预算附免费备用活动仍核对人均和余额，多套报价保留提醒',()=>{
  const {verifyFigures}=require('../desktop/team/trip-figures.cjs');
  function probe(summary,extra='',form='备选方案要分清是否计价。',alternate=false,table={headers:['项目','金额'],rows:[['合计','9700']]}){
    const checks=[],errors=[],notes=[];
    verifyFigures([{name:'行程.docx',body:'每日备选不增加门票费。\n备选（免费）：雨天拍倒影。\n'+extra+'\n'+summary}],
      '4人出游。'+form,{sum:970000,limit:1000000},{people:4},alternate,
      (label,ok,error)=>{checks.push(label);if(!ok)errors.push(error);},v=>notes.push(v),table);
    return {checks,errors,notes};
  }
  const correct=probe('人均2425元，余额300元。');
  a.equal(correct.checks.length,2);a.equal(correct.errors.length,0);a.deepEqual(correct.notes,[]);
  const wrong='人均2420元，预算余额320元。';
  a.equal(probe(wrong).errors.length,2);
  for(const q of [probe(wrong,'备选：公交加20元。'),probe(wrong,'','两套报价，备选方案要分清是否计价。'),
    probe(wrong,'','采用备选方案。'),probe(wrong,'',undefined,true),probe(wrong,'儿童票另算。'),probe(wrong,'',undefined,false,null)]){
    a.equal(q.checks.length,0);a.match(q.notes.join(' '),/待核对人均/);
  }
});
