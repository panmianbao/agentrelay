'use strict';
// Cross-format checks are scoped to the same original request. A quote,
// room occupancy, a unit price or a day number is not a trip-wide figure.
const checklist=require('../ui/preflight.js');
const money=require('./money-rules.cjs');
const {fen,examine,numberText}=require('./amounts.cjs');
const {markdown}=require('./people.cjs');
const dates=require('./trip-dates.cjs');
const {verifyFigures}=require('./trip-figures.cjs');
const compact=s=>numberText(s).replace(/\s+/g,'');
function metrics(copy){
  const text=compact(copy).replace(/[·，；。|]/g,',');
  const n='[一二两三四五六七八九十百零〇0-9]{1,5}';
  const read=(pat,filter=()=>true)=>[...text.matchAll(new RegExp(pat,'gu'))].filter(filter).map(m=>checklist.number(m[1])).filter(Number.isInteger);
  const group=read('(?:全队|全团|全程|共计|一共|总共|总人数|同行人数|出行人数|出游人数|人数|旅行人数|一行|全组)(?:共|为|是|:|=)?('+n+')(?:个)?(?:人|位)(?!间|均|房|座|次|一间|一组|一桌|每间)');
  const participants=read('(?<![第每\\d])('+n+')(?:个)?人(?:同(?:行|游)|出行|成团|出游|旅行|游玩|上海游|自由行|之旅|一行|全程)');
  const party=read('(?:^|[,#(])('+n+')(?:个)?人(?=,|\\)|$)',m=>!/(?:住宿|每间|每房|分组|单次|一间|各住|每组|标间|双人间|另有)[^,]{0,6}$/.test(text.slice(0,m.index)));
  const days=read('(?<![第每\\d])('+n+')(?:天|日游)(?=[一二两三四五六七八九十0-9]+[晚夜]|游|,|\\)|行程|旅[行游]|安排|$)',m=>
    require('../ui/calendar.js').validDuration(text,m.index)&&!/(?:提前|第|剩|至少|预留|停留|游览|活动|住满|建议|取消|约需|连续)$/.test(text.slice(0,m.index)));
  const nights=read('[一二两三四五六七八九十0-9]+天('+n+')(?:晚|夜)');
  for(const m of text.matchAll(/(?:全程共住|全程住宿|共住|连住|住满|连续住|住宿共计|住宿共|住宿|合计住|间住|住店)(?:为|:|=)?([一二两三四五六七八九十\d]{1,3})(?:晚|夜)(?!游)/g)){
    const count=checklist.number(m[1]);
    if(Number.isInteger(count))nights.push(count);
  }
  const title=compact(String(copy).trim().split(/\r?\n/)[0]);
  for(const hit of title.matchAll(/(?<![每第\d])([一二两三四五六七八九十百零〇0-9]{1,5}|双|单)(?:个)?人(?!间|套|房|床|均|座|份|民币|一间|小组|包间|入住|同住|套餐|合影|合照|照|组|活动|票|专享|分组|价格|价|餐|游戏|次|位|桌)/g)){
    if(/(?:住宿|酒店|每间|房型|每组|相机|摄影|拍摄|分成|[一两二三四五六七八九十\d]间|房间)[:：]?$/.test(title.slice(0,hit.index)))continue;
    const n=hit[1]==='双'?2:hit[1]==='单'?1:checklist.number(hit[1]);
    if(Number.isInteger(n))participants.push(n);
  }
  const budgets=[...text.matchAll(/(?<!人均|每人|个人|单人|单项|交通|餐饮|酒店|住宿|门票)(?:全队(?:总)?预算|全程(?:总)?预算|总预算|预算上限|预算目标|预算总额)(?:为|是|:|=|不超过|约|为约|控制在|共|共计)?(\d+(?:\.\d{1,2})?万?)(?:元|人民币|,|$)/g)]
    .map(m=>fen(m[1])).filter(Number.isInteger);
  return {people:[...group,...participants,...party],days,nights,budgets};
}
// Check explicit day-by-day schedules only. A date range on a cover is
// not evidence that the intermediate days were described.
function dailyCoverage(text,days){
  const body=text.normalize('NFKC').replace(/[ \t]/g,'');
  const numbered=new Set(),dates=new Set();
  const ordinal=/(?:第([一二两三四五六七八九十0-9]{1,3})[天日]|(?<![A-Za-z])D(?:ay)?(\d{1,2})(?!\d))(?:[-~—至到、和](?:第|D(?:ay)?)?([一二两三四五六七八九十0-9]{1,3})(?:[天日]|(?!\d)))?/gi;
  for(const m of body.matchAll(ordinal)){
    const start=checklist.number(m[1]||m[2]),end=checklist.number(m[3])||start;
    if(start>=1&&start<=end&&end<=31)for(let n=start;n<=end;n++)numbered.add(n);
  }
  for(const m of body.matchAll(/(?<![\d.])(\d{1,2})(?:月|[./-])(\d{1,2})日?(?![\d元%])/g)){
    if(+m[1]>=1&&+m[1]<=12&&+m[2]>=1&&+m[2]<=31)dates.add(+m[1]+'-'+Number(m[2]));
  }
  if(!days||days>31)return !!(dates.size||numbered.size);
  return dates.size>=days||Array.from({length:days},(_,i)=>i+1).every(n=>numbered.has(n));
}
function costs(grid){
  const sheet=examine(grid,()=>{},()=>{});
  if(!sheet||sheet.totalRow<0)return;
  const item=grid.headers.findIndex(h=>/^(?:项目|类别|费用项目|科目|名称|开支|费用项|支出项目)$/.test(compact(h)));
  const details=new Map(),duplicates=new Set();
  if(item>=0)for(const [i,row] of grid.rows.entries()){
    if(i===sheet.totalRow)continue;
    const key=compact(row[item]);
    if(details.has(key))duplicates.add(key);
    if(key)details.set(key,fen(row[sheet.col]));
  }
  for(const k of duplicates)details.delete(k);
  return {...sheet,details};
}
function verify(job,files,tables,finance,check,note){
  if(!files.some(f=>['docx','pptx','xlsx'].includes(f.ext)))return;
  const texts=money.entries(job).map(r=>r.text),request=texts.join('\n');
  const trip=checklist.travel(request);
  const docs=files.filter(f=>['docx','pptx'].includes(f.ext));
  const books=tables.filter(t=>/\.xlsx$/i.test(t.name));
  const mode=require('./file-rules.cjs').relation(job).mode;
  const one=books.length===1&&(!mode||mode==='joint')?costs(books[0]):null;
  const scope=trip?checklist.facts(texts):{};
  const window=trip?dates.windows(texts):{};
  const rules=trip?money.rules(job):{};
  const expected={...scope,budgets:rules.total?.value};
  const records=new Map(files.filter(f=>['xlsx','docx','pptx'].includes(f.ext)).map(f=>[f,trip?metrics(f.body):{}]));
  if(trip){
    if(window.trip?.unclear||window.hotel?.unclear)note('日期范围或年份有歧义，未核对具体日历，请确认出行、入住及退房日期。');
    if(window.trip?.dates){
      if(scope.days!=null&&window.trip.dates.length!==scope.days)note('出行日期与所写天数不一致，待确认行程天数。');
      expected.days??=window.trip.dates.length;
    }
    const lodging=window.hotel?.dates;
    const nights=lodging?lodging.length-1:scope.nights;
    if(lodging&&scope.nights!=null&&nights!==scope.nights)note('入住退房日期与要求中的晚数不一致，请确认，以入住至退房的间隔核对。');
    expected.nights=nights;
    const all=[];
    for(const [f,record] of records){
      if(f.ext!=='xlsx'){
        const stay=dates.windows([f.body]).hotel;
        if(stay?.dates)record.nights.push(stay.dates.length-1);
        if(stay?.unclear)note(f.name+' 入住日期存在多种可能，请确认住宿总晚数。');
      }
      for(const n of new Set(record.nights))all.push({n,name:f.name});
    }
    if(nights==null&&new Set(all.map(a=>a.n)).size>1){
      if(/分段住|换酒店|分别入住|换住宿|分开住|多家酒店/.test(request))note('有不同住宿安排，请按各段入住和退房时间核对总晚数。');
      else check('各份住宿晚数一致',false,'住宿晚数互相矛盾，'+all.map(a=>a.name+' 写了 '+a.n+' 晚').join('，')+'。请核对入住、退房和概览');
    }
    verifyFigures([...records.keys()],request,finance,expected,
      books.length>1||!!mode&&mode!=='joint'||rules.unknown.some(v=>v.name==='总额'),check,note,one?books[0]:null);
  }
  const compare=(found,f)=>{
    for(const [key,label,unit] of [['people','全队人数','人'],['days','全程天数','天'],['nights','住宿晚数','晚'],['budgets','全队总预算','元']]){
      const target=expected[key];
      if(!Number.isInteger(target))continue;
      const hits=found[key];
      const bad=hits.find(n=>n!==target);
      const print=n=>String(key==='budgets'?n/100:n)+unit;
      if(hits.length)check(f.name+' · '+label+' '+print(target),bad==null,
        f.name+' 的'+label+'写了 '+print(bad)+'，最新要求为 '+print(target)+'。请按最新条件更新全部成品');
      else if(key!=='nights'&&f.ext!=='xlsx'&&docs.length>1&&/每份|各份|三份|统一|一致/.test(request)){
        check(f.name+' · '+label,false,f.name+' 未明确写出'+label+'，请在概览标明“'+label+' '+print(target)+'”');
      }
    }
  };
  if(one&&trip&&/改价|修改单价|调整单价|可调价/.test(request)){
    const info=require('./workbook.cjs').planGrid(books[0],()=>{},{skipSum:true});
    check(one.name+' 可改价并自动合计',info.unit>=0&&info.quantity>=0&&info.total>=0,
      one.name+' 请提供数量、单价（元）、金额（元）及末行合计，以便修改价格后自动重算');
  }
  if(trip)for(const f of files.filter(f=>f.ext==='xlsx'&&one?.name===f.name))compare(records.get(f),f);
  for(const f of docs){
    let dated=false;
    const perDate=/(?:以|按|用)日期(?:作为?|为|当作|列出)?(?:每天|逐日|每日)的?(?:小?标题|行程|安排)|每天(?:一段|一条|一行|一个小?标题)(?:具体)?(?:路线|行程|安排)?/.test(request);
    const every=/每日安排|每天安排|逐日安排|每日行程|逐日行程|每天的?行程|按天列/.test(request);
    const daily=every||perDate&&f.ext==='docx';
    if(trip){
      compare(records.get(f),f);
      dated=dates.checkDays(f,window.trip,daily&&(perDate&&f.ext==='docx'||f.ext==='pptx'||docs.length===1||/(?:各份|每份|攻略(?:正文)?(?:里|中)?(?:都|也)?(?:写明|列出|列明|包括|含))[^，。\n]{0,12}(?:每日|逐日)/.test(request)),check,note);
    }
    const grids=markdown(f).map(grid=>({grid,cost:costs(grid)})).filter(x=>x.cost);
    if(grids.length===1){
      const {grid,cost}=grids[0];
      if(grid.headers.some(h=>/^单价/.test(compact(h)))&&grid.headers.some(h=>/^数量/.test(compact(h))))
        require('./workbook.cjs').planGrid(grid,check,{skipSum:true});
      if(one&&one.details.size&&cost.details.size){
        const matched=Array.from(cost.details).filter(([k])=>one.details.has(k));
        const mismatch=matched.find(([k,n])=>one.details.get(k)!==n);
        if(matched.length)check(f.name+' 与 '+one.name+' 的 '+matched.length+' 个同名分项金额',!mismatch,
          mismatch?f.name+' 的“'+mismatch[0]+'”是 '+mismatch[1]/100+' 元，'+one.name+' 中为 '+one.details.get(mismatch[0])/100+' 元。请统一分项金额':'');
      }
    }
    if(f.ext!=='pptx'||!trip)continue;
    if(one&&/预算明细|费用明细|列出.{0,6}费用/.test(request))
      check(f.name+' 有可编辑的预算明细表',grids.length>0,f.name+' 请用可编辑的预算明细表列出项目、金额（元）和合计');
    if(finance?.missing.includes(f.name)&&one)check(f.name+' 的费用合计',false,f.name+' 需要全程费用合计，以便与明细核对');
    if(daily&&!dated){
      check(f.name+' 标明每日安排',dailyCoverage(f.body,expected.days),f.name+' 请按日期或第几天分别列出'+(scope.days?scope.days+'天的':'')+'每日安排');
    }
    if(/待核实事项|需要查证/.test(request))
      check(f.name+' 提醒出发前核实',/核实|查证|确认|核对|复查|查询|查验/.test(f.body),f.name+' 请列出需要出发前核实的内容');
  }
}
module.exports={verify,metrics};
