'use strict';
const TripCalendar=(()=>{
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
// Length is an attribute of a complete itinerary, not of "最后两天",
// "每一天" or an action such as "提前一天购票".
const validDuration=(s,i)=>!/(?:第|每|最后|头|前|后|倒数|剩下|其中|提前|推迟|延长|缩短|减少|增加|多待|多玩|少玩|至少|最多|仅第|每隔|某|另|同|那|这|住满|休息|停留|游览|预留|往前|往后|半|改期前|漏掉|漏写|不漏|不落|缺少|少写|跳过|遗漏|每隔一个|任何|随便|任意|当天玩|第一天玩|其中玩|不可缺少|不可少)$/.test(s.slice(0,i))&&
  !/^(?:一|1)(?:个)?天(?:都|也|都要|也要)?(?:不能|不可|不许|不准|不要|不得|不漏|不差|不落|不少|不能少|一个|一行|一条|一段|一个标题|写一|列一|分一)/.test(s.slice(i));
function duration(t,num){
  const value='[一二两三四五六七八九十百零〇0-9]{1,5}';
  const re=new RegExp('(?<![第每再加减.\\d一二两三四五六七八九十百零〇])('+value+')(?:个)?(?:天|日游)(?!前|后|内)(?:[,、和]?('+value+')(?:晚|夜))?','g');
  const direct=new RegExp('(?:旅途天数|行程天数|天数)(?:改为|改成|调整为|为|是|:|=)?('+value+')(?![晚日元0-9])','g');
  const matches=[...t.matchAll(re)].filter(m=>validDuration(t,m.index)&&
    !/^(?:一餐|三餐|一份|一表|一页|一段|一个|一夜游览)/.test(t.slice(m.index+m[0].length))&&
    !/(?:可能|如果|假如|要不要|考虑|是否|不要把|不要将|不要改成|不改成|不要改为|别改成)[^,。;\n]{0,10}$/.test(t.slice(0,m.index)));
  const total=matches.at(-1),labelled=[...t.matchAll(direct)].at(-1);
  const last=labelled&&(!total||labelled.index>total.index)?labelled:total;
  const stay=[...t.matchAll(new RegExp('(?:住|住宿|共住|连住|共计|住宿改为|住宿改成)('+value+')(?:晚|夜)','g'))].at(-1);
  return {days:num(last?.[1])||undefined,nights:num(stay?.[1]||last?.[2]),at:last?.index};
}
function point(d){
  const m=/^(\d+)月(\d+)日$/.exec(d.date);
  return [d.year,+m[1],+m[2]];
}
function resize(old,size){
  if(!old?.dates||size<1||size>31)return {unclear:true};
  if(size<=old.dates.length)return {dates:old.dates.slice(0,size)};
  const origin=point(old.dates[0]);
  const [year,month,first]=origin;
  const options=[];
  for(const y of year?[year]:[2000,2001,1999]){
    const d=new Date(Date.UTC(y,month-1,first+size-1));
    if(new Date(Date.UTC(y,month-1,first)).getUTCDate()!==first)continue;
    options.push([year?d.getUTCFullYear():undefined,d.getUTCMonth()+1,d.getUTCDate()]);
  }
  if(!options.length||new Set(options.map(x=>x.join('/'))).size!==1)return {unclear:true};
  return calendar([null,...origin,...options[0]]);
}
const short=/(?<![.\d])(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})[日号]/.source;
const move='(?:改(?:为|成|在|至|~)?|调整(?:为|~)|变(?:成|为)|更正为|换(?:成|为)|提前(?:~|至|到|为)|推迟(?:~|至|到|为)|延(?:期|后)(?:~|至|为)|缩短(?:为|~|至))';
const skip=/(?:申请|报名|门票|酒店|入住|退房|约票|营业|闭馆|开放|限流|订票|预约|活动时间|会议|提交|截止|如果|可能|假如|是否|不要|不必|不想|不再|考虑|别)(?:日期|时间|日)?[^,。;\n]{0,9}$/;
const back=/(?:回程|返程|返回|回家|返家|返航|返[沪杭京深穗]|结束)(?:日[期子]?|时间)?(?:由|从)?$/;
const start=/(?:出发|出行首|起程|启程|开始)(?:日[期子]?|时间)?(?:由|从)?$/;
function updateEnds(prior,t){
  if(!prior?.dates)return;
  let first=point(prior.dates[0]),last=point(prior.dates.at(-1)),edited=false;
  const same=(a,y,m,d)=>(!y||!a[0]||a[0]===+y)&&(!m||a[1]===+m)&&a[2]===+d;
  const change=(side,y,m,d)=>{
    const was=side?last:first;
    const value=[+y||was[0],+m||was[1],+d];
    if(side)last=value;else first=value;
    edited=true;
  };
  // Match a previous date only against the two active endpoints, never
  // against a hotel/booking time or an unrelated day in the middle.
  for(const m of t.matchAll(new RegExp(short+move+short,'g'))){
    const prefix=t.slice(0,m.index),[,y1,m1,d1,y2,m2,d2]=m;
    if(skip.test(prefix))continue;
    const a=same(first,y1,m1,d1),b=same(last,y1,m1,d1);
    if(!a&&!b)continue;
    if(a&&b&&!start.test(prefix)&&!back.test(prefix))return {unclear:true};
    if((start.test(prefix)&&!a)||(back.test(prefix)&&!b))return {unclear:true};
    change(back.test(prefix)||!start.test(prefix)&&b,y2,m2,d2);
  }
  if(!edited)for(const m of t.matchAll(new RegExp(short,'g'))){
    const prefix=t.slice(0,m.index).replace(new RegExp('(?:'+move+'|定在|现在是|为|是|:)$'),''),tail=t.slice(m.index+m[0].length);
    if(skip.test(prefix)||/^不变|^保持/.test(tail))continue;
    const depart=start.test(prefix)||/^(?:当天)?出发/.test(tail);
    const arrive=back.test(prefix)||/^(?:当天)?(?:返程|回程|返家|回家|返航|回到出发地|返[沪杭京深穗])/.test(tail);
    if(depart!==arrive)change(arrive,...m.slice(1));
  }
  return edited?calendar([null,...first,...last]):undefined;
}
function resolve(parts,num){
  let trip,hotel,days,nights,amended=false;
  for(const raw of parts){
    const t=normalize(raw);
    const size=duration(t,num);
    const prior=trip,oldDays=days,oldNights=nights;
    const stays=[...t.matchAll(stay),...t.matchAll(stayPrefix)].map(calendar);
    const spans=[];
    for(const hit of t.matchAll(range)){
      const start=hit.index,prefix=t.slice(Math.max(0,start-15),start),suffix=t.slice(start+hit[0].length);
      if(/(?:预算|费用|价钱|价格|单价|票价|汇率|版本|分数|每人|身高|距离|时长|预订|抢票|售票|营业|开放|预售|优惠|预约)[^,。;\n]{0,6}$/.test(prefix)||/^(?:闭馆|闭园|期间闭|开放|停业|营业时间|休息|预约|限流|优惠|%|元|公里)/.test(suffix))continue;
      const value=calendar(hit);
      if(/(?:住宿|入住|住酒店|酒店日期)[:为]?$/.test(prefix)||/^(?:住店|住酒店|入住|住宿)/.test(suffix))stays.push(value);
      else {
        if(/(?:改为|改成|替换为|提前~|延长~|缩短~|缩减~|调整为|变为|改~)$/.test(prefix))spans.length=0;
        spans.push(value);
      }
    }
    const only=xs=>new Set(xs.map(x=>JSON.stringify(x))).size===1?xs[0]:{unclear:true};
    if(spans.length)trip=only(spans);
    else if(prior?.dates){
      const update=updateEnds(prior,t);
      const lead=size.at!=null?t.slice(0,size.at):'';
      const relative=/(?:减少|缩短|缩减|少玩|少待|延长|增加)([一二两三四五六七八九十\d]{1,3})天/.exec(t);
      const early=/(?:回程|返程|回家)(?:日期|时间)?提前([一二两三四五六七八九十\d]{1,3})天|提前([一二两三四五六七八九十\d]{1,3})天(?:回程|返程|回家)/.exec(t);
      if(update)trip=update;
      else if(early&&!skip.test(t.slice(0,early.index)))trip=resize(prior,prior.dates.length-num(early[1]||early[2]));
      else if(size.days&&/(?:现在|只玩|只待|共|全程|行程|旅行|只要|改成|改为|变成|调整为|减为|缩短为|缩减为|[~])(?:再|仅|按|玩|剩下)?$/.test(lead))
        trip=resize(prior,size.days);
      else if(relative&&!skip.test(t.slice(0,relative.index))&&
        !/(?:票|订房|会议|活动|出差|停留|项目|住宿|假期|预算|房间|当地).{0,6}$/.test(t.slice(0,relative.index))){
        const delta=num(relative[1]);
        if(delta)trip=resize(prior,prior.dates.length+(/延长|增加/.test(relative[0])?delta:-delta));
      }
    }
    const changed=!!prior&&trip!==prior&&JSON.stringify(trip)!==JSON.stringify(prior);
    if(changed||prior&&size.days&&size.days!==oldDays)amended=true;
    if(stays.length)hotel=only(stays);
    else if(changed&&hotel?.dates&&JSON.stringify(hotel.dates)===JSON.stringify(prior.dates)&&
        !/住宿不变|入住.{0,5}不变|退房.{0,5}不变|酒店不变|分段住/.test(t))hotel=trip;
    if(size.days||changed){
      days=size.days??trip?.dates?.length;
      // Do not invent hotel nights from a standalone day count. Preserve a
      // previously explicit full stay, unless another lodging window exists.
      nights=size.nights??(changed&&days&&prior.dates&&oldNights===prior.dates.length-1&&
        (!oldDays||oldDays===prior.dates.length)&&!hotel?.dates?days-1:undefined);
    }else if(size.nights!=null)nights=size.nights;
    if(changed&&hotel?.dates&&size.nights==null)nights=hotel.dates.length-1;
    if(!days&&trip?.dates)days=trip.dates.length;
  }
  return {trip,hotel,days,nights,amended};
}
return {resolve,normalize,date,label,validDuration};
})();
if(typeof module!=='undefined')module.exports=TripCalendar;
