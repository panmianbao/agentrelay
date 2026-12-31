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
// Apply a daily calendar to the requested document(s), not automatically
// to a set of summary slides. Revisions may explicitly remove that detail.
function dayPlan(texts,ext,count){
  let daily=false,required=false,overview=false;
  // Resolve the original use before considering how many files survived.
  // A sentence about “汇报” still refers to the cancelled presentation.
  const presentation=/PPTX?|PowerPoint|幻灯片|演示文稿|演示稿/i;
  const hasSlides=texts.some(s=>presentation.test(s));
  const writtenReport=texts.some(s=>/(?:Word|DOCX|文档)\s*(?:版|格式的?)?\s*汇报|汇报(?:稿|材料)?\s*(?:用|做成|改成|改为|转成)\s*(?:Word|DOCX|文档)/i.test(s));
  for(const raw of texts){
    const clauses=String(raw).normalize('NFKC').replace(/[ \t]/g,'').split(/([,。;!\n])/);
    let context='';
    for(const clause of clauses){
      if(clause===',')continue;
      if(!clause||/^[。;!\n]$/.test(clause)){context='';continue;}
      const report=/(?:^|演示|活动|项目|旅行|行程|出行|经费|成果|做|交|另|而)汇报(?:材料|稿|部分|版)?(?:只|仅|改|换|用|做|保留|按|逐|每|不|要|需|无|写|给|包含|提供|展示)/.test(clause);
      const word=/Word|DOCX|文档|正文/i.test(clause)||report&&writtenReport;
      const slides=presentation.test(clause)||report&&hasSlides&&!word;
      const all=/每份|各份|两份都|三份都|全部文件/.test(clause)||word&&slides;
      const local=all?'all':slides?'pptx':word?'docx':'';
      if(local)context=local;
      const applies=local||(/^(?:只需|仅需|不需要|不必|不要|无需|不用|可省去|取消|也不用|也不需要)/.test(clause)?context:'');
      if(applies&&applies!=='all'&&applies!==ext)continue;
      const summary=/(?:只|仅|改为|换成|做成|用|保留)(?:需要?|要|给|交|写|显示|展示|提供|保留|做|出|放|一份|行程|旅行|路线|整体|全程|简要|简单|一页|两页|一张|总体){0,5}(?:概览|总览|概况|概述|摘要|概括|要点|总结)|(?:概览|总览|摘要)(?:版|即可|就行|为主)|(?:不用|不需要|无需|取消|不要|不必|不要求|不用再)(?:再|按|列|写|列出|包含|提供|展示|单独|保留|给|做|强制){0,4}(?:每天|每日|逐日|按天|按日期)/.test(clause);
      if(summary&&(slides||word||count===1||all||/不用|不必|无需|取消|不需要|不要求/.test(clause))){
        overview=true;required=false;daily=false;continue;
      }
      const dateFirst=/(?:以|按|用)(?:具体|实际|完整)?日期(?:作为?|为|当作|列出|写出)?(?:每一天|每天|逐日|每日)的?(?:小?标题|行程|安排|路线)/.test(clause);
      const dayFirst=/(?:每一天|每天|每日|逐日|按天|逐天|每个出行日)[^,。;!\n]{0,18}(?:日期|年月日|几月几日|月日|一个小?标题|一[段条行])/.test(clause);
      const noOmissions=/(?:不漏|不落|不要漏掉|不要遗漏|不能漏掉|不能遗漏)(?:任何)?[一1]天|[一1]天(?:都|也)?(?:不漏|不落|不少)|逐天(?:写明|列出|写出|注明)|(?:一|1)天(?:都|也)?(?:不能|不得|不要|不许|不准|不可)(?:漏|少|缺|落|跳过)|逐日(?:列明|写明|列出|写出|展开)/.test(clause);
      const perDate=dateFirst||dayFirst||noOmissions;
      const every=/每日安排|每天安排|逐日安排|每日行程|逐日行程|每天的?行程|按天列/.test(clause);
      if(!perDate&&!every)continue;
      if(overview&&!word&&!slides&&!all&&ext==='pptx'&&count>1)continue;
      if(perDate&&!every&&!all&&!slides&&ext==='pptx'&&count>1)continue;
      overview=false;daily=true;
      required=required||perDate||word||slides||all||ext==='pptx'||count===1||/攻略(?:正文)?(?:里|中)?(?:都|也)?(?:写明|列出|列明|包括|含)/.test(clause);
    }
  }
  return {daily,required,overview};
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
  if(!issues.length){
    const first=actual.findIndex((a,i)=>!expected[i]||!matches(a,expected[i]));
    if(first!==-1)issues.push('顺序与行程不一致，第 '+(first+1)+' 天应为 '+show(expected[first])+'，写成了 '+show(actual[first]));
  }
  if(issues.length&&!required&&actual.length<expected.length&&!outside.length&&!repeats.size){
    note(f.name+' 只标了部分日期，未完整核对每日安排。');return false;
  }
  check(f.name+' 逐日日期与行程一致',!issues.length,
    f.name+' 的每日安排'+issues.join('，')+'。请按日期逐日标注，一天一个标题，封面起止日期不能代替每日安排');
  return true;
}
module.exports={windows,headings,checkDays,itinerary,dayPlan};
