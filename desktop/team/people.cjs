'use strict';
// Reconcile explicit integer evidence. Counts of people, seats, meals and
// tasks are distinct. Overlapping roles cannot be added up safely.
const clean=s=>String(s??'').normalize('NFKC').replace(/[*_\x60]/g,'').trim();
const digits='零一二三四五六七八九';
const literal='(?:[0-9]{1,5}|[一二两三四五六七八九十]{1,3})';
function integer(input){
  const s=clean(input).replace(/(?:名|个)?(?:人|位)$/,'').replaceAll('两','二');
  if(/^\d{1,6}$/.test(s))return +s;
  if(/^[一二三四五六七八九]$/.test(s))return digits.indexOf(s);
  if(/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(s)){
    const [a,b]=s.split('十');return (a?digits.indexOf(a):1)*10+(b?digits.indexOf(b):0);
  }
  return null;
}
const header=/^(?:(?:总|报名|实到|参加|参与|活动|出席|组内|小组|合计|在场)?人数|[男女](?:生|性|士)?(?:人数|生数)?)(?:\(?人\)?)?$/;
const totalLabel=/^(?:全体|总计|总数|总人数|合计|共计|汇总|全部|人数合计|人数总计)$/;
function inspect(table,check,note){
  const {name,rows}=table,heads=table.headers.map(clean);
  const counts=heads.flatMap((h,i)=>header.test(h)?[i]:[]);
  if(!counts.length||rows.length<2)return;
  const labels=rows.map(row=>row.filter((_,k)=>!counts.includes(k)).map(clean).join(' '));
  const sums=rows.flatMap((row,i)=>row.some((v,k)=>!counts.includes(k)&&totalLabel.test(clean(v)))?[i]:[]);
  const grouped=heads.some(h=>/^(?:组别|分组|组号|队别|队名|小组|组名|队伍)$/.test(h));
  if(!sums.length&&!grouped)return;
  if(sums.length>1||/预留|另留|备用|机动|备选|兼任|重叠|可重复|不去重|含在|其中|小计|席位|候补|岗位|角色|人次/.test(heads.join(' ')+labels.join(' '))){
    note(name+' 的人数可能包含备用名额、重复身份或多级汇总，请人工确认。');return;
  }
  const records=rows.filter((_,i)=>!sums.includes(i)),totals={};
  if(!records.length)return;
  for(const col of counts){
    const title=heads[col],nums=records.map(r=>integer(r[col]));
    const given=sums.length?integer(rows[sums[0]][col]):null;
    if(nums.includes(null)||sums.length&&given===null){
      note(name+' 的“'+title+'”有空项或不确定数量，未核对这一列。');continue;
    }
    const sum=nums.reduce((a,b)=>a+b,0);
    if(sums.length){
      const addition=(nums.length<=10?nums.join('＋'):nums.length+' 项')+'＝'+sum;
      check(name+' · '+title+' '+addition,sum===given,name+' 的'+title+'为 '+addition+'，与合计 '+given+' 相差 '+Math.abs(sum-given)+' 人。请核对分组明细。');
    }
    if(grouped)totals[/^男/.test(title)?'male':/^女/.test(title)?'female':'count']=sum;
  }
  if(!grouped)return;
  return {...totals,groups:records.length,name};
}
function markdown(d){
  const tables=[];
  for(const m of (d.body||'').matchAll(/(?:^[ \t]*\|[^\n]*\|[ \t]*\r?(?:\n|$)){3,}/gm)){
    const lines=m[0].trim().split(/\r?\n/).map(s=>s.trim().slice(1,-1).split('|').map(clean));
    if(lines[1].every(s=>/^:?-{2,}:?$/.test(s))&&lines.every(r=>r.length===lines[0].length))
      tables.push({name:d.name,headers:lines[0],rows:lines.slice(2)});
  }
  return tables;
}
function gender(input){
  const text=clean(input);
  const val='('+literal+')',mark='\\s*(?:人|位|名)?\\s*',sep='[\\s,、和及与/]*';
  const label='([男女])(?:生|性|士)?',prefix=label+'(?:人数)?\\s*[:为]?\\s*'+val+mark;
  const fields=val+mark+label;
  const pair=new RegExp('(?<![\\d.])'+fields+sep+fields+'|'+prefix+sep+prefix,'g');
  const result=[];
  for(const m of text.matchAll(pair)){
    if(/(?:组|队|每组|每队|配备|每轮|每桌|各组|各队|上限|原为|原定|改前)\s*(?:有|为|含|各|均|[:(])?\s*$/.test(text.slice(Math.max(0,m.index-12),m.index)))continue;
    const first=m[2]||m[5],last=m[4]||m[7];
    if(first===last)continue;
    const a=integer(m[1]||m[6]),b=integer(m[3]||m[8]);
    if(a!==null&&b!==null)result.push(first==='男'?{male:a,female:b}:{male:b,female:a});
  }
  return result;
}
function placeholder(s){
  const word=clean(s).replace(/^(?:(?:小)?游戏(?:名称|项目)?|第[一二三四五六七八九十]+轮)\s*[:、.—-]?\s*/,'')
    .replace(/[\s,.:;!?。、…—\-~()【】\[\]]/g,'');
  return !word||/^(?:待定|待补充|略|省略|待完善|待确认|待安排|暂未确定|尚未确定|待填写|未定|待填|占位|暂无|待设计|稍后补充|TODO|TBD|TBA|N\/A)$/i.test(word);
}
// Distinguish zero usable items from a missing list.
function gameList(text){
  const indexes=new Set(),lines=text.split('\n').map(s=>s.trim());
  let block=false,items=0,found=false,explicit=false;
  for(const line of lines){
    const row=line.replace(/^(?:#{1,6}|[-•])\s*/,'');
    if(/^(?:[一二三四五六七八九十0-9]+[、.]\s*)?(?:互动|团建|趣味)?(?:小)?游戏(?:环节|清单|列表|安排|项目|内容|如下|流程)?\s*[:：]?$/.test(row)){
      block=true;continue;
    }
    if(block&&row){
      const item=/^[-•]\s+(.+)$/.exec(line)||/^(?:\(?[0-9一二三四五六七八九十]+\)?[.、)]|[0-9]+ )\s*(.*)$/.exec(row);
      if(item){found=true;if(!placeholder(item[1]))items++;}
      else if(/^#|^(?:注意|结束|预算|费用|总结|返程|交通)/.test(line))block=false;
    }
    for(const m of row.matchAll(/(?:^|[|｜\s；;,。])(?:游戏\s*)?(?:第\s*([一二三四五六七八九十两0-9]{1,3})\s*轮|(?:小)?游戏\s*([一二三四五六七八九十两0-9]{1,3}))(?:[、:｜|. \t—-]+)([^|｜\n]*)/g)){
      const k=integer(m[1]||m[2]);
      if(k){found=explicit=true;if(!placeholder(m[3]))indexes.add(k);}
    }
  }
  return {found,count:explicit?indexes.size:items};
}
function listedRounds(text){return gameList(clean(text)).count;}
function audit(request,tables,docs,check,note,event){
  const text=clean(request),evidence=[];
  const articles=docs.filter(d=>d.ext&&d.body);
  for(const t of [...tables,...articles.flatMap(markdown)]){
    const found=inspect(t,check,note);if(found)evidence.push(found);
  }
  if(!event?.groups&&!/团建|联欢|游园|活动策划|组织活动|小游戏|分组|游戏安排/.test(text))return;
  // A revised roster is authoritative. Never derive attendance from the
  // last number in a clause that changes just one group's headcount.
  const target=event?.question?undefined:event?.people??integer([...text.matchAll(/(?<![\d.])(\d{1,5})\s*人(?:参加|出席|参与|团建|的团建|活动|[，,。；;、]|$)/g)]
    .filter(m=>!/(?:组|队|每轮|每场|[男女](?:生|性|士)?(?:人数)?|员工|家属|志愿者|工作人员)\s*(?:各|每|有|为|:|的?人数|现为|改为|调整为|(?:从|由)?\d+\s*人?\s*(?:减|增|降|改|调整|减少|增加)(?:至|到|为))?\s*$/.test(text.slice(Math.max(0,m.index-25),m.index))).at(-1)?.[1]);
  const pair=gender(text).at(-1);
  const groups=event?.groups?.length??integer([...text.matchAll(/(?:共分成?|分成|分为|分作|分|共)\s*([一二三四五六七八九十两0-9]{1,3})\s*(?:个|支)?(?:小组|组|队)/g)].at(-1)?.[1]);
  const round=[...text.matchAll(/(起码|至少|不少于|最少|不低于|安排|需要)?\s*([一二三四五六七八九十两0-9]{1,3})\s*轮\s*(?:小)?游戏/g)].at(-1);
  const needed=integer(round?.[2]),minimum=/起码|至少|不少于|最少|不低于/.test(round?.[1]);
  const seen={},missing=[];
  function test(field,label,actual,expected,from,less=false){
    if(expected==null||actual==null)return;
    const ok=less?actual>=expected:actual===expected;
    if(!ok||!seen[field])check(label+' '+actual+'（'+from+'）',ok,from+' 的'+label+'为 '+actual+'，要求'+(less?'至少 ':' ')+expected+'。请核对实际安排。');
    seen[field]=true;
  }
  for(const e of evidence){
    test('count','分组人数',e.count,target,e.name);
    test('groups','分组数',e.groups,groups,e.name);
    for(const k of ['male','female'])test(k,k==='male'?'男性人数':'女性人数',e[k],pair?.[k],e.name);
  }
  for(const d of docs){
    const body=clean(d.body);
    if(target)for(const m of body.matchAll(/(?<!\d)(\d{1,5})\s*人(?:的?(?:团建|活动|参加|参与|出席)|分(?:成|为)?\d+[队组])|(?:活动人数|团建人数|参与人数|总人数)\s*[:为是]?\s*(\d{1,5})\s*人/g)){
      if(!/(?:组|队|每轮|每场|每次|各有|[男女](?:生|性|士)?(?:人数)?|其中|选出|抽出|派出|挑选|轮流|至少|至多|最多|不超过)\s*(?:各|每|有|为|:)?\s*$/.test(body.slice(Math.max(0,m.index-10),m.index)))
        test('count','活动人数',integer(m[1]||m[2]),target,d.name);
    }
    if(pair)for(const v of gender(body)){
      if(target&&v.male+v.female<target&&/分组|每组|每队|各组|小组|小队/.test(body)&&v.male+v.female<=target/2)continue;
      test('male','男性人数',v.male,pair.male,d.name);test('female','女性人数',v.female,pair.female,d.name);
    }
    if(groups)for(const m of body.matchAll(/(?:共分成?|分成|分为|共分为|分作|分)\s*([一二三四五六七八九十两0-9]{1,3})\s*(?:个|支)?(?:小组|组|队)/g))
      test('groups','分组数',integer(m[1]),groups,d.name);
    if(!needed)continue;
    for(const m of body.matchAll(/(?<![\d第])([一二三四五六七八九十两0-9]{1,3})\s*轮\s*(?:小)?游戏|(?:只|仅|共计?|总共)\s*(?:安排|有)?\s*([一二三四五六七八九十两0-9]{1,3})\s*个\s*(?:小)?游戏/g)){
      if(/(?:第|每人|每队|每组|增加|加赛|补充|另有|备用|剩余)\s*$/.test(body.slice(Math.max(0,m.index-8),m.index)))continue;
      test('declared','游戏轮数（文字）',integer(m[1]||m[2]),needed,d.name,minimum||!!m[2]);
    }
    const listed=d.ext&&gameList(body);
    if(listed?.found)test('listed','游戏轮数（逐项）',listed.count,needed,d.name,minimum);
  }
  if(target&&!seen.count&&!event?.groups)missing.push('总人数');
  if((pair&&(!seen.male||!seen.female))||(!pair&&/性别|男[女生性士]|女[男生性士]/.test(text)))missing.push('男女各有多少人');
  if(groups&&!seen.groups&&!event?.groups)missing.push('分组数');
  if(needed&&!seen.listed)missing.push('逐轮游戏安排');
  if(missing.length)note('没有充分证据，尚未核对'+missing.join('、')+'。请人工确认。');
  if(needed||target&&!event?.groups)note('请确认实际参加人数和场地安排。程序只能对照明确写出的数字与列表。');
}
module.exports={audit,integer,listedRounds,gender,markdown};
