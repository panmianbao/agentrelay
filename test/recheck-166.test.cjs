'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const money=require('../desktop/team/money-rules.cjs');
const {facts}=require('../desktop/ui/preflight.js');
const {addFile}=require('../desktop/team/product.cjs');
const intent=require('../desktop/ui/requests.js');
const {dayPlan}=require('../desktop/team/trip-dates.cjs');
function job(brief,...edits){
  return {brief,requirements:{},sources:[],changes:edits.map((text,n)=>({id:n+1,text,slot:0,affects:[1]})),replies:[]};
}
function inspect(j,files,options){
  const product={files:[],document:'本次整理完毕，请查阅交付文件。',summary:'核对交付'};
  for(const [name,text] of Object.entries(files))addFile(product.files,name,text);
  return checkProduct(j,product,options);
}
function pass(j,files){
  const result=inspect(j,files);
  assert.ok(result.ok,JSON.stringify(result.errors));
  return result;
}
function fail(j,files,re){
  const result=inspect(j,files);
  assert.equal(result.ok,false);
  assert.match(result.errors.join('\n'),re);
}
const doc='# 活动通知\n周六下午两点到图书馆二楼阅览室集合，请带好借阅证。';
const ppt='# 活动说明\n活动安排及须知\n## 第一部分\n参加对象为全体读者。\n## 第二部分\n在阅览室交流心得。';
const xls='编号,姓名\n1,待填写\n2,待填写';
const web='<html><body>周六下午两点，到图书馆二楼阅览室集合。</body></html>';
const original='读书会制作一份 Word 通知、一份 Excel 报名表和一份 PPT 汇报。';
const two={'通知.docx':doc,'报名表.xlsx':xls};
const three={...two,'汇报.pptx':ppt};
const both='请做两份 Word 文件，分别是通知和主持稿。另交一份 Excel 报名表。';
test('1.6.6 · 撤销用途或从清单里剔除后，只收剩下两份，恢复后再收三份',()=>{
  for(const edit of ['把汇报 PPT 从交付清单里删除。','不用再做汇报了，只留通知和报名表。','删除 PPT。','把PPT从清单中移除。','从交付清单里去掉 PPT 汇报。']){
    const j=job(original,edit);
    pass(j,two);fail(j,three,/取消|超出/);
    pass(job(original,edit,'恢复 PPT。'),three);
    fail(job(original,edit,'恢复 PPT。'),two,/PowerPoint|PPT/);
  }
});
test('1.6.6 · 修改附件内容、否定撤回或保留附件，不会删掉文件',()=>{
  for(const edit of ['先别取消 PPT，三份都要。','删除 PPT 的封面，保留正文。','PPT 删除最后一页。','PPT 不要封面页。','请不要移除 PPT。','PPT 依然保留，只要调整预算。']){
    pass(job(original,edit),three);
    fail(job(original,edit),two,/PowerPoint|PPT/);
  }
});
test('1.6.6 · 多个交付项一起撤销，例外项和未调整的格式均保留',()=>{
  pass(job(original,'PPT 和 Excel 都先不要，保留 Word 通知。'),{'通知.docx':doc});
  fail(job(original,'PPT 和 Excel 都先不要，保留 Word 通知。'),two,/取消/);
  for(const edit of ['除了 PPT，其他都不需要了。','除了汇报，剩下都不要。']){
    pass(job(original,edit),{'汇报.pptx':ppt});
    fail(job(original,edit),three,/取消|范围/);
  }
});
test('1.6.6 · 替换格式时不把“另外两份不变”理解成加两份，文件名也可单独替换',()=>{
  const j=job(original,'Excel 报名表改成 CSV，另外两份不变。');
  const changed={'通知.docx':doc,'报名表.csv':xls,'汇报.pptx':ppt};
  pass(j,changed);fail(j,{...changed,'多余.xlsx':xls},/取消/);
  assert.deepEqual(new Set(contract(job(original,'Excel报名表改成一份 CSV，Word 通知改为 PDF。')).types),new Set(['csv','pdf','pptx']));
  const q=contract(job('交付 A.docx 和 B.docx、C.xlsx。','把 A.docx 改成 A.pdf。'));
  assert.deepEqual(q.names.sort(),['A.pdf','B.docx','C.xlsx']);
  assert.ok(q.excludedNames.includes('a.docx'));
  assert.equal(q.counts?.docx||1,1);
});
test('1.6.6 · 同一格式分列用途后按用途撤回，不能混交另一份，重复操作幂等',()=>{
  for(const edit of ['主持稿不需要了，另外两个文件保留。','主持稿请删掉，其他照旧。','取消 Word 主持稿，保留 Word 通知和 Excel 报名表。']){
    const j=job(both,edit,edit);
    pass(j,two);
    fail(j,{'主持稿.docx':doc,'报名表.xlsx':xls},/取消/);
    pass(job(both,edit,'恢复主持稿。'),{...two,'主持稿.docx':doc});
  }
  const changed=job(both,'保留主持稿，撤掉通知。');
  pass(changed,{'主持稿.docx':doc,'报名表.xlsx':xls});
  fail(changed,two,/取消/);
  assert.deepEqual(new Set(contract(job(both,'把主持稿改成 PDF，其他不变。')).types),new Set(['docx','pdf','xlsx']));
});
test('1.6.6 · 合并数量覆盖旧数量，旧稿不得多交，别的格式可以继续新增',()=>{
  for(const edit of ['两份 Word 合成一份，Excel 不变。','Word 从两份减到一份，只需通知，报名表不变。','两份 Word 文档请合并成一个。','请合并为一份 Word，仍交一份 Excel。']){
    const j=job(both,edit);
    pass(j,two);fail(j,{...two,'原始文件.docx':doc},/范围/);
    assert.equal(contract(job(both,edit,'再给我一份 Word 说明。')).counts.docx,2);
  }
  const j=job('请交付 A.docx 和 B.docx。','两份 Word 合并成一份。');
  pass(j,{'合并稿.docx':doc});fail(j,{'A.docx':doc,'B.docx':doc},/范围/);
});
test('1.6.6 · 交付清单分别识别 Word 和网页版本，第二份不会被计为两份',()=>{
  for(const prompt of ['通知要两个版本，一个是 Word，一个是网页。','请给我两版通知，第一份是 Word，第二份是网页。','通知要两个版本，一个是网页，另一个是 Word。','通知用 Word 和网页两种格式。']){
    const preview=intent.outputs(prompt);
    assert.deepEqual(new Set(preview.types),new Set(['docx','html']),prompt);
    assert.deepEqual(preview.counts,{});
    pass(job(prompt),{'通知.docx':doc,'通知.html':web});
    fail(job(prompt),{'通知.docx':doc},/网页/);
    fail(job(prompt),{'通知.html':web},/Word/);
  }
  assert.deepEqual(intent.outputs('我已有两个文件，一个是 Word，一个是网页。请提炼正文即可。').types,[]);
  assert.deepEqual(intent.outputs('做一个网页，给我一个 HTML 文件。').counts,{});
});
test('1.6.6 · 纯正文允许系统内部的一份 Markdown，不能混入已拒绝的多余附件',()=>{
  for(const j of [job('我只要通知正文，不要任何附件。'),job(original,'只要正文。')]){
    pass(j,{'工作成果.md':doc});fail(j,{'通知.docx':doc},/取消|超出/);
  }
});
const budget='总预算上限5000元，其中印刷费上限300元。请做一份 Excel 预算表。';
function bill(print,total){
  return {'预算.xlsx':'项目,数量,单价（元）,金额（元）,备注\n场地费,1,'+(total-print)+','+(total-print)+',估算\n印刷费,1,'+print+','+print+',估算\n合计,,,'+total+',复核'};
}
test('1.6.6 · 项目总额与分项同步生效，每套表达各测达标、超出单项、超出总额',()=>{
  for(const text of ['印刷费上限从300元下调至200元，其他不变。','印刷费上限下调至200元。','印刷费上限从300元改为200元。','把印刷费限额降到200元。','其中印刷费上限由300元调整为200元。','印刷费上限减少100元。','印刷费从300元降至200元。','只把印刷费由300调低至200元。','印刷费上限改为200元。','总预算不变，印刷费上限200元。','印刷费上限改到200元。','印刷费上限下调100元。','印刷费不超过200元，其他不变。','总预算上限5000元，其中印刷费上限200元。']){
    const j=job(budget,text);
    const result=money.rules(j);
    assert.equal(result.total.value,500000,text);
    assert.deepEqual(result.parts.map(x=>[x.name,x.value]),[['印刷费',20000]],text);
    pass(j,bill(200,5000));fail(j,bill(201,4701),/印刷费.*超出 1 元/);fail(j,bill(200,5001),/超出 1 元/);
  }
});
test('1.6.6 · 上调或同时变更两个金额，保留未改额度和单独的 AI 费用约束',()=>{
  const j=job(budget,'总预算仍是5000元，印刷费上限提高至400元。','这次模型费用不超过1元。');
  pass(j,bill(400,5000));fail(j,bill(401,4900),/印刷费/);
  const different=job(budget,'总预算从5000元减少到4800元，印刷费由300元降至200元。');
  pass(different,bill(200,4800));fail(different,bill(200,4801),/上限 4800/);
  assert.equal(money.rules(job(budget,'假如印刷费上限从300元降到200元呢？')).parts[0].value,30000);
});
const event='交流会在科技馆一楼举行，9月16日14:00至17:00。流程包括签到、展示和抽奖。书法组9人、绘画组6人、摄影组3人，另预留2个座位。交一个离线网页 index.html 和一份 seats.csv。网页写明地点、流程、各组人数、预留和总座位。提供签到计数器，预留位不可签到。';
function seating(n=3,reserve=2,max=15+n){
  return {'index.html':'<html><body><p>9月16日14:00至17:00。地点为科技馆一楼。签到、展示、抽奖。书法组9人、绘画组6人、摄影组'+n+'人，另预留'+reserve+'席。总座位'+(15+n+reserve)+'席。</p><button onclick="add()">签到</button><script>let c=0;const limit='+max+';function add(){c=Math.min(limit,c+1)}</script></body></html>',
    'seats.csv':'类别,数量\n书法组,9\n绘画组,6\n摄影组,'+n+'\n预留,'+reserve+'\n总座位,'+(15+n+reserve)};
}
test('1.6.6 · 初始具名分组合计替代残缺的尾组匹配，保留无组名加法',()=>{
  const j=job(event),c=contract(j);
  assert.equal(c.numbers[0].value,20);assert.equal(c.event.total,20);
  assert.equal(c.event.checkinLimit,18);
  pass(j,seating());fail(j,seating(3,2,20),/签到/);
  assert.equal(contract(job('座位表需要 8、6、5 人，另留 2 席。')).numbers[0].value,21);
  const wrong=seating();wrong['index.html']=wrong['index.html'].replace('总座位20','总座位5');
  fail(j,wrong,/总座位/);
});
test('1.6.6 · 相对调整、绝对调整、分次变更与退出恢复按最后有效要求计算',()=>{
  for(const text of ['摄影组从3人减为1人，预留2席。','摄影组减到1人，保留2个预留座位。','只调整摄影组，改为1人。','摄影组减少2人。','摄影组只来1人了。','摄影组只剩下1人。','摄影组少来了2人。','摄影组从3人减少到1人，其他不变。','请把摄影组的人数从3人调为1人。']){
    const j=job(event,text),spec=contract(j);
    assert.equal(spec.event.checkinLimit,16,text);assert.equal(spec.event.total,18,text);
    assert.equal(spec.numbers[0].value,18,text);
    pass(j,seating(1));fail(j,seating(),/摄影组/);
    pass(job(event,text,'摄影组退出。','恢复摄影组。'),seating(1));
  }
  pass(job(event,'摄影组减少1人。','预留从2席变为1席。'),seating(2,1));
  pass(job(event,'摄影组改为1人。','摄影组增加2人。'),seating());
  assert.equal(contract(job(event,'绘画组和摄影组都退出。')).event.total,11);
  pass(job(event,'如果摄影组少来2人呢？'),seating());
});
test('1.6.6 · 网页须列齐各组，CSV 正确不能抵销网页遗漏，概要未要求列组时不强加',()=>{
  const f=seating();f['index.html']=f['index.html'].replace('、绘画组6人','');
  fail(job(event),f,/绘画组/);
  pass(job(event.replace('各组人数、','')),f);
  const table=seating(1);table['seats.csv']=table['seats.csv'].replace('绘画组,6','绘画组,5');
  fail(job(event,'摄影组改为1人。'),table,/绘画组/);
});
test('1.6.6 · 改场地与恢复流程也以最终要求为准',()=>{
  const j=job(event,'地点改到展览馆西门，其他不变。','取消抽奖。','恢复抽奖环节。');
  const f=seating();fail(j,f,/展览馆西门/);
  f['index.html']=f['index.html'].replace('科技馆一楼','展览馆西门');pass(j,f);
  f['index.html']=f['index.html'].replace('、抽奖','');fail(j,f,/抽奖/);
});
test('1.6.6 · 总数冲突或负人数先请求确认，后续明确补充可解除',()=>{
  const j=job(event+'总座位21席。');
  assert.match(contract(j).event.question,/20 席/);
  j.replies.push({text:'请确认活动座位。',answer:'总座位改为20席。',afterChange:0,slot:0});
  assert.equal(contract(j).event.question,undefined);
  const bad=job(event,'摄影组减少4人。');
  assert.match(contract(bad).event.question,/摄影组/);
  bad.replies.push({text:'请确认活动座位。',answer:'摄影组改为1人。',afterChange:1,slot:0});
  assert.equal(contract(bad).event.question,undefined);pass(bad,seating(1));
});
const travel='制定一份厦门旅行攻略，8月1日至8月8日，共8天7晚。请交一份 Word 攻略。';
function days(n=8,labels=Array.from({length:n},(_,i)=>i+1)){
  return {'攻略.docx':'# 厦门之旅\n共'+n+'天'+(n-1)+'晚。\n'+labels.map(i=>'## 8月'+i+'日 路线\n参观博物馆，晚上返回住处。').join('\n')};
}
test('1.6.6 · “一天都不能漏”不缩短行程，真正改到一天仍有效',()=>{
  for(const suffix of ['最后一天回家。','每一天都要标明日期。','不要漏掉任何一天。','一天也不能少。','每天都要写日期，一天都不能漏。','一天一段行程。']){
    const f=facts([travel+suffix]);assert.equal(f.days,8,suffix);assert.equal(f.nights,7);
  }
  assert.equal(facts([travel,'行程改为一天。']).days,1);
});
test('1.6.6 · 逐日要求检查缺日、重复、调序和多出的日期，改期后按最新范围',()=>{
  for(const phrase of ['每天必须以具体日期为标题列出安排。','逐日写日期。','每天按日期写出行程。','每天都要写日期，一天都不能漏。','以日期为每天的小标题。','每日行程必须列出日期。','每天一个标题，标题写明日期。']){
    const j=job(travel+phrase);
    pass(j,days());fail(j,days(8,[1,2,4,5,6,7,8]),/缺少 8月3日/);
    fail(j,days(8,[1,2,2,4,5,6,7,8]),/重复 8月2日/);
    fail(j,days(8,[1,3,2,4,5,6,7,8]),/第 2 天应为 8月2日/);
    const reduced=job(travel+phrase,'返程改为8月5日。');
    pass(reduced,days(5));fail(reduced,days(5,[1,2,3,4,6]),/超出日期范围 8月6日/);
  }
});
test('1.6.6 · 逐日 Word 和只做摘要的 PPT 采用各自的检查要求',()=>{
  const request=travel+'每天都写日期。PPT 只需概览，不用按天写。';
  assert.equal(dayPlan([request],'docx',2).required,true);
  assert.equal(dayPlan([request],'pptx',2).overview,true);
  const files={...days(),'行程.pptx':'# 厦门行程概览\n共8天7晚。\n## 交通\n全程游览采用公共交通。\n## 提醒\n请预留交通时间。'};
  pass(job(request),files);
  fail(job(request),{...files,...days(8,[1,2,4,5,6,7,8])},/缺少 8月3日/);
  const both=travel+'另交一份 PPT 汇报。攻略以日期为每天的小标题。汇报只需概览和经费概况。';
  const less='汇报 PPT 不要了。返程改为8月5日。';
  assert.equal(dayPlan([both,less],'docx',1).required,true);
  assert.equal(dayPlan([both],'pptx',2).overview,true);
  pass(job(both,less),days(5));
  fail(job(both,less),days(5,[1,2,4,5]),/缺少 8月3日/);
  fail(job(both,less),days(5,[1,2,3,4,5,6]),/超出日期范围 8月6日/);
  assert.equal(dayPlan(['Word 汇报只要概览。PPT 按天列。'],'docx',2).overview,true);
  assert.equal(dayPlan(['Word 汇报只要概览。PPT 按天列。'],'pptx',2).required,true);
});
test('1.6.6 · 新项目用新规则，已有验收记录单独读取，旧条件不原地改写',()=>{
  const j=job(original,'把汇报 PPT 从交付清单里删除。');
  j.checks={ok:true,revision:12};j.criteria=contract(job(original));
  const frozen=JSON.stringify(j);
  assert.ok(inspect(j,three,{saved:true}).ok);
  fail(j,three,/取消/);
  assert.equal(JSON.stringify(j),frozen);
  assert.equal(pass(j,two).revision,13);
});

test('1.6.6 · 先说表格内容再列交付项，同一张表只算一次，另外要的副本仍保留',()=>{
  const detail='Excel 经费表仅列两条明细和末行合计。';
  const list='通知要两个版本，一个是 Word，一个是网页。另交一份 Excel 经费表和一份汇报 PPT。';
  for(const prompt of [detail+list,list+detail]){
    const preview=intent.outputs(prompt);
    assert.deepEqual(new Set(preview.types),new Set(['xlsx','docx','html','pptx']));
    assert.deepEqual(preview.counts,{});
    const j=job(prompt,'把汇报 PPT 从交付清单里删除。');
    assert.equal(contract(j).counts?.xlsx??1,1);
    pass(j,{'通知.docx':doc,'通知.html':web,'经费表.xlsx':'项目,数量,单价,金额\n场地费,1,4500,4500\n印刷费,1,200,200\n合计,,,4700'});
    fail(j,{'通知.docx':doc,'通知.html':web},/Excel/);
  }
  for(const prompt of [detail+'交一份 Word，另交一份 Excel 报名表。',detail+'再写 Word 通知，额外再交一份 Excel 经费表。','请交一份 Excel 经费表，交一份 Word 通知，另交一份 Excel 经费表。']){
    assert.equal(intent.outputs(prompt).counts.xlsx,2,prompt);
  }
});

test('1.6.6 · “总座位18席，其中2席预留”只把18当总数，末尾的预留仍需核对',()=>{
  const j=job('读书会白鹭组9人、青鸟组6人、小鹿组3人，另预留2席。交一份 Word 通知。','小鹿组从3人减为1人，预留2席。');
  const line='白鹭组9人、青鸟组6人、小鹿组1人。签到上限16人，';
  const inspect=(summary,document='交付通知',body='总座位18席，另预留2席。')=>{
    const files=[];addFile(files,'通知.docx','读书会通知。请准时参加，预留位不参与签到。'+line+body);
    return checkProduct(j,{summary,document,files});
  };
  for(const detail of ['其中2席预留','含 2 个预留座位','其中２个席位为预留席','2席作为备用','其中 2 个座位留作机动','2席是预留位','预留2席']){
    const sentence='总座位18席，'+detail+'、不参与签到。';
    for(const output of [inspect(line+sentence),inspect('已交付',sentence),inspect('已交付','见通知',sentence)])
      assert.ok(output.ok,detail+JSON.stringify(output.errors));
  }
  for(const bad of ['总座位20席，其中2席预留','总座位18席，合计20席','总座位18席，其中3席预留','总座位18席，含3个预留座位','总座位18席，3个座位留作备用']){
    assert.ok(!inspect(line+bad).ok,bad);
    assert.ok(!inspect('已交付','见通知',bad).ok,bad);
  }
  assert.ok(!inspect('已交付','见通知','2席预留。').ok);
  assert.ok(!inspect('已交付','见通知','总座位18席，其中2席预留，白鹭组10人。').ok);
  assert.ok(inspect('总座位18席预留2席').ok);
});

test('1.6.6 · 反过来写的预留席数参与分组核算，不能盖住相互矛盾的总数',()=>{
  for(const detail of ['其中2席预留','含 2 个预留座位','其中２个席位为预留席','2席作为备用']){
    const j=job('读书会白鹭组9人、青鸟组6人、小鹿组1人，'+detail+'，写明签到上限，交一份 Word 通知。');
    const c=contract(j);
    assert.equal(c.event?.groups[0].name,'白鹭组');
    assert.equal(c.event?.reserve,2,detail);
    assert.equal(c.event?.checkinLimit,16,detail);
    assert.equal(c.event?.total,18,detail);
    const stale=contract(job(j.brief+'总座位20席。'));
    assert.match(stale.event.question,/确认活动座位/,detail);
  }
  const ordinary=contract(job('读书会白鹭组9人、青鸟组6人、小鹿组1人，总座位18席预留2席，交一份 Word 通知。'));
  assert.equal(ordinary.event?.reserve,2);
  assert.equal(ordinary.event?.total,18);
});
