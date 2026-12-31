'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const dates=require('../desktop/team/trip-dates.cjs');
const {facts}=require('../desktop/ui/preflight.js');
const slides='# 项目介绍\n展示活动和地点\n## 时间安排\n下午两点出发。\n## 地点\n车站东门集合。';
const doc='# 现场安排\n下午两点在一楼大厅集合，核对人数后开始活动。活动结束时带好随身物品。';
function request(brief,edits=[],requirements={}){
  return {brief,requirements,changes:edits.map((text,i)=>({text,id:i+1,slot:0,affects:[1,2]})),sources:[],replies:[]};
}
function audit(job,bodies,opts={}){
  const product={summary:'本地验收',document:'附交付文件。',files:[]};
  for(const [name,text] of Object.entries(bodies))addFile(product.files,name,text);
  return checkProduct(job,product,opts);
}
const original='请交付 Word 通知、Excel 经费表和一份 PPT 汇报。';
test('1.6.5 · 撤回汇报、主持稿、指定文件，保留其余项目',()=>{
  for(const phrase of ['原本要PPT的现在不要了。','原本要 PPT，现在不要了。','之前说的PPT我不需要了。','PPT 这次不用做了。','不需要汇报了，保留 Word 和 Excel。']){
    const spec=contract(request(original,[phrase,'总预算改到500元。']));
    a.deepEqual(spec.types,['docx','xlsx'],phrase);
    a.ok(spec.excludedTypes.includes('pptx'));
  }
  const event='交一份 Word 主持稿和一份 seats.csv。';
  for(const text of ['Word 主持稿也不要了。','主持稿不需要了。','Word 文件这次可以不用给我了。','Word主持稿不要了，保留另外两份。']){
    const j=request(event,[text]);
    a.deepEqual(contract(j).names,['seats.csv']);
    a.ok(!contract(j).types.includes('docx'),text);
    a.equal(audit(j,{'seats.csv':'名称,数目\n报名,5','补充资料.docx':doc}).ok,false);
  }
  const named=request('请交付 a.docx 和 b.docx。',['取消 a.docx。']);
  a.deepEqual(contract(named).names,['b.docx']);
  a.ok(audit(named,{'b.docx':doc}).ok);
  a.ok(!audit(named,{'a.docx':doc,'b.docx':doc}).ok);
});
test('1.6.5 · 仅取消一页、减少页数、不要取消、重新要演示文稿',()=>{
  for(const change of ['PPT 中的第 3 页不要了。','PPT不要超过7页。','PPT 页数减为 5 页。','保留 PPT，去掉最后一页。','不要取消 PPT。']){
    const spec=contract(request(original,[change]));
    a.ok(spec.types.includes('pptx'),change);
  }
  const j=request('交一份 Word 和 PPT。',['取消 PPT。','还是需要 PPT。']);
  a.ok(!audit(j,{'a.docx':doc}).ok);
  a.ok(audit(j,{'a.docx':doc,'b.pptx':slides}).ok);
});
test('1.6.5 · 只交两份也不能多交同类文件，正常最少份数不变',()=>{
  const j=request(original,['只交 Word 和 PPT。']);
  const ok={'a.docx':doc,'b.pptx':slides};
  a.ok(audit(j,ok).ok);
  a.ok(!audit(j,{...ok,'c.docx':doc}).ok);
  a.ok(!audit(j,{...ok,'note.txt':'多余文件'}).ok);
  a.ok(audit(request('请给我 Word 通知。'),ok).ok);
  const extra=request('交付活动通知 Word 和表格 Excel。',['取消 Excel。'],{fileRules:[{name:'报名.xlsx',columns:'名称'}]});
  a.deepEqual(contract(extra).names,[]);
  a.ok(audit(extra,{'通知.docx':doc}).ok);
  const prior={...j,criteria:{types:['docx','pptx'],names:[],columns:[],numbers:[]},checks:{revision:11,ok:true}};
  a.ok(audit(prior,{...ok,'c.docx':doc},{saved:true}).ok);
});

const journey='给4人做一份苏州旅行攻略，7月1日至7月10日，10天9晚。Word 旅行攻略和 PPT 汇报。以日期为每天的小标题，最后一天要写明返杭。';
test('1.6.5 · 更新一个端点或缩短天数后，日历、总日数和整程住宿保持一致',()=>{
  for(const change of ['原本要PPT的现在不要了，原本时间是10日改成7日','返程从7月10日提前到7月7日，出发日不变。','由7月10日改为7日。','行程从7月1日至7月10日缩短到7月1日至7月7日。','现在只玩7天。','行程缩短3天。','改成7天6晚。']){
    const parts=[journey,change];
    const x=dates.windows(parts).trip;
    a.equal(x.dates.at(-1).date,'7月7日',change);
    a.equal(x.dates.length,7,change);
    a.deepEqual(facts(parts),{days:7,nights:6,people:4});
    a.deepEqual(contract(request(journey,[change])).itinerary,{start:'7月1日',end:'7月7日',days:7,nights:6});
  }
  const first='旅行攻略，12月29日至1月5日，共8天7晚。';
  a.equal(dates.windows([first,'返程从1月5日提前到1月2日。']).trip.dates.length,5);
  a.equal(facts(['7月1日到7月10日，10天','只玩7天。']).nights,undefined);
  a.equal(facts([journey,'返程提前到7月7日，住4晚。']).nights,4);
  a.equal(facts([journey,'预约日期7月10日改为7月7日。']).days,10);
  a.equal(facts([journey,'假如返程提前到7月7日呢？']).days,10);
  a.equal(facts([journey,'最后两天住在公园附近，最后一天回家。']).days,10);
  a.equal(facts(['三天两夜，第一天休息，每一天要拍照，提前一天售票。']).days,3);
});
test('1.6.5 · 不接受残留第八天或漏一天，日期歧义要确认',()=>{
  const j=request(journey,['取消 PPT。','返程日由10日提前到7日。']);
  const lines=['# 苏州旅行','全队4人，7天6晚。',...Array.from({length:7},(_,n)=>'## 7月'+(n+1)+'日\n上午在附近游园，午餐吃面，傍晚在河边散步。')];
  const inspect=copy=>audit(j,{'行程.docx':copy.join('\n')});
  const good=inspect(lines);a.ok(good.ok,JSON.stringify(good.errors));a.ok(!good.notes.some(v=>/部分日期|天数不一致/.test(v)));
  a.match(inspect([...lines,'## 7月8日\n在湖边散步。']).errors.join(''),/超出日期范围/);
  a.match(inspect(lines.filter(r=>!r.includes('7月3日'))).errors.join(''),/缺少 7月3日/);
  const bad=request(journey,['7月1日到7月7日，共8天7晚。']);
  a.match(contract(bad).itinerary.question,/确认/);
  bad.replies.push({text:'请确认最终行程。',answer:'7月1日到7月7日，共7天6晚。',afterChange:1,slot:0});
  a.equal(contract(bad).itinerary.days,7);
});

const meeting='校园读书会。5月10日14:00至17:00，参加人员为晨光组12人、晚霞组10人、星辰组8人，另留2个预留座位。签到、交换和抽奖。交付离线网页 index.html、座位明细 seats.csv 和一份 Word 主持稿。需要签到计数器。';
const shrink='活动从5月10日提前到5月7日，时间缩短为14:00至16:00。星辰组8人不参加了，预留减为1个。取消抽奖，Word 主持稿也不要了。';
const supplied={columns:'类别，数量',numbers:'总座位=12+10+8+2'};
const meetingJob=(...edits)=>request(meeting,edits,supplied);
const examplePage='<html><body><p>5月7日14:00至16:00。签到后交换。晨光组12人 · 12席，晚霞组10人 · 10席，另留1席，共23席。</p>'+
  '<output id="n">0</output><button onclick="more()">签到</button><script>const limit=22;let count=0;function more(){count=Math.min(limit,count+1)}</script></body></html>';
const exampleList='类别,数量\n晨光组,12\n晚霞组,10\n预留,1\n总座位,23';
function materials(html=examplePage,csv=exampleList){
  return {'index.html':html,'seats.csv':csv};
}
test('1.6.5 · 最新的组、人数、签到和预留分开计算，不能只算最后一组',()=>{
  for(const word of [shrink,'取消星辰组，晨光12人、晚霞10人，另预留1个座位。','星辰组8人取消，预留改成1个。','星辰组8人不来，预留减少1个。','预留减少1个，星辰组取消，总座位改为23席。']){
    const s=contract(meetingJob(word));
    a.equal(s.numbers[0].value,23,word);
    a.equal(s.event.people,22);
    a.equal(s.event.reserve,1);
    a.equal(s.event.checkinLimit,22);
    a.deepEqual(s.event.removedGroups,['星辰组']);
  }
  const j=meetingJob(shrink);
  a.equal(contract(j).event.date,'5月7日');a.equal(contract(j).event.time,'14:00至16:00');
  const ok=audit(j,materials());a.ok(ok.ok,JSON.stringify(ok.errors));a.deepEqual(ok.notes,[]);
  a.equal(contract(meetingJob(shrink,'恢复星辰组，再预留2个座位。')).numbers[0].value,32);
});
test('1.6.5 · 网页时间、退出组、已删环节、预留和实签到上限属于不同检查项',()=>{
  const j=meetingJob(shrink);
  for(const [from,to,pattern] of [
    ['5月7日','5月10日',/旧日期/],['16:00','17:00',/旧时间/],
    ['签到后交换','签到后交换和抽奖',/已取消/],
    ['const limit=22','const limit=30',/签到逻辑/],
    ['Math.min(limit,count','Math.min(30,count',/签到逻辑/],
    ['晨光组12人','晨光组13人',/晨光组/],
    ['另留1席','另留2席',/预留/],
    ['共23席','共32席',/总座位/]
  ]){
    const tested=audit(j,materials(examplePage.replace(from,to)));
    a.match(tested.errors.join(' '),pattern,from+' -> '+to);
  }
  for(const csv of [exampleList.replace('晚霞','星辰'),exampleList.replace('晚霞组,10','晨光组,10'),exampleList.replace('晨光组,12','晨光组,11').replace('晚霞组,10','晚霞组,11')]){
    a.ok(!audit(j,materials(undefined,csv)).ok,csv);
  }
  const unknown=audit(j,materials(examplePage.replace('Math.min(limit,count+1)','nextValue()')));
  a.match(unknown.notes.join(''),/未识别出签到上限/);
  a.match(contract(meetingJob(shrink+'总座位改为30席。')).event.question,/最终参会人数/);
});

test('1.6.5 · 识别简单上限算式，不执行网页脚本，不把任意表达式当作正确',()=>{
  const {counterBounds}=require('../desktop/team/activity.cjs');
  for(const expr of ['12 + 10','23-1','10+10 + 3 - 1']){
    a.deepEqual(counterBounds(examplePage.replace('limit=22','limit='+expr)),[22]);
  }
  for(const expr of ['globalThis.__shouldNotRun()','12 * 2','22.5','20+dynamic']){
    a.deepEqual(counterBounds(examplePage.replace('limit=22','limit='+expr)),[]);
  }
});
test('1.6.5 · 座位有冲突时先确认，收到修正总数就解除提示',()=>{
  const j=meetingJob(shrink+'总座位改为30席。');
  a.match(contract(j).event.question,/最终参会人数/);
  j.replies.push({text:'请确认活动座位。',answer:'总座位改为23席。',afterChange:1,slot:0});
  const c=contract(j);
  a.equal(c.event.question,undefined);
  a.equal(c.event.checkinLimit,22);
  a.equal(c.numbers[0].value,23);
});

test('1.6.5 · 减到只看正文后不收附件，仍允许下次恢复单个格式',()=>{
  const j=request(original,['只要正文。']);
  const spec=contract(j);
  a.deepEqual(spec.types,[]);
  a.equal(spec.onlyListed,true);
  a.ok(!audit(j,{'说明.docx':doc}).ok);
  a.deepEqual(contract(request(original,['只要正文。','还是要 Word。'])).types,['docx']);
});

test('1.6.5 · 重复取消与恢复同类文件中的一份，局部修改不替换整份清单',()=>{
  const both='请交付一份 Word 主持稿和一份 Word 通知。';
  for(const text of ['主持稿不要了。','只删去 Word 主持稿。','取消主持稿。']){
    const one=contract(request(both,[text,text]));
    a.deepEqual(one.types,['docx'],text);
    a.equal(one.counts?.docx||1,1);
    a.equal(one.excludedTitles.docx,'主持稿');
    const two=contract(request(both,[text,text,'恢复主持稿。']));
    a.equal(two.counts.docx,2,text);a.equal(two.excludedTitles,undefined);
  }
  const named=contract(request('交付 主持稿.docx 和 通知.docx。',['主持稿不要了。','恢复主持稿。']));
  a.deepEqual(named.names.sort(),['主持稿.docx','通知.docx'].sort());
  a.equal(named.excludedNames,undefined);
  for(const edit of ['取消PPT的附录，其他保留。','PPT保留，只要把总预算改成5000元。','只要调低预算，保留PPT。']){
    a.deepEqual(contract(request(original,[edit])).types.sort(),['docx','pptx','xlsx'],edit);
  }
});
