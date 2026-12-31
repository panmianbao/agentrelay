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
const reservation=/(?:另(?:外)?|额外|再)?(?:预留|留出|留|备用)(?:位子|座位|席位|名额|位|席)?(减少到|减少至|减少|增加到|增加至|增加|改为|变为|改成|调整为|调整到|缩减至|减为|减到|只要|只留|为|共|:|减|加)?([0-9一二两三四五六七八九十]{1,5})(?:个)?(?:预留|备用)?(?:座位|席位|席|位|座|个|人|(?=[,。;、\n]|$))/g;
const removed=/(?:不参加|不来|不再参加|取消|不出席|退出|不去了|不去|不参与|不再来)/;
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
  for(const m of text.matchAll(/(?:^|[、,。:;和与及+\n])(?:其中|参加者|参加人员为?|参与人员为?|分别为|分组|包括|还有|共|安排|恢复|增加|新增|再加|加上|保留|剩下|余下|取消|去掉|移除|减少|删去|除去){0,4}([\p{Script=Han}A-Za-z0-9_-]{1,12}?(?:组|队))(?:人数)?(?:共|:|有|为|各|改为|改成|调整为|剩)?(\d{1,5})(?:个)?(?:名|人|位)(?!次|均|民币)/gu)){
    if(/^(?:全队|团队|每组|各组|每队|各队|总人数|每小组|小组|一共|共计|全组|活动组)$/.test(m[1]))continue;
    list.set(m[1],+m[2]);
  }
  return list;
}
function resolve(job,rule){
  const parts=require('./money-rules.cjs').entries(job).map(v=>clean(v.text));
  const initial=parts[0];
  if(!/(?:座位|席位|总席|签到|活动时间|活动日期|交换会|交流会|见面会|读书会|聚会|研讨会|研讨活动|会议通知)/.test(initial))return;
  const roster=groupsOf(initial);
  const active=new Map(roster),removedGroups=new Set(),removedSteps=new Set();
  const changedDates=new Set(),changedTimes=new Set();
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
    if(i)for(const step of excluded){
      const action=new RegExp('(?:取消|去掉|不再安排|删除|删去|省去|撤掉|不要)(?:现场|最后的|最后一个|原来的)?'+step+'(?!按钮|次数|上限|人数|名额)|'+step+'(?:环节)?(?:取消|不要了|不需要了|去掉|不再安排)').test(s);
      if(action){removedSteps.add(step);changed=true;}
      if(new RegExp('(?:加回|恢复|保留|重新安排|改回|还是要)'+step).test(s))removedSteps.delete(step);
    }
    let recalc=false;
    const found=groupsOf(s);
    if(i){
      const before=active.size;
      for(const [name,count] of found)if(!roster.has(name)&&/(?:增加|新增|加上|另加|新来)/.test(s)){
        roster.set(name,count);active.set(name,count);recalc=true;
      }
      for(const [name,count] of roster){
        const short=escaped(label(name)),id=escaped(name);
        const title=short.length>1?'(?:'+id+'|'+short+'(?=\\d+人))':id;
        const hit=new RegExp('(?:^|[、,和与及+:])(?:请|将|把|有|改为|其中|保留|剩下|取消|去掉|移除|减去|排除|删去|恢复|加回|新增|加上)*'+title+'(?:人数)?(?:共|:|有|为|改为|改成|调整为|剩)?(?:(\\d{1,5})个?(?:名|人|位))?(?:也|都)?(?:不参加|不来|不再参加|取消|不出席|退出|不去了|不去|不参与|不再来|恢复|参加)?','g');
        for(const token of s.matchAll(hit)){
          if(removed.test(token[0])||/去掉|移除|减去|排除|删去/.test(token[0])){
            active.delete(name);removedGroups.add(name);recalc=true;
          }else if(token[1]||/恢复|加回|参加|保留/.test(token[0])){
            active.set(name,token[1]?+token[1]:count);removedGroups.delete(name);recalc=true;
          }
        }
      }
      const keep=/(?:只保留|仅保留|保留)([^。;\n]{1,160}?)(?:(?:其余|其他)(?:分组|组|小组)(?:都|全部)?(?:取消|不来|退出|不要|不参加)|$)/.exec(s);
      if(keep&&(/^(?:只保留|仅保留)/.test(keep[0])||/(?:其余|其他)(?:组|分组|小组)/.test(keep[0]))&&
          [...roster.keys()].some(k=>keep[1].includes(k))&&!/原有|其余保留/.test(keep[1])){
        for(const k of active.keys())if(!keep[1].includes(k)){active.delete(k);removedGroups.add(k);recalc=true;}
      }
      if(before!==active.size)validGroups=active.size>0;
      if(recalc&&active.size)people=undefined;
    }
    const hold=[...s.matchAll(reservation)].at(-1);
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
    if(totalPeople&&!/组$|队$/.test(s.slice(0,totalPeople.index))){
      people=+totalPeople[1];recalc=!!i;
    }
    const listed=Array.from(active,([name,count])=>({name,count}));
    if(people!=null&&listed.length)validGroups=people===whole(listed);
    if(people==null&&listed.length)people=whole(listed);
    const formula=[...s.matchAll(/(?:验收数字|核对数字|核对算式):((?:总座数|总席数|总座位数?|总席位数?|座位总数|席位总数|座位合计|座位数|席位数)=[0-9+*×÷./-]+)/g)].at(-1);
    const fixed=[...s.matchAll(totalPhrase)].at(-1);
    if((formula||fixed)&&i){
      const stated=formula?rule(formula[1]):rule('总座位='+fixed[1]);
      if(recalc&&validGroups&&roster.size&&reserve!=null&&people!=null&&stated.value!==people+reserve)
        question='请确认活动座位。按分组和预留应有 '+(people+reserve)+' 席，写明的总数是 '+stated.value+' 席。请补充最终参会人数、预留和总座位。';
      else if(!recalc&&stated.value!==people+reserve){validGroups=false;people=undefined;}
      else if(recalc||stated.value===people+reserve)question=undefined;
      expression=stated;total=stated.value;
      seatEdit=true;
    }else if(recalc&&i&&people!=null&&reserve!=null){
      if(validGroups)question=undefined;
      const counts=validGroups?listed.map(v=>v.count):[people];
      expression=rule('总座位='+[...counts,reserve].join('+'));
      total=expression.value;seatEdit=true;
    }
    if(recalc&&i)seatEdit=true;
  }
  if(!changed&&!seatEdit&&!question&&(!roster.size||reserve==null))return;
  const rows=Array.from(active,([name,count])=>({name,count}));
  if(!expression&&validGroups&&rows.length&&reserve!=null){
    expression=rule('总座位='+[...rows.map(x=>x.count),reserve].join('+'));total=expression.value;
  }
  const result={...(question?{question}:{}),...(changedDates.size?{date:currentDay,previousDates:[...changedDates]}:{}),
    ...(changedTimes.size?{time:currentTime,previousTimes:[...changedTimes]}:{}),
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
  const changed=!!(event.previousDates||event.previousTimes||removedSteps.length||removedGroups.length);
  for(const {name,ext,body} of sources){
    if(!['html','docx','md','pptx','pdf','txt'].includes(ext))continue;
    const text=clean(body);
    if(!text)continue;
    const html=ext==='html',required=html&&sources.filter(f=>f.ext==='html').length===1;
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
    if(!html)continue;
    for(const g of groups||[]){
      const re=new RegExp(escaped(g.name)+'(?:人数|座位)?[:·|—-]?(?:共|为|有|计)?(\\d{1,5})(?:人|位|席|名)','g');
      const values=[...text.matchAll(re)].map(m=>+m[1]);
      if(values.length)check(label(g.name+' '+g.count+' 人'),values.every(n=>n===g.count),name+' 的'+g.name+'人数应为 '+g.count+' 人。');
    }
    if(reserve!=null&&groups){
      const values=[...text.matchAll(reservation)].map(m=>number(m[2]));
      if(values.length)check(label('预留 '+reserve+' 席'),values.every(n=>n===reserve),name+' 预留数应为 '+reserve+' 席。');
    }
    if(checkinLimit==null||!required&&!/签到/.test(text))continue;
    const counters=[...text.matchAll(/(?:可签到(?:人数)?|签到上限|参会人数|实到上限|应到人数|签到人数上限|最多签到)(?:为|是|:)?(\d{1,6})(?:人|位|名)?/g)].map(m=>+m[1]);
    const page=files.find(f=>f.name===name).text;
    const limits=counterBounds(page);
    if(counters.length)check(label('可签到 '+checkinLimit+' 人'),counters.every(n=>n===checkinLimit),name+' 显示的签到人数应为 '+checkinLimit+' 人，预留席不能算入。');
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
module.exports={resolve,inspect,counterBounds};
