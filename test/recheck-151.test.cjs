'use strict';
// Counterexamples and near neighbours from the independent v1.5.0 audit.
// These tests run entirely offline. A passing assertion checks the actual decision.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const money=require('../desktop/team/money-rules.cjs');
const {checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const {prepareProject}=require('../desktop/team/schedule.cjs');
const input=require('../desktop/ui/requests.js');

function inspect(brief,writes,extras={}){
 const files=[];
 for(const [name,text] of Object.entries(writes))addFile(files,name,text);
 return checkProduct({brief,changes:[],...extras,product:{files,summary:'整理完毕。',document:'请核对附件。',verification:'已检查。'}});
}
function cost(brief,rows,extra={}){
 const amount=Object.values(rows).reduce((x,y)=>x+y,0);
 return inspect(brief,{'活动预算.xlsx':['项目,金额（元）',...Object.entries(rows).map(r=>r.join(',')),'合计,'+amount].join('\n')},extra);
}
function rejects(r,fragment){
 assert.equal(r.ok,false,JSON.stringify(r.notes));assert.match(r.errors.join(' '),fragment);
}
const nine={交通:4000,餐饮:5000},over={交通:2000,餐饮:8800};
test('F01 合并费用有独立上限，明确的餐费与全场总预算分别核对',()=>{
 for(const prefix of ['交通和餐饮总费用','餐饮及交通总金额','交通、餐饮合计','交通+餐饮合计','交通和餐饮总支出','活动总费用']){
   const r=cost(prefix+'不超过10000元。',over);
   rejects(r,/超出 800 元/);
 }
 assert.ok(cost('餐费不超过10000元',over).ok);
 assert.ok(cost('仅交通和餐饮合计不超过10000元',{...nine,物料:2000}).ok);
 rejects(cost('交通和餐饮合计不超过10000元，餐费最多3000元',nine),/餐费.*超出 2000 元/);
 rejects(cost('交通和餐饮合计不超过10000元，活动总费用不超过10500元',{...nine,物料:2000}),/超出 500 元/);
 assert.ok(cost('交通和餐饮合计不超过10000元',{'交通及餐饮':9500,物料:1000}).ok);
});
test('F01 多表合并按费用类别去重，不能只数一类',()=>{
 const r=inspect('交通和餐饮总费用最多10000元。',{'车费.xlsx':'项目,金额\n往返,6000','餐饮.xlsx':'项目,金额\n午餐,4800'},{requirements:{tableMode:'joint'}});
 rejects(r,/超出 800 元/);
});
test('F02 非货币数字与预算可以并存',()=>{
 for(const phrase of ['预算说明不超过2000字','预算表最多12项','预算正文最多1000个字','预算表12行','预算说明不超过3页','预算说明最多2万字','预算表里写负责人电话13800138000','预算明细表不超过10条','预算单编号12345','预算表日期2026-12-30','预算表为40人','预算说明最多500词']){
  assert.equal(money.rules({brief:phrase}).total,undefined,phrase);
  assert.ok(cost('总预算不超过10000元，'+phrase,nine).ok,phrase);
 }
 assert.equal(money.rules({brief:'预算约10000（包含往返）'}).total.value,1000000);
 rejects(cost('总预算不超过10000元，说明不超过2000字',over),/800 元/);
});
test('F03 上调与下调都替换同一对象，旧分项和无关上限保留',()=>{
 for(const key of ['改为','调整为','替换为','更正为','改成']){
  for(const source of ['changes','replies']){
   const update=n=>({[source]:[source==='changes'?{text:'预算'+key+n+'元'}:{answer:'预算'+key+n+'元',afterChange:0}]});
   assert.ok(cost('活动总预算不超过8000元',nine,update(10000)).ok,key);
   rejects(cost('活动总预算不超过10000元',nine,update(8000)),/8000 元.*超出 1000 元/);
   rejects(cost('总预算不超过8000元，餐费最多3000元',nine,update(10000)),/餐费.*超出 2000 元/);
  }
 }
 rejects(cost('总预算不超过8000元',nine,{changes:[{text:'餐费改为6000元'}]}),/8000 元/);
 rejects(cost('总预算不超过8000元',nine,{changes:[{text:'能否把预算改为10000元？'}]}),/8000 元/);
 rejects(cost('总预算不超过8000元',nine,{changes:[{text:'预算约10000元'}]}),/8000 元/);
 assert.equal(money.rules({brief:'预算约8000元',changes:[{text:'预算改为10000元'}]}).total.hard,false);
});
test('F04 明确的复合人民币数额一次读完，口语缩写不能截断',()=>{
 for(const [s,n] of [['1万5千',15000],['1 万 5 千',15000],['2万5千',25000],['一万五千',15000],['1.5万',15000],['1万5000',15000],['1万5千2百',15200]]){
  const result=money.rules({brief:'总预算不得超过'+s+'元'});
  assert.equal(result.total?.value,n*100,s);assert.ok(result.total.hard);assert.equal(result.records.length,1);
 }
 for(const v of ['1万5','一万五','1w']){
  const r=money.rules({brief:'总预算不超过'+v+'元'});assert.ok(r.unknown.length,v);assert.equal(r.total,undefined);
 }
});
function document(brief,counts='23男17女',lines=['1. 接力','2. 拼图','3. 投袋']){
 return inspect('公司团建40人，'+brief+'，至少3轮小游戏，制作方案.docx。',{'方案.docx':['# 团建','40人参加，分成5组，每组8人。',counts,'游戏安排：',...lines].join('\n')});
}
test('F05 男女顺序和标签不会覆盖总人数，反例必须拦，正例不能误伤',()=>{
 for(const phrase of ['17女23男','23男17女','17 女 23 男','男23人，女17人','女性17人，男性23人','男性23人，女性17人','女17名，男23名','17位女士和23位男士','女生17人、男生23人']){
  const good=document(phrase);
  assert.ok(good.ok,phrase+good.errors.join(' '));
  assert.ok(good.items.some(i=>/男性人数 23/.test(i.label)),phrase);
  rejects(document(phrase,'22男18女'),/男性人数.*23.*女性人数.*17/);
 }
 rejects(document('23男17女','女性18人，男性22人'),/女性人数/);
 assert.ok(document('23男17女','23男17女。每组3男2女。').ok);
});
test('F06 标题、编号和项目符号无法把占位内容变成游戏',()=>{
 for(const lines of [['1. 待定','2. 待定','3. 待定'],['- TODO','- TBD','- 略'],['1. 传球','2. 拼图','3. 待补充'],['第1轮：待定','第2轮：待定','第3轮：待定'],['1. 待定。','2. 暂未确定','3. 待安排']]){
   rejects(document('23男17女','23男17女',lines),/游戏轮数|逐轮游戏/);
 }
 assert.ok(document('23男17女').ok);
 assert.ok(document('23男17女','23男17女',['- 投袋（地点待定）','- 接力','- 拼图']).ok);
});

const fakeContext={materials:{choose(_ctx,_fields,j){j.sources=[];}}};
const roles={leader:'codex',members:['codex','opencode'],reviewer:'codex',models:{}};
const prepare=(brief,fields={})=>prepareProject(fakeContext,{brief,...fields},roles);
test('F07 复算草稿在选择另存前后都明确提示格式范围',()=>{
 const ui=require('node:fs').readFileSync(require.resolve('../desktop/ui/office.js'),'utf8');
 assert.match(ui,/系统原稿样式[^\n]*不保留手改的字体、颜色、列宽[^\n]*原文件和手改稿都保留/);
 assert.ok(ui.indexOf('系统原稿样式')<ui.indexOf('另存复算草稿'));
 assert.match(ui,/读回复算草稿[^\n]*手改格式仍保留在修改稿中/);
});
test('F09 AI 轮数、游戏轮数和金额的量纲独立',()=>{
 for(const text of ['AI 最多 3 轮','AI最多工作三轮','AI调用次数上限为3次','模型不超过３轮','项目最多3轮','AI调用 3 次以内','Codex 最多 3 轮','最多调用 AI 三次','AI轮数上限：3']){
  assert.equal(input.rounds(text).max,3,text);
  assert.deepEqual(input.spending(text),{max:null,unknown:false},text);
 }
 for(const text of ['至少3轮游戏','AI安排三轮小游戏','AI最多3轮游戏','活动安排最多3轮','AI最多3元','AI 最多 800 字','AI最多处理12项','AI至少3轮','模型最多3000个token']){
  assert.equal(input.rounds(text).max,null,text);
  if(!/3元/.test(text))assert.equal(input.spending(text).max,null,text);
 }
 for(const text of ['AI 最多 3 轮，AI 费用上限 1 元','AI最多3轮且花费最多1元','AI费用最多1元，最多调用AI三次']){
  assert.equal(input.rounds(text).max,3,text);
  assert.deepEqual(input.spending(text),{max:100,unknown:false},text);
 }
 assert.equal(input.spending('AI最多3元').max,300);
 assert.equal(input.spending('AI最多工作12轮，不允许扣费').max,0);
 assert.equal(input.rounds('AI最多二十一轮').max,21);
});
test('F09 后台拦住不足 7 轮的完整协作，计划和直接做仍有上限',()=>{
 for(const feeFen of [null,100,0])assert.throws(()=>prepare('AI 最多 3 轮，安排团建。',{feeFen,limit:40}),/至少需要 7 轮/);
 assert.equal(prepare('AI最多3轮',{planOnly:true}).limit,3);
 assert.equal(prepare('AI最多9轮',{limit:40}).limit,9);
 assert.equal(prepare('AI最多9轮',{limit:8}).limit,8);
 assert.equal(prepare('AI最多9轮，AI最多8轮').limit,8);
 assert.equal(prepare('游戏至少3轮',{limit:40}).limit,40);
 for(const text of ['AI 最多 0 轮','AI最多1.5轮','AI最多121轮','AI最多两三轮'])assert.throws(()=>prepare(text),/轮数上限/,text);
 const direct=prepareProject(fakeContext,{mode:'direct',brief:'AI最多3轮',limit:17},{...roles,members:['codex']});
 assert.equal(direct.limit,3);
});

test('TC-02 未识别的币种与单位不能当成人民币自动放行',()=>{
 for(const text of ['AI 费用上限为五十元','AI费用不超过五美元','AI费用上限为5美元','AI 最多 2 美元','AI费用不超过5USD','AI预算上限12欧元','AI费用上限0.5美金','AI费用最多$3','AI 最多 7 分钱']){
  assert.equal(input.spending(text).unknown,true,text);
  assert.match(input.feeGuard(text,100).message,/没有读懂/,text);
 }
 assert.match(input.feeGuard('AI 费用最多 2 元',500).message,/最多 2 元/);
 assert.equal(input.feeGuard('AI 费用最多 2 元',200),null);
 assert.equal(input.feeGuard('AI 费用最多 2 元',0),null);
 assert.equal(input.feeGuard('AI使用不超过3轮，AI费用最多0.80元',80),null);
});
test('TC-02 需要原始名单的工作不能交给没有这份资料权限的成员',()=>{
 const {reviewRoute}=require('../desktop/team/materials.cjs');
 const job={...roles,sources:[{name:'名单.xlsx',allow:['codex'],selection:{sheet:'报名名单'}}],
   steps:[{owner:'opencode'}],plan:{units:[{title:'核对名单和分组',brief:'根据原始报名名单核对人数。',needs:[]}]}};
 assert.throws(()=>reviewRoute(job),e=>e.pause&&/资料|名单/.test(e.pause));
 job.steps[0].owner='codex';assert.doesNotThrow(()=>reviewRoute(job));
 job.steps[0].owner='opencode';job.plan.units[0]={title:'核算预算',brief:'仅用已知的40人核算费用，无需读取原始名单。',needs:[]};
 assert.doesNotThrow(()=>reviewRoute(job));
 job.plan.units[0].brief='读取名单.xlsx并逐行统计。';
 assert.throws(()=>reviewRoute(job),e=>e.pause&&/资料|名单/.test(e.pause));
});

test('TC-01 受限名单不能经进度、交接摘要或复核意见写入共享记录，成品可按要求列编号',()=>{
 const {protectShared}=require('../desktop/team/shared-guard.cjs');
 const restricted={members:['codex','opencode'],sources:[{kind:'xlsx',name:'名单.xlsx',allow:['codex'],text:'编号,性别\nP01,男\nP02,女\nP03,男'}]};
 const guard=protectShared(restricted);
 for(const [tool,args] of [
   ['append_task_memory',{text:'整理了 P01、P02。'}],
   ['append_task_memory',{text:'编号,性别\nP01,男\nP02,女'}],
   ['deliver_result',{summary:'已完成分组。\nP01'}],
   ['submit_plan',{units:[{brief:'名单\r\nP03'}]}],
   ['review_delivery',{report:'核对过\tP0\u200b2'}],
   ['deliver_result',{summary:'A组：Ｐ０１，Ｐ０２',verification:'两位'}],
   ['review_delivery',{report:'合格',changes:'请改为p03'}],
   ['submit_product',{summary:'已经交付',verification:'已核对 P01'}],
   ['submit_plan',{units:[{brief:'统计p01和p02'}]}]
 ])assert.throws(()=>guard(tool,args),/受限名单/,tool);
 assert.doesNotThrow(()=>guard('write_product',{name:'公司团建方案.docx',text:'P01、P02、P03'}));
 assert.doesNotThrow(()=>guard('submit_product',{summary:'分成一组',verification:'按编号去重',document:'P01、P02、P03'}));
 assert.doesNotThrow(()=>guard('deliver_result',{summary:'三人，二男一女，预算为 P010 方案。'}));
 assert.doesNotThrow(()=>guard('read_task_memory'));
 const allow=protectShared({...restricted,sources:[{...restricted.sources[0],allow:restricted.members}]});
 assert.doesNotThrow(()=>allow('deliver_result',{summary:'P01、P02'}));
});
