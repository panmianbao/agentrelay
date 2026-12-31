'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const money=require('../desktop/team/money-rules.cjs');
const {checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const {printedTotals}=require('../desktop/team/amounts.cjs');
const {prepareProject}=require('../desktop/team/schedule.cjs');
const {nextRound}=require('../desktop/team/next-round.cjs');
const intent=require('../desktop/ui/requests.js');
const mock={materials:{choose(ctx,fields,j){j.sources=[];}}};
const prefs={leader:'codex',members:['codex'],reviewer:'codex',models:{}};
function request(brief,...changes){return {brief,changes:changes.map((text,i)=>({id:i+1,text}))};}
const parse=(...args)=>money.rules(request(...args));
function audit(j,bodies,summary='请查看成品。'){
  const files=[];
  for(const [name,text] of Object.entries(bodies))addFile(files,name,text);
  return checkProduct({...j,product:{files,summary,document:'请查看附件。',verification:'已整理。'}});
}
const tour=request('从北京到上海，1.1-1.5，2个人，1男1女，预算5000，吃美食拍照。',
  '朋友两个要加入，也是1男1女，它们一起住，预算增加5000。找点能4个人一起的活动');
const word=['# 上海四人旅行','5天4晚 · 4人 · 2间房','| 项目 | 金额（元） |','|---|---:|','| 车票 | 4800 |','| 住宿 | 2080 |',
 '| 其他 | 2720 |','| 预备金 | 400 |','| 合计 | 10000 |','费用合计（含预备金）：10,000 元','预算目标：10000元'].join('\n');
const book='项目,数量,单价（元）,金额（元）\n车票,8,600,4800\n住宿,8,260,2080\n其他,4,680,2720\n预备金,1,400,400\n合计,,,10000';
test('上海变更按事件重算，读取、恢复和再次检查不改变用户原话或余额',()=>{
  const snapshot=JSON.stringify(tour);
  for(let i=0;i<6;i++){
    const [r]=money.overview(JSON.parse(snapshot));
    assert.equal(r.amount,1000000);assert.equal(r.delta,500000);
    assert.match(r.text,/原有 5,000 元，追加 5,000 元，现为 10,000 元/);
  }
  assert.equal(JSON.stringify(tour),snapshot);
});
test('追加、减少和替换的口径不同，保留原有硬上限和分项',()=>{
  const old='总预算不超过 5,000 元，餐费最多 1000 元';
  for(const [text,n] of [['增加 2,000',7000],['预算增加到 2,000',2000],['预算增加至2000元',2000],['追加2000元',7000],
    ['减少500',4500],['减少到500元',500],['预算下调至3000',3000],['改为9000元',9000],['总预算再加一千元',6000]]){
    const r=parse(old,text);assert.equal(r.total.value,n*100,text);assert.ok(r.total.hard);assert.equal(r.parts[0].value,100000);
  }
  assert.equal(parse(old,'预算增加2000','预算减少500','预算改为9000','预算追加20.05').total.value,902005);
  assert.equal(parse('预算0.10元','预算增加0.20元').total.value,30);
  assert.equal(parse(old,'餐费预算追加200元').parts[0].value,120000);
});
test('不会把建议、人数、其他款项、输出长度、AI 费和轮数改动加到项目预算',()=>{
  for(const c of ['如果预算增加300元','能否把预算改为8000元？','预算不要再加500元','预算不增加300元','增加2个人','预算增加3页',
    'AI 服务费上限2元','模型预算追加1元','输出上限2000字','预算表增加2行','已付金额2000元','计划开销4800元','已支付费用500元','AI 增加 2 轮']){
    const r=parse('预算5000元',c);assert.equal(r.total.value,500000,c);assert.deepEqual(r.unknown,[],c);
  }
});
test('缺基数、混币和人均歧义均在派发前提问，明确答案消除歧义',()=>{
  for(const [base,c] of [['旅行','预算增加5000元'],['旅行','增加2000元'],['预算5000','人均预算追加100'],
   ['人均预算1000元','预算增加500元'],['预算5000元','总预算增加20美元'],['预算5000','预算追加€50'],
   ['预算5000','预算降低6000元'],['总预算上限5000元','预算减少6000元']]){
    const j=request(base,c);j.replies=[];
    assert.throws(()=>money.verifyLimits(j,{ask:true}),e=>!!e.waiting,c);
    assert.throws(()=>money.verifyLimits(j,{ask:true}));assert.equal(j.questions.length,1);
    require('../desktop/team/questions.cjs').answers(j,{answer:'7,000元'})();
    assert.doesNotThrow(()=>money.verifyLimits(j),c);assert.equal(money.rules(j).total.value,700000);
  }
});
test('变更后明确补充的金额生效，恢复不会将以前的增量挪到回答之后',()=>{
  const j=request('预算5000','预算增加500','预算增加1000');
  j.replies=[{text:'现在的总预算？',answer:'6200元',afterChange:1}];
  assert.equal(money.rules(j).total.value,720000);
  assert.equal(parse('预算5000','预算增加500','预算增加500').total.value,600000);
});
test('识别带括号的统一合计，不把上限、估算目标、人均、其他币种或小计当全队实付',()=>{
  const get=body=>printedTotals({name:'文档',body}).map(r=>r.value);
  for(const phrase of ['费用合计（含预备金）：10,000元','总计 (含备用金) 10000 元','全程费用合计（元） 10000','合计(全队)：¥10000'])
    assert.deepEqual(get(phrase),[1000000],phrase);
  for(const p of ['总预算：10000元','预算目标：10000元','住宿费用合计（含预备金）3000元','费用合计（不含预备金）9600元',
    '餐费合计200元','已付合计300元','人均合计100元','费用合计300美元','AI 服务费合计3元','小计100元','费用合计100元/人'])assert.deepEqual(get(p),[],p);
});
test('仅 Word 的全程金额表也能独立复算，并定位漏改或多填的金额',()=>{
  const file=x=>audit(tour,{'攻略.docx':x});
  const r=file(word);assert.ok(r.ok);assert.equal(r.finance.sum,1000000);assert.equal(r.finance.planned,960000);
  assert.equal(r.finance.reserve,40000);assert.equal(r.finance.paid,undefined);
  assert.equal(file(word.split('费用合计')[0]).finance.sum,1000000);
  assert.match(file(word.replace('2080','2400')).errors.join(''),/攻略.docx.*320 元/);
  assert.match(file(word.replace('10,000','9,300')).errors.join(''),/相差 700 元/);
});
test('Word 与 Excel 是同一份费用，合计不相加，差一分钱也要拦截',()=>{
  const file=x=>audit(tour,{'攻略.docx':x,'预算.xlsx':book});
  const r=file(word);assert.ok(r.ok,JSON.stringify(r.errors));assert.equal(r.finance.sum,1000000);assert.equal(r.finance.source,'预算.xlsx');
  assert.match(file(word.replace('10,000','10,000.01')).errors.join(''),/0.01 元/);
  const bad=word.replace('2720','2700').replace('400 |','420 |');
  assert.match(file(bad).errors.join(''),/预备金/);
});
test('预算上限、计划、预备金、已付分别显示，已付金额不相加，未知不补零',()=>{
  const j=request('总预算上限10000元。');
  const body='计划开销：9600元。预备金：400元。已付金额：500元。费用合计（含预备金）：10000元';
  const r=audit(j,{'攻略.docx':body,'明细.csv':'项目,金额,已付金额\n住宿,9600,500\n预备金,400,0\n合计,10000,500'});
  assert.ok(r.ok,r.errors.join(''));assert.equal(r.finance.sum,1000000);assert.equal(r.finance.paid,50000);
  assert.equal(r.finance.planned,960000);assert.equal(r.finance.reserve,40000);
  assert.equal(audit(j,{'报告.md':body.replace('9600','9500')}).ok,false);
  assert.equal(audit(j,{'报告.md':body.replace('500元','10500元')}).ok,false);
  assert.equal(audit(j,{'报告.md':body.replace('500元','0元')}).finance.paid,0);
});
test('只有目标没有实际合计，明确列出各份未核对文件，不能用摘要替代文件',()=>{
  const r=audit(tour,{'攻略.docx':'全队总预算10000元','行程.md':'预算目标10000元。'},'费用合计10000元');
  assert.match(r.notes.join(''),/未核对.*攻略.docx.*行程.md/);assert.deepEqual(r.finance.missing,['攻略.docx','行程.md']);
  assert.doesNotMatch(JSON.stringify(r.items),/正文金额与明细一致/);
  const unknown=audit(request('预算不超过10000元'),{'方案.md':'预算目标10000元'});
  assert.equal(unknown.ok,false);assert.match(unknown.notes.join(''),/方案.md/);
});
test('嵌套小计与多币种不可重复计入或放行',()=>{
  for(const grid of ['交通,100\n小计,100\n合计,100','交通,100美元\n合计,100','订金,500\n已付,500\n合计,1000']){
    const r=audit(tour,{'开支.csv':'项目,金额\n'+grid});
    assert.ok(r.notes.some(n=>n.includes('人工核对')));assert.equal(r.finance,undefined);
  }
});
test('同一需求的文档和替代格式各自保留，不能默默丢失 Word 或把 HTML 标成原格式',()=>{
  // v1.5.2 already recorded this conversion. Don't relabel it when reopening in 1.6.
  const out={nextBrief:'要求给我一份文档和可打印网页。',nextNames:'演示稿.html'};
  assert.deepEqual(intent.outputs('要求给我一份文档和PPT。').types,['docx','pptx']);
  assert.ok(intent.outputs(out.nextBrief).types.includes('docx'));
  const j=prepareProject(mock,{brief:out.nextBrief,requirements:{names:out.nextNames},substitutions:['ppt']},prefs);
  assert.deepEqual(j.substitutions,['ppt']);assert.ok(j.criteria.types.includes('docx'));
  assert.equal(audit(j,{'演示稿.html':'<html><body>测试</body></html>'}).ok,false);
  assert.match(intent.substitutions(j.substitutions)[0].text,/PPTX.*html.*不生成原格式/);
  assert.throws(()=>intent.substitutions(['other']));
  assert.ok(!intent.outputs('读取我提供的文档，写个简单通知').types.includes('docx'));
});
test('预计下轮区别通用、阶段覆盖、待分工和最后一轮，历史记录不改动',()=>{
  const j={...prefs,root:{},turns:[{state:'running',role:'plan',sentAt:10}],tuning:{tools:{codex:{all:{effort:'low'},worker:{effort:'high'}}}}};
  const before=JSON.stringify(j);
  assert.equal(nextRound(j).effort,'high');assert.equal(JSON.stringify(j),before);
  assert.equal(nextRound({...j,members:['codex','opencode']}).unassigned,true);
  assert.equal(nextRound({...j,turns:[{state:'running',role:'worker'}]}).effort,'low');
  assert.equal(nextRound({...j,turns:[{state:'running',role:'final',sentAt:1}]}),undefined);
  assert.equal(nextRound({...j,mode:'direct'}),undefined);assert.equal(nextRound({...j,stage:'done'}),undefined);
});

test('人均分摊中逗号不重置范围，全队金额仍需逐项比较',()=>{
  const collect=body=>printedTotals({name:'攻略.docx',body}).map(x=>x.value);
  assert.deepEqual(collect('四人均摊：人均预算目标2500元，其中人均计划开销2305元、预备金150元，合计2455元，余45元。'),[]);
  assert.deepEqual(collect('人均2455元，全队费用合计（含预备金）：9820元。'),[982000]);
  assert.deepEqual(collect('全队费用合计9820元，人均开销2305元，预备金150元，合计2455元。'),[982000]);
  assert.deepEqual(parse('座位表','总座数=8+6+5+2+3').unknown,[]);
});

test('同一变更编号重放时只应用一次，独立变更即便文字相同也各算一次',()=>{
 const change={text:'增加500元',id:15};
 assert.equal(money.rules({brief:'预算5000元',changes:[change,{...change}]}).total.value,550000);
 assert.equal(money.rules({brief:'预算5000元',changes:[change,{...change,id:16}]}).total.value,600000);
 for(const c of ['追加100美元','追加$100','再加100日元','增加100EUR'])assert.ok(parse('预算5000元',c).unknown.length,c);
});
test('硬上限不能只靠摘要通过，含项目符号的计划开销也要复算',()=>{
 const j=request('预算上限10000元');
 const r=audit(j,{'准备.md':'预算上限10000元'},'费用合计：9000元');
 assert.ok(!r.ok);assert.doesNotMatch(JSON.stringify(r.items),/经费不超过/);
 const bad=audit(j,{'攻略.docx':'- 计划开销：9220元\n- 预备金：600元\n- **全队费用合计：9821元（含预备金）**'});
 assert.ok(!bad.ok);assert.match(bad.errors.join(''),/计划开销/);
});
