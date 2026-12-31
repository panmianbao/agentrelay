'use strict';
// Resolve meeting edits independently of the travel calendar. Group membership,
// the admission counter and the number of chairs are different quantities.
const {number}=require('../ui/preflight.js');
const clean=s=>String(s||'').normalize('NFKC').replace(/[ \t]/g,'');
const label=s=>clean(s).replace(/(?:小?组|队)$/,'');
const whole=rows=>rows.reduce((n,x)=>n+x.count,0);
const escaped=s=>s.replace(/[.*+?^$()|[\]\\]/g,'\\$&');
const dateRe=/(?<!\d)(?:\d{4}[年./-])?(\d{1,2})[月./-](\d{1,2})(?:日|号)/g;
const interval=/(上午|下午|晚上)?(?<!\d)(\d{1,2})(?::(\d{2})|[时点](?:(\d{1,2})分?)?)\s*(?:至|到|—|–|-|~)\s*(上午|下午|晚上)?(\d{1,2})(?::(\d{2})|[时点](?:(\d{1,2})分?)?)/g;
const totalPhrase=/(?:总座数|总席数|总(?:座位|席位)(?:数|数量)?|座位总数|席位总数|共需|最终共|合计|总共|共计)(?:改为|调整为|改成|应为|为|是|共计|:)?(\d{1,6})个?(?:席位|座位|席)/g;
const reservation=/(?:另(?:外)?|额外|再)?(?:预留|留出|留|备用)(?:位子|座位|席位|名额|位|席)?(?:(?:从|由)\d{1,5}个?(?:预留)?(?:位子|座位|席位|名额|位|席|个)?)?(减少到|减少至|减少|增加到|增加至|增加|改为|变为|改成|调整为|调整到|调为|缩减至|减为|减到|减至|改到|只要|只留|为|共|:|减|加)?([0-9一二两三四五六七八九十]{1,5})(?:个)?(?:预留|备用)?(?:座位|席位|席|位|座|个|人|(?=[,。;、\n]|$))/g;
// A reserve count can precede its label ("2 席预留"). Do not consume a
// following clause such as "18 席预留 2 席", where 18 is still the total.
const reserveTail=/^(?:个)?(?:(?:座位|席位|席)(?:为|是|作|用作|作为|留作|用于|列为|属于)?(?:预留|备用|机动)(?!(?:位子|座位|席位|名额|位|席)?(?:为|是|共|:|改为|变为|从|由)?[0-9一二两三四五六七八九十])|(?:预留|备用|机动)(?:座位|席位|位|席))/;
// In “含 3 席预留共 26 席” the word 预留 belongs to the left quantity.
// In “总共 26 席预留 3 席” it belongs to the right one. All three readers
// (requested, reserved, and total seats) must group the words identically.
const tailWithTotal=/^个?(?:座位|席位|席)(?:为|作|作为|留作|用于)?(?:预留|备用|机动)(?:席位|席|座位)?(?:在内)?(?:总共|共计|共需|共|合计|总计)(?=[0-9一二两三四五六七八九十]{1,7}个?(?:席位|座位|席))/;
function afterReserveTotal(text,offset){
  return /[0-9一二两三四五六七八九十]个?(?:座位|席位|席)(?:为|作|作为|留作|用于)?(?:预留|备用|机动)(?:席位|席|座位)?(?:在内)?(?:总共|共计|共需|共|合计|总计)$/.test(clean(text.slice(Math.max(0,offset-42),offset)));
}
function reserveDetail(text,offset){
  const tail=clean(text.slice(offset,offset+48));
  return reserveTail.test(tail)||tailWithTotal.test(tail);
}
function reservations(text){
  const values=[...text.matchAll(reservation)].filter(m=>!afterReserveTotal(text,m.index+m[0].lastIndexOf(m[2])));
  for(const hit of text.matchAll(/[0-9一二两三四五六七八九十]{1,7}(?=个?(?:座位|席位|席|预留|备用|机动))/g)){
    if(reserveDetail(text,hit.index+hit[0].length))
      values.push({index:hit.index,2:hit[0]});
  }
  return values.sort((a,b)=>a.index-b.index);
}
function checkReserve(event,body,name,check){
  if(event?.reserve==null||!event.groups)return;
  const values=reservations(clean(body)).map(m=>number(m[2]));
  if(values.length)check(name+' · 预留 '+event.reserve+' 席',values.every(n=>n===event.reserve),name+' 预留数应为 '+event.reserve+' 席。');
}
const excluded=['抽奖','合影','致辞','颁奖','表演','茶歇','自由交流','互动游戏','开场白','闭幕式','签到'];
function stamp(h,m,period){
  const hour=Number(h)+(period&&period!=='上午'&&+h<12?12:0);
  return hour<=23&&+m<60?String(hour).padStart(2,'0')+':'+String(m).padStart(2,'0'):null;
}
function span(m){
  const a=stamp(m[2],m[3]||m[4]||0,m[1]),b=stamp(m[6],m[7]||m[8]||0,m[5]||m[1]);
  return a&&b?a+'至'+b:null;
}
const date=m=>+m[1]+'月'+ +m[2]+'日';
const hypothetical=/(?:如果|考虑|是否|可能|假如|不必|不要改|不用改|暂不|别改|不要取消|不取消)/;
function groupsOf(text){
  const list=new Map();
  for(const m of text.matchAll(/(?:^|[、,。:;和与及+\n])(?:读书会|交流会|研讨会|见面会|其中|参加者|参加人员为?|参与人员为?|分别为|分组|包括|还有|共|安排|恢复|增加|新增|再加|加上|保留|剩下|余下|取消|去掉|移除|减少|删去|除去){0,4}([\p{Script=Han}A-Za-z0-9_-]{1,12}?(?:组|队))(?:人数)?(?:共|:|有|为|各|改为|改成|调整为|剩)?(\d{1,5})(?:个)?(?:名|人|位)(?!次|均|民币)/gu)){
    if(/^(?:全队|团队|每组|各组|每队|各队|总人数|每小组|小组|一共|共计|全组|活动组)$/.test(m[1]))continue;
    list.set(m[1],+m[2]);
  }
  return list;
}
// Resolve the quantity in the same clause as the group. An explicit
// destination (“减少到”) replaces the count. “减少” alone subtracts.
const participant=/^(?:的)?(?:参会)?(?:人数|名额)?(?:[,、]?(?:请|现在|本次|这次|最终|实际|一共|现|已|就|只需|只){0,3})(?:(?:原本|原有|原来|原为|从|由)?\d{1,5}(?:个)?(?:人|名|位)?(?=[,、]?(?:现|本次|改|调|缩|变|减|降|增|加|剩|只来)))?[,、]?(?:现在|本次|现|变动后)?(减少到|减少为|减少至|缩减到|缩减为|缩减至|增加到|增加至|调整为|调整到|调整至|调为|调到|改到|改为|改成|减到|减至|减为|降到|降为|变为|增到|增至|加到|剩下|仅剩|剩|还有|来|到场|出席|参加|增派|增加|新增|多来|加|少来|少了|减少|减去|减|共|:|有|为)?(?:了)?([0-9零一二两三四五六七八九十]{1,5})(?:个)?(?:人|名|位)(?!次|均|民币)/;
function groupEdit(s,name,activeCount){
  const short=escaped(label(name)),full=escaped(name);
  const title=short.length>1?'(?:'+full+'|'+short+'(?=\\d+人))':full;
  const pattern=new RegExp('(?:^|[、,和与及+:])((?:请|现在|本次|这次|原来|原本|只调整|仅调整|调整|只改|将|把|有|改为|其中|保留|剩下|取消|去掉|移除|减去|排除|删去|恢复|加回|新增|加上|重新加入){0,6})'+title,'g');
  let value=activeCount,action,invalid=false;
  for(const token of s.matchAll(pattern)){
    const tail=s.slice(token.index+token[0].length,token.index+token[0].length+65);
    if(/^(?:不减少|不要改|不要减|不改|不变|别改|不要取消|不取消)/.test(tail))continue;
    const qty=participant.exec(tail);
    const jointlyRemoved=/^(?:[、和与及][\p{Script=Han}A-Za-z0-9_-]{1,10}?(?:组|队)){1,7}(?:都|均|全部|一起)(?:取消|退出|不参加|不来|不出席)/u.test(tail);
    const after=tail.slice(qty?.[0].length||0);
    if(jointlyRemoved||/取消|去掉|移除|减去|排除|删去/.test(token[1])||
       /^(?:也|都|这次|本次)?(?:不参加|不来|不再参加|取消|不出席|退出|不去了|不去|不参与|不再来)/.test(after)){
      action='remove';invalid=false;continue;
    }
    if(qty){
      const n=number(qty[2]);
      const change=/^(?:减少|减|少来|少了|减去)$/.test(qty[1])?-1:/^(?:增加|新增|加|多来|增派)$/.test(qty[1])?1:0;
      const next=change?value+n*change:n;
      if(!Number.isSafeInteger(next)||next<0||next>99999){invalid=true;continue;}
      invalid=false;value=next;action=next===0?'remove':'set';
    }else if(/恢复|加回|保留|重新加入/.test(token[1])||/^(?:恢复|参加|重新参加)/.test(tail))action='set';
  }
  return {action,value,invalid};
}
function nextPlace(s){
  const m=[...s.matchAll(/(?:活动地点|会场|场地|举办地|集合地点|地点|地址)(?:由[^,。;\n]{1,24})?(?:更改为|变更为|调整为|改到|移到|搬到|换到|改为|改成|更换为|换成|定在|设在|迁至|改至|为|:)([^,。;!\n]{2,36})/g)].at(-1);
  if(!m)return;
  const place=m[1].replace(/(?:举行|举办|举办活动|集合|就好|即可|吧|了)$/,'');
  if(/待定|另定|不变|原地|另行|天气|如果|时间|上限|预算|费用|元$|号?签到|流程|人数/.test(place))return;
  return place;
}
// Scope required fields to the notices requested by the user. An unrelated
// memo or a budget workbook does not need a copy of the entire invitation.
function noticeScope(initial){
  const clauses=[...initial.matchAll(/(?:每一?份|各份|所有|两份|两种|每种|每个)(?:活动|会务)?通知(?:文件|稿|书|版本)?(?:中|里)?(?:都|均|要|需|请|须|必须|务必|应|包含|写清|写明|列出|列明|说明|注明|包括|展示|呈现|标注|给出|提供|有|:){1,10}([^。;\n]{2,140})/g)];
  if(!clauses.length)return;
  const requested=clauses.map(m=>m[1]).join(',');
  return {requested,time:/时间|时段|起止/.test(requested),date:/时间|日期/.test(requested),
    place:/地点|地址|会场/.test(requested),groups:/(?:各组|每组|分组|各队|各小组)(?:的)?(?:人数|名额|数量|明细|成员)/.test(requested)};
}
function initialPlace(text){
  const formal=nextPlace(text);
  if(formal)return formal;
  const hits=[...text.matchAll(/(?:在|于)([\p{Script=Han}A-Za-z0-9_-]{2,24}?(?:楼|室|厅|教室|馆|场|中心|大厅|门口|会议室|教研室|广场|礼堂|剧院|公园|校区|咖啡店|书店|基地|社区|楼层|号房|层))(?:举办|举行|开课|集合|开展|开始|进行|签到|见面|[,。;\n]|$)/gu)];
  if(hits.length===1&&!/时间|活动组|日期|[年月日]|附近|线上/.test(hits[0][1]))return hits[0][1];
}
function noticeFile(sources,source){
  if(!['html','docx','md','txt','pdf'].includes(source.ext)||/^@同稿\s/.test(source.body))return false;
  return /通知|邀请函|告知书/.test(source.name+source.body.slice(0,50))||
    ['html','docx'].includes(source.ext)&&sources.filter(s=>s.ext===source.ext).length===1;
}
function resolve(job,rule){
  const parts=require('./money-rules.cjs').entries(job).map(v=>clean(v.text));
  const initial=parts[0];
  if(!/(?:座位|席位|总席|签到|活动时间|活动日期|交换会|交流会|见面会|读书会|聚会|研讨会|研讨活动|会议通知)/.test(initial))return;
  const roster=groupsOf(initial);
  const active=new Map(roster),removedGroups=new Set(),removedSteps=new Set();
  const changedDates=new Set(),changedTimes=new Set(),restoredSteps=new Set(),invalidCounts=new Set();
  const notice=noticeScope(initial);
  let place=notice?.place?initialPlace(initial):undefined;
  const showGroups=/(?:网页|页面|通知页|HTML|签到页)[^。;\n]{0,60}(?:各组|每组|每个组|所有组|分组|各小组|各队)(?:的)?(?:人数|名额|数量|明细|成员)/i.test(initial);
  let reserve,people,currentDay,currentTime,total,expression,question;
  let changed=false,seatEdit=false,validGroups=roster.size>0;
  for(const [i,text] of parts.entries()){
    const s=text.split(/[,。;\n]/).filter(x=>!hypothetical.test(x)).join(',');
    const days=[...s.matchAll(dateRe)].filter(m=>!/报名|截止|入场|彩排|预约|提交/.test(s.slice(Math.max(0,m.index-5),m.index)));
    const times=[...s.matchAll(interval)].map(span).filter(Boolean);
    if(days.length&&(i===0||/日期|时间|举办|举办日|举行|活动|改成|改为|提前|延后|推迟|最终/.test(s)||times.length)){
      const next=date(days.at(-1));
      if(i&&currentDay&&next!==currentDay){changedDates.add(currentDay);changed=true;}
      currentDay=next;changedDates.delete(next);
    }else if(i&&currentDay){
      const pair=/(?:原本|时间|日期|活动)?(?:是|从|由)?(\d{1,2})[日号](?:提前到|延后到|改成|改为|改到|调整为)(\d{1,2})[日号]/.exec(s);
      if(pair&&currentDay.endsWith('月'+ +pair[1]+'日')&&+pair[2]&&+pair[2]<=31){
        changedDates.add(currentDay);currentDay=currentDay.replace(/\d+日$/,+pair[2]+'日');changedDates.delete(currentDay);changed=true;
      }
    }
    if(times.length){
      const next=times.at(-1);
      if(i&&currentTime&&currentTime!==next){changedTimes.add(currentTime);changed=true;}
      currentTime=next;changedTimes.delete(next);
    }
    if(i){
      const next=nextPlace(s);
      if(next){place=next;changed=true;}
    }
    if(i)for(const step of excluded){
      const action=new RegExp('(?:取消|去掉|不再安排|删除|删去|省去|撤掉|不要)(?:现场|最后的|最后一个|原来的)?'+step+'(?!按钮|次数|上限|人数|名额)|'+step+'(?:环节)?(?:取消|不要了|不需要了|去掉|不再安排)').test(s);
      if(action){removedSteps.add(step);restoredSteps.delete(step);changed=true;}
      if(new RegExp('(?:加回|恢复|保留|重新安排|改回|还是要)'+step).test(s)&&removedSteps.delete(step))restoredSteps.add(step);
    }
    let recalc=false;
    const found=groupsOf(s);
    if(i){
      const before=active.size;
      for(const [name,count] of found)if(!roster.has(name)&&/(?:增加|新增|加上|另加|新来)/.test(s)){
        roster.set(name,count);active.set(name,count);recalc=true;
      }
      for(const [name,count] of roster){
        const {action,value,invalid}=groupEdit(s,name,active.get(name)??count);
        if(invalid){invalidCounts.add(name);continue;}
        if(!action)continue;
        invalidCounts.delete(name);
        if(action==='remove'){
          active.delete(name);removedGroups.add(name);
        }else{
          // A restoration without a new number uses the last confirmed count.
          active.set(name,value);roster.set(name,value);removedGroups.delete(name);
        }
        recalc=true;
      }
      const keep=/(?:只保留|仅保留|保留)([^。;\n]{1,160}?)(?:(?:其余|其他)(?:分组|组|小组)(?:都|全部)?(?:取消|不来|退出|不要|不参加)|$)/.exec(s);
      if(keep&&(/^(?:只保留|仅保留)/.test(keep[0])||/(?:其余|其他)(?:组|分组|小组)/.test(keep[0]))&&
          [...roster.keys()].some(k=>keep[1].includes(k))&&!/原有|其余保留/.test(keep[1])){
        for(const k of active.keys())if(!keep[1].includes(k)){active.delete(k);removedGroups.add(k);recalc=true;}
      }
      if(before!==active.size)validGroups=active.size>0;
      if(recalc&&roster.size)people=undefined;
    }
    const hold=reservations(s).at(-1);
    if(hold){
      const n=number(hold[2]);
      const delta=/^(?:减|减少|加|增加)$/.test(hold[1]);
      const revised=delta?(reserve==null?NaN:reserve+(/减/.test(hold[1])?-n:n)):n;
      if(!Number.isSafeInteger(revised)||revised<0){
        question='请确认活动座位。预留席最终需要几个？请写“预留 1 席”这样的最终数量。';
      }else{
        reserve=revised;
        if(i){recalc=true;question=undefined;}
      }
    }else if(/(?:不用|无需|取消|不再)(?:再)?预留|预留(?:位|席|座位)?取消/.test(s)){
      reserve=0;recalc=!!i;
    }
    const totalPeople=[...s.matchAll(/(?:参会人数|参加人数|签到人数|实际人数|总人数|人数|总共|共计|共|场地剩|剩下|只剩|总计|合计)(?:现为|为|是|改为|调整为|改成|:)?(\d{1,5})人(?!均|次|民币)/g)].at(-1);
    if(totalPeople&&!/(?:组|队)(?:的|人数|这次|实际|现在|本次|只|还|最终|暂时|目前|总|已){0,4}$/.test(s.slice(0,totalPeople.index))){
      people=+totalPeople[1];recalc=!!i;
    }
    const listed=Array.from(active,([name,count])=>({name,count}));
    if(people!=null&&listed.length)validGroups=people===whole(listed);
    else if(listed.length)validGroups=true;
    if(people==null&&listed.length)people=whole(listed);
    const formula=[...s.matchAll(/(?:验收数字|核对数字|核对算式):((?:总座数|总席数|总座位数?|总席位数?|座位总数|席位总数|座位合计|座位数|席位数)=[0-9+*×÷./-]+)/g)].at(-1);
    const fixed=[...s.matchAll(totalPhrase),...[...s.matchAll(/共(\d{1,6})个?(?:席位|座位|席)/g)].filter(m=>afterReserveTotal(s,m.index+1))].sort((a,b)=>a.index-b.index).at(-1);
    if((formula||fixed)&&(i||validGroups&&listed.length&&reserve!=null)){
      const stated=formula?rule(formula[1]):rule('总座位='+fixed[1]);
      if(validGroups&&listed.length&&reserve!=null&&people!=null&&stated.value!==people+reserve)
        question='请确认活动座位。按分组和预留应有 '+(people+reserve)+' 席，写明的总数是 '+stated.value+' 席。请补充最终参会人数、预留和总座位。';
      else if(!recalc&&stated.value!==people+reserve){validGroups=false;people=undefined;}
      else if(recalc||stated.value===people+reserve)question=undefined;
      expression=stated;total=stated.value;
      seatEdit=!!i;
    }else if(recalc&&i&&people!=null&&reserve!=null){
      if(validGroups)question=undefined;
      const counts=validGroups?listed.map(v=>v.count):[people];
      expression=rule('总座位='+[...counts,reserve].join('+'));
      total=expression.value;seatEdit=true;
    }
    if(recalc&&i)seatEdit=true;
  }
  if(invalidCounts.size)question='请确认活动座位。'+[...invalidCounts].join('、')+'的人数调整超出原有人数，请写明最终各组人数。';
  else if(!active.size&&roster.size&&people==null)question='请确认活动座位。原分组均已取消，请补充最终参会人数和预留席数。';
  else if(!validGroups&&active.size&&people!=null)question='请确认活动座位。分组共 '+whole(Array.from(active.values(),count=>({count})))+' 人，与填写的 '+people+' 人不一致。请补充最终各组或总人数。';
  if(!changed&&!seatEdit&&!question&&(!roster.size||reserve==null))return;
  const rows=Array.from(active,([name,count])=>({name,count}));
  if(!expression&&validGroups&&rows.length&&reserve!=null){
    expression=rule('总座位='+[...rows.map(x=>x.count),reserve].join('+'));total=expression.value;
  }
  const result={...(question?{question}:{}),...(place?{place}:{}),...(showGroups?{showGroups:true}:{}),...(notice?{notice}:{}),
    ...(restoredSteps.size?{restoredSteps:[...restoredSteps]}:{}),...(changedDates.size||notice?.date&&currentDay?{date:currentDay,previousDates:[...changedDates]}:{}),
    ...(changedTimes.size||notice?.time&&currentTime?{time:currentTime,previousTimes:[...changedTimes]}:{}),
    ...(removedSteps.size?{removedSteps:[...removedSteps]}:{}),...(removedGroups.size?{removedGroups:[...removedGroups]}:{}),
    ...(validGroups&&rows.length?{groups:rows}:{}),...(people!=null?{people}:{}),...(reserve!=null?{reserve}:{}),
    ...(total!=null?{total}:{}),...(people!=null&&/签到(?:计数|人数|上限)|计数器/.test(initial)&&!removedSteps.has('签到')?{checkinLimit:people}:{})};
  return {expression,seatEdit,event:result};
}
// Never evaluate a generated page in the desktop app. Inspect recognizable
// counter boundaries in inline scripts separately from the displayed limit.
function counterBounds(html){
  const pattern=/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
  const scripts=[...html.matchAll(pattern)].map(m=>m[1].replace(/\/\*[\s\S]*?\*\//g,' ').replace(/\/\/[^\r\n]*/g,' '));
  const bounds=new Set();
  const variable='[a-zA-Z_$][\\w$]{0,47}';
  for(const source of scripts){
    const seen=new Map();
    for(const m of source.matchAll(new RegExp('(?:\\bconst|\\blet|\\bvar|,)\\s*('+variable+')\\s*=\\s*(\\d{1,6}(?:\\s*[+-]\\s*\\d{1,6}){0,12})\\s*(?=[;,\\r\\n]|$)','g'))){
      if(seen.has(m[1]))seen.set(m[1],null);
      else seen.set(m[1],m[2].replace(/\s/g,'').match(/[+-]?\d+/g).reduce((sum,x)=>sum+Number(x),0));
    }
    const cap=token=>/^\d+$/.test(token)?+token:seen.get(token);
    const keep=(token,offset=0)=>{
      const n=cap(token);
      if(n>0&&n<1e6)bounds.add(n+offset);
    };
    for(const m of source.matchAll(/\bMath\.min\(\s*([^,()\n]{1,50})\s*,\s*([^,;\n]{1,85})/g)){
      const one=m[1].trim(),two=m[2].split(')')[0].trim();
      const near=source.slice(Math.max(0,m.index-110),m.index);
      if(/(?:opacity|percent|progress|width|fontSize|ratio|duration|timeout|scale)\w*\s*=\s*$/i.test(near)||/%|\.width\b|\.length\b|innerWidth|clientWidth/.test(m[2]))continue;
      for(const [fixed,term] of [[one,two],[two,one]]){
        if(!/^(?:\d+|[\w$]+)$/.test(fixed))continue;
        const meaningful=/(?:count|signed|check[ei]?[dn]|present|attend|sign|arrival|participants|MAX|LIMIT|total|cap|Math\.max\(0)/i.test(fixed+' '+term+' '+near);
        if(meaningful||/^\w+\s*\+\s*(?:1|delta|step|amount)$/.test(term))keep(fixed);
      }
    }
    for(const m of source.matchAll(/\b(?:count|signed|signedIn|attended|attendance|present|current|checkedIn|arrived|checkins?|n)\s*(>=|<|===|==|<=|>)\s*(\d{1,6}|[\w$]+)(?=\s*[);&|}\n]|$)/gi)){
      const token=m[2],after=source.slice(m.index+m[0].length,m.index+m[0].length+90);
      if((m[1]==='>'||m[1]==='<=')&&!/\+\+|\+= *1|\+ *1/.test(after))continue;
      if(!/^(?:\d+|.*(?:max|limit|cap|total|attend|people|participant|guest|head|visitor|sign|size|seat|bound).*)$/i.test(token))continue;
      keep(token,['<=','>'].includes(m[1])?1:0);
    }
  }
  return [...bounds];
}
function inspect(event,sources,files,tables,check,note){
  if(!event)return;
  if(event.question)check('最终活动安排已确认',false,event.question);
  const {groups,removedGroups=[],removedSteps=[],reserve,checkinLimit}=event;
  const changed=!!(event.previousDates?.length||event.previousTimes?.length||removedSteps.length||removedGroups.length);
  for(const source of sources){
    const {name,ext,body}=source;
    if(!['html','docx','md','pptx','pdf','txt'].includes(ext))continue;
    const text=clean(body).replace(/[*_]/g,'');
    if(!text)continue;
    const html=ext==='html',singlePage=html&&sources.filter(f=>f.ext==='html').length===1;
    const notice=event.notice&&noticeFile(sources,source);
    const required=singlePage||notice;
    const label=title=>name+' · '+title;
    if(event.date){
      const days=[...text.matchAll(dateRe)].map(date);
      const stale=days.find(day=>event.previousDates.includes(day));
      if(required||days.length)check(label('活动日期 '+event.date),!stale&&(!required||days.includes(event.date)),
        name+(stale?' 仍有旧日期 '+stale:' 没有写明新日期')+'，活动日期应为 '+event.date+'。');
    }
    if(event.time){
      const times=[...text.matchAll(interval)].map(span);
      const stale=times.find(time=>event.previousTimes.includes(time));
      const [start,end]=event.time.split('至');
      const full=times.includes(event.time)||text.includes(start)&&text.includes(end);
      if(required||times.length)check(label('活动时间 '+event.time),!stale&&(!required||full),
        name+(stale?' 仍有旧时间 '+stale:' 的起止时间不完整')+'，活动时间应为 '+event.time+'。');
    }
    for(const item of [...removedSteps,...removedGroups]){
      const pattern=new RegExp(escaped(item),'g');
      const conflict=[...text.matchAll(pattern)].some(m=>!/(?:不含|没有|删除|撤销|取消|不再|不设|去掉)(?:了|安排|设置|包含|进行)?$/.test(text.slice(0,m.index))&&
        !/^(?:环节)?(?:已经|已|不再)?(?:取消|退出|不来|不参加|不安排|撤销)/.test(text.slice(m.index+m[0].length)));
      check(label('不再安排'+item),!conflict,name+' 仍包含已取消的“'+item+'”，请按最新安排移除。');
    }
    // Counts printed in a notice are just as binding as counts in HTML.
    // Only HTML needs the interactive counter check below.
    if(required&&event.place)
      check(label('活动地点'),text.includes(event.place),name+' 请写明修改后的地点“'+event.place+'”。');
    if(required)for(const step of event.restoredSteps||[]){
      const shown=[...text.matchAll(new RegExp(escaped(step),'g'))].some(m=>!/(?:取消|不设|省去|不再安排|去掉|没有)$/.test(text.slice(0,m.index))&&!/^(?:环节)?(?:已)?(?:取消|不再安排)/.test(text.slice(m.index+step.length)));
      check(label('恢复'+step),shown,name+' 请补回已恢复的“'+step+'”环节。');
    }
    for(const g of groups||[]){
      const re=new RegExp(escaped(g.name)+'(?:人数|座位)?[:·|—(\\-]?(?:共|为|有|计)?(\\d{1,5})(?:人|位|席|名|(?=\\|))','g');
      const values=[...text.matchAll(re)].map(m=>+m[1]);
      if(values.length||singlePage&&event.showGroups||notice&&event.notice.groups)check(label(g.name+' '+g.count+' 人'),values.length>0&&values.every(n=>n===g.count),
        name+(values.length?' 的'+g.name+'人数应为 ':' 未写明'+g.name+'人数，请补上 ')+g.count+' 人。');
    }
    checkReserve(event,text,name,check);
    if(checkinLimit==null||!required&&!/签到/.test(text))continue;
    const counters=[...text.matchAll(/(?:可签到(?:人数)?|签到上限|参会人数|实到上限|应到人数|签到人数上限|最多签到)(?:为|是|:)?(\d{1,6})(?:人|位|名)?/g)].map(m=>+m[1]);
    if(counters.length)check(label('可签到 '+checkinLimit+' 人'),counters.every(n=>n===checkinLimit),name+' 显示的签到人数应为 '+checkinLimit+' 人，预留席不能算入。');
    if(!html)continue;
    const page=files.find(f=>f.name===name).text;
    const limits=counterBounds(page);
    if(limits.length){
      check(label('签到上限的代码数值（未运行）'),limits.every(n=>n===checkinLimit),
        name+' 签到逻辑中发现上限 '+limits.join('、')+'，应为 '+checkinLimit+' 人。请核对计数器，预留席不能签到。');
    }else if(changed)note(name+' 未识别出签到上限的写法。未运行网页，请手动确认签到在 '+checkinLimit+' 人时停止。');
  }
  for(const {name,headers,rows} of tables){
    if(!/组别|类别|分组|组名|小组|组队|人群|团队|座位|席位|项目|队伍/.test(headers[0])||
       !/(?:数量|人数|席数|座位|席位)/.test(headers[1]||''))continue;
    const lines=rows.map(([key,val])=>({name:clean(key),value:Number(clean(val).replace(/(?:个)?(?:人|名|席|座位|位)$/,''))}));
    if(!lines.some(row=>/预留|备用席|总座|总席/.test(row.name)||
      groups?.some(g=>label(g.name)===label(row.name))||removedGroups.includes(row.name)))continue;
    for(const removed of removedGroups){
      check(name+' · 已移除'+removed,!lines.some(row=>label(row.name)===label(removed)),name+' 仍含已退出的'+removed+'，请删除该分组。');
    }
    if(!groups)continue;
    for(const group of groups){
      const hits=lines.filter(row=>label(row.name)===label(group.name));
      check(name+' · '+group.name+' '+group.count+' 人',hits.length===1&&hits[0].value===group.count,
        name+' 请为'+group.name+'单列一行，人数应为 '+group.count+' 人。');
    }
    if(reserve!=null){
      const hits=lines.filter(row=>/预留|备用|机动/.test(row.name));
      check(name+' · 预留 '+reserve+' 席',!reserve&&!hits.length||hits.length===1&&hits[0].value===reserve,
        name+' 应单列预留 '+reserve+' 席。');
    }
  }
}
module.exports={resolve,inspect,counterBounds,reserveDetail,checkReserve,afterReserveTotal,noticeFile};
