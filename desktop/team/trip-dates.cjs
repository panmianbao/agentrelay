'use strict';
// Dates in the user's request are calendar dates, not local timestamps.
// Without a year, compare two possible leap-year calendars. A range that
// differs between them needs review rather than an invented date.
const normalize=s=>String(s||'').normalize('NFKC').replace(/[ \t*\x60]/g,'').replace(/[–—~～至到]/g,'~');
const day=86400000;
const date=String.raw`(?<![\d.])(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})(?:日|号)?(?![\d元%万千])`;
const end=String.raw`(?:(\d{4})[年./-])?(?:(\d{1,2})[月./-])?(\d{1,2})(?:日|号)?(?![\d元%万千天晚夜])`;
const range=new RegExp(date+'(?:~|-|起~)'+end,'g');
const stay=new RegExp(date+'(?:下午|晚上|中午|当天)?(?:办理)?入住[,、;]?~?'+end+'(?:早上|上午|中午|当天)?(?:办理)?(?:退房|离店)','g');
const stayPrefix=new RegExp('入住(?:日期|时间)?[:为]?'+date+'[,、;]?~?(?:退房|离店)(?:日期|时间)?[:为]?'+end,'g');
const label=(m,d)=>Number(m)+'月'+Number(d)+'日';
function calendar(hit){
  const [,y,m,d,yy,mm,dd]=hit;
  const a=+m,b=+(mm||m),cross=b<a;
  if(!a||a>12||!b||b>12||+d>31||+dd>31||!+d||!+dd)return {unclear:true};
  const years=y?[+y]:yy?[+yy-Number(cross)]:[2000,2001,1999];
  const choices=[];
  for(const year of years){
    const finish=yy?+yy:year+Number(cross),first=Date.UTC(year,a-1,+d),last=Date.UTC(finish,b-1,+dd);
    if(new Date(first).getUTCDate()!==+d||new Date(last).getUTCDate()!==+dd||last<first||last-first>30*day)continue;
    const days=[];
    for(let ms=first;ms<=last;ms+=day){
      const dt=new Date(ms);
      days.push({date:label(dt.getUTCMonth()+1,dt.getUTCDate()),year:y||yy?dt.getUTCFullYear():undefined});
    }
    choices.push(days);
  }
  if(!choices.length||choices.some(v=>v.length!==choices[0].length))return {unclear:true};
  return {dates:choices[0]};
}
function windows(parts){
  let trip,hotel;
  for(const raw of parts){
    const t=normalize(raw);
    const nights=[...t.matchAll(stay),...t.matchAll(stayPrefix)].map(calendar);
    const spans=[];
    for(const hit of t.matchAll(range)){
      const start=hit.index,prefix=t.slice(Math.max(0,start-15),start),suffix=t.slice(start+hit[0].length);
      if(/(?:预算|费用|价钱|价格|单价|票价|汇率|版本|分数|每人|身高|距离|时长|预订|抢票|售票|营业|开放|预售|优惠|预约)[^,。;\n]{0,6}$/.test(prefix)||/^(?:闭馆|闭园|期间闭|开放|停业|营业时间|休息|预约|限流|优惠|%|元|公里)/.test(suffix))continue;
      const value=calendar(hit);
      if(/(?:住宿|入住|住酒店|酒店日期)[:为]?$/.test(prefix)||/^(?:住店|住酒店|入住|住宿)/.test(suffix))nights.push(value);
      else spans.push(value);
    }
    const only=xs=>new Set(xs.map(x=>JSON.stringify(x))).size===1?xs[0]:{unclear:true};
    if(spans.length)trip=only(spans);
    if(nights.length)hotel=only(nights);
  }
  return {trip,hotel};
}
function headings(copy){
  const headers=[],rows=[],mentions=[];
  for(const line of normalize(copy).split(/\r?\n/)){
    // Grouped cover ranges and incidental dates in running text are not
    // daily entries. A section title, standalone row or list line can be.
    if(!line||/(?:^|[|，,])(?:合计|总计|备注)/.test(line))continue;
    const h=/^(?:#{1,6}|\|)/.test(line),body=line.replace(/^(?:#{1,6}|\||[-•>]|[0-9]+[、)])+/,'');
    const hit=new RegExp(date).exec(body);
    if(!hit)continue;
    const before=body.slice(0,hit.index),after=body.slice(hit.index+hit[0].length);
    if(/^(?:~|-)(?:\d{4}[年./-])?\d/.test(after))continue;
    if(!/^(?:(?:行程|每日安排|每日行程|行程安排|日期|上海|行程第|行程日|行程安排第)?(?:第[一二三四五六七八九十\d]+[日天]|D(?:ay)?\d{1,2})?[|、:（([-]*)$/i.test(before)){
      if(h&&before.length<=26&&/^[（(【|:]/.test(before.slice(-1))&&/日|号/.test(hit[0]))mentions.push({date:label(hit[2],hit[3]),year:+hit[1]||undefined});
      continue;
    }
    if(!/月|日|号/.test(hit[0])&&/^\d|^[:.]\d|^(?:公里|元|万|折|%)/.test(after))continue;
    const row={date:label(hit[2],hit[3]),year:+hit[1]||undefined};
    (h&&!line.startsWith('|')?headers:rows).push(row);
  }
  return headers.length?headers:rows.length?rows:mentions;
}
function checkDays(f,trip,required,check,note){
  if(!trip?.dates)return false;
  const actual=headings(f.body),expected=trip.dates;
  if(!actual.length&&!required)return false;
  if(actual.length===1&&expected.length>1&&!required)return false;
  const matches=(x,d)=>x.date===d.date&&(!x.year||!d.year||x.year===d.year);
  const show=x=>(x.year?x.year+'年':'')+x.date;
  const missing=expected.filter(e=>!actual.some(a=>matches(a,e))).map(show);
  const outside=actual.filter(a=>!expected.some(e=>matches(a,e))).map(show);
  const seen=new Set(),repeats=new Set();
  for(const x of actual){
    if(seen.has(x.date))repeats.add(x.date);
    seen.add(x.date);
  }
  const issues=[];
  if(missing.length)issues.push('缺少 '+missing.join('、'));
  if(outside.length)issues.push('超出日期范围 '+outside.join('、'));
  if(repeats.size)issues.push('重复 '+[...repeats].join('、'));
  if(!issues.length&&actual.some((a,i)=>!matches(a,expected[i])))issues.push('顺序与行程不一致');
  if(issues.length&&!required&&actual.length<expected.length&&!outside.length&&!repeats.size){
    note(f.name+' 只标了部分日期，未完整核对每日安排。');return false;
  }
  check(f.name+' 逐日日期与行程一致',!issues.length,
    f.name+' 的每日安排'+issues.join('，')+'。请按日期逐日标注，一天一个标题，封面起止日期不能代替每日安排');
  return true;
}
module.exports={windows,headings,checkDays};
