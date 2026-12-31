'use strict';
// The editor and acceptance use one calendar. Heading extraction is local
// to the checker and never treats example text as a user change.
const {date,label,normalize,resolve}=require('../ui/calendar.js');
function windows(parts){
  const {trip,hotel}=resolve(parts,require('../ui/preflight.js').number);
  return {trip,hotel};
}
function itinerary(parts){
  const list=require('../ui/preflight.js');
  if(parts.length<2||!list.travel(parts[0]))return;
  const {trip,days,nights,amended}=resolve(parts,list.number);
  if(!amended)return;
  if(trip?.unclear||trip?.dates&&days!==trip.dates.length)
    return {question:'请确认最终行程。起止日期和天数还不能对应，请写明完整的出发日、返程日和总天数，如“2027年7月1日至7月7日，共7天6晚”。'};
  if(!trip?.dates)return;
  const show=d=>(d.year?d.year+'年':'')+d.date;
  return {start:show(trip.dates[0]),end:show(trip.dates.at(-1)),days,...(nights!=null?{nights}:{})};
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
module.exports={windows,headings,checkDays,itinerary};
