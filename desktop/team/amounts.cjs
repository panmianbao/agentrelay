'use strict';
// Monetary checks only cover unambiguous CNY itemisations. Keep integer fen
// throughout and distinguish an estimate from a binding user ceiling.
const plain=s=>String(s??'').normalize('NFKC').replace(/\*\*|__|\x60/g,'');
const ungroup=s=>s.replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])/g,n=>n.replaceAll(',',''));
const numberText=s=>ungroup(plain(s)).replace(/(?:人民币|CNY\b|RMB\b|¥)\s*(?=[-+]?\d)/ig,'');
const amount='(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?';
const currency='(?:人民币|RMB|CNY|¥)';
const literal=new RegExp('^([+-]?)'+currency+'?\\s*([+-]?)('+amount+')\\s*(万)?\\s*(?:元|人民币|RMB|CNY)?$','i');
function fen(value){
  const m=literal.exec(plain(value).trim());
  if(!m||m[1]&&m[2])return null;
  const [w,f='']=m[3].replaceAll(',','').split('.');
  const n=(Number(w)*100+Number(f.padEnd(2,'0')))*(m[4]?10000:1);
  return Number.isSafeInteger(n)?(m[1]+m[2]==='-'?-n:n):null;
}
const fmt=n=>(n/100).toLocaleString('zh-CN',{maximumFractionDigits:2,useGrouping:false})+' 元';
const diff=(a,b)=>fmt(Math.abs(a-b));
const money=require('./money-rules.cjs');
function budgetOf(text){
  const limit=money.rules({brief:text}).total;
  return limit?{value:limit.value,hard:limit.hard}:null;
}
const moneyHeader=/^(?:总?金额|合计金额|含税金额|费用金额|小计金额|费用|预算金额|金额小计|支出|总价|小计|预算|成本|合计|预估费用|预估金额|总费用|开支|总金额)(?:[(/]?(?:人民币|CNY|RMB|¥)?元?\)?)?$/i;
const totalName=/^(?:(?:预算|经费|费用|金额|全部|总体|预计|预估|支出|成本|开支|活动|含税|项目|全程|最终|实际|各项|本次|本次活动|本次团建|所有项目|总费用|总预算|人民币)\s*){0,3}(?:总合计|总计|总额|合计|总金额|总费用|总支出|总预算|总花费|汇总|共计)(?:\s*[(（][^()（）]{0,55}[)）])?$/;
const ambiguous=/小计|合计|总计|汇总|合并|结余|余额|结存|占比|税率|预计退款|含税价|未税价|另计|折后价|[美欧港日澳加]元|英镑|美元|港币|日圆|[$€£]|\b(?:USD|HKD|JPY|EUR|GBP)\b/i;
function examine(table,check,note){
  const {headers,rows,name}=table;
  if(!rows.length)return;
  const fields=headers.map(v=>plain(v).replace(/\s/g,''));
  const cols=fields.flatMap((v,k)=>moneyHeader.test(v)&&
    (!/^(小计|合计)$/.test(v)||/预算|费用|金额|报销|经费|元/.test(name+fields.join('')))?[k]:[]);
  const skip=why=>{note(name+' '+why+'，请人工核对各级小计、币种和实际合计。');};
  if(!cols.length){
    if(fields.some(h=>/金额|币种|汇率|单价|总价|费用.*元/.test(h)))skip('未找到唯一的人民币金额列');
    return;
  }
  if(cols.length>1||fields.some(v=>/税率|税额|币种|汇率|未税|外币|折扣率/.test(v)))return skip('有多个金额口径或税费规则');
  const col=cols[0],details=[],totals=[];
  let uncertain=false;
  for(const row of rows){
    const labels=row.filter((_,k)=>k!==col).map(s=>plain(s).trim());
    const value=fen(row[col]);
    const total=labels.some(v=>totalName.test(v));
    if(total)totals.push(value);
    else details.push(value);
    if((!total&&labels.some(v=>ambiguous.test(v)))||/[$€£%]|美元|美金|欧元|港币|英镑|日元/i.test(row[col]))uncertain=true;
  }
  if(uncertain||totals.length>1)return skip('包含分组小计、多币种或需要另算的金额');
  if(!details.length)return skip('没有可复算的明细');
  if(details.includes(null)||totals.includes(null)){
    check(name+' 的金额格式',false,name+' 有空白或无法识别的金额。请逐项填入人民币元，最多两位小数');
    return;
  }
  const sum=details.reduce((v,x)=>v+x,0);
  if(!Number.isSafeInteger(sum))return skip('金额超出可安全复算的范围');
  const given=totals[0];
  check(name+' 的 '+details.length+' 项明细合计 '+fmt(sum),given==null||given===sum,
    given==null?'':name+' 明细合计 '+fmt(sum)+'，表中合计 '+fmt(given)+'，相差 '+diff(sum,given)+'。请检查漏项或修改合计');
  return {name,sum,col,totalRow:rows.findIndex(row=>row.some((s,k)=>k!==col&&totalName.test(plain(s).trim())))};
}
const totalRe=new RegExp('(预计合计|预算合计|总花费|合计费用|费用合计|总计费用|预算总额|总支出|总开销|总费用|总金额|总成本|合计|总计|总预算|共计|花费|费用总和)\\s*(?:[|:：=]\\s*)?(?:为|是|约为?|预计|共|合计)?\\s*('+currency+'?\\s*'+amount+'(?![\\d.]|,\\d)\\s*万?\\s*元?)','ig');
// Look at the subject of this amount, not at arbitrary characters from a
// preceding sentence. "吃喝合计" is a subtotal; "…餐饮。费用合计" is global.
function partialAmount(before){
  const topic=before.split(/[\n。！？,;!?]/).at(-1).replace(/[\s|:（）()【】\[\]#—-]/g,'');
  if(/(?:全程|整场|全场|全部|整次|总体|整体|最终|所有项目|各项费用|整场活动|总共)$/.test(topic))return false;
  if(/目标|上限|原定|原来|调整前|扣除|不含|未含|不超过|分摊|[单分小]项|分组|分队|每人|每组|人均|单价|不计入?/.test(topic.slice(-6)))return true;
  return /(?:交通|车费|包车|车租|出行|往返|停车|过路|过桥|油费|住宿|住行|餐饮|餐食|吃喝|吃饭|茶歇|饮食|餐费|[早午晚正用聚]餐|午饭|饭费|零食|小吃|水果|便当|饮水|饮料|饮品|矿泉水|瓶装水|物资|物料|道具|奖品|礼品|保险|保费|场地|门票|场租|器材|备用|预备|应急|机动|基础|安全用品|杂费|服务费|运费|税费)(?:费|用|款|金|部分|项目|开销|支出|费用|开支|成本|金额|预估|预算|预计|的){0,3}$/.test(topic);
}
function printedTotals(source){
  const totals=[];
  const text=plain(source.body);
  for(const m of text.matchAll(totalRe)){
    const before=text.slice(Math.max(0,m.index-40),m.index);
    const after=text.slice(m.index+m[0].length,m.index+m[0].length+10);
    if(partialAmount(before))continue;
    if(/^(?:人|席|位|个|组|桌|队|次|轮|项|%|[+*×÷=]|以内|以下|封顶|为上限)/.test(after.trimStart()))continue;
    if(!/元|¥|CNY|RMB|万/i.test(m[2])&&/^(合计|总计|共计|花费)$/.test(m[1]))continue;
    if(m[1]==='花费'&&!/(?:^|[，,;；。:\s]|活动|团建|预计|共|实际)$/.test(before))continue;
    const n=fen(m[2]);if(n!==null)totals.push({value:n,name:source.name,label:m[1]});
  }
  return totals;
}
// Restrict automatic head-count/game checks to explicit event language.
// Do not interpret team sizes, meals, insurance lines or seat counts as totals.
function eventChecks(text,docs,check,note){
  if(!/(?:团建|联欢|游园|活动策划|组织活动)/.test(text))return;
  const normalized=plain(text);
  const sizes=[...normalized.matchAll(/(?:暂定|共计|共|人数(?:为|是)?|面向|预计|按|组织|安排)?\s*(\d{1,5})\s*人(?:参加|出席|参与|团建|的团建|活动|[，,。；;、]|$)/g)]
    .filter(m=>!/(?:组|队|每轮|每场|男|女|员工|家属|志愿者|工作人员)\s*(?:各|每|有|为)?$/.test(normalized.slice(Math.max(0,m.index-9),m.index)));
  const target=Number(sizes.at(-1)?.[1]);
  const rounds=[...normalized.matchAll(/(?:起码|至少|不少于|最少|不低于|安排|需要)?\s*(\d{1,2})\s*轮\s*(?:小)?游戏/g)].at(-1);
  const exact=rounds&&!/起码|至少|不少于|最少|不低于/.test(rounds[0]);
  if(target){
    const bad=docs.find(d=>{
      const body=plain(d.body);
      return [...body.matchAll(/(?<!\d)(\d{1,5})\s*人(?:的?(?:团建|活动|参加|参与|出席)|分成\d+队)|(?:活动人数|团建人数|参与人数|总人数)\s*[:为是]?\s*(\d{1,5})\s*人/g)].some(m=>
        Number(m[1]||m[2])!==target&&!/(?:组|队|每轮|每场|每次|各有|男|女|其中|选出|抽出|派出|挑选|轮流|至少|至多|最多|不超过)\s*(?:各|每|有|为)?$/.test(body.slice(Math.max(0,m.index-10),m.index)));
    });
    if(bad)check('活动人数',false,bad.name+' 的活动人数与要求的 '+target+' 人不一致');
  }
  if(rounds){
    const value=+rounds[1];
    const bad=docs.find(d=>{
      const body=plain(d.body);
      return [...body.matchAll(/(?<![\d第])(\d{1,2})\s*轮\s*(?:小)?游戏|(?:只|仅|共计?|总共)\s*(?:安排|有)?\s*(\d{1,2})\s*个\s*(?:小)?游戏/g)].some(m=>{
        const n=Number(m[1]||m[2]);
        if(/(?:第|每人|每队|每组|增加|加赛|补充|另有|备用|剩余)\s*$/.test(body.slice(Math.max(0,m.index-8),m.index)))return false;
        return m[2]||!exact?n<value:n!==value;
      });
    });
    if(bad)check('游戏轮数',false,bad.name+' 的游戏轮数不符合要求，请按'+(exact?'':'至少')+value+' 轮安排');
  }
  if(target||rounds)note('请确认实际参加人数、游戏内容与场地安排。程序只能对照明确写出的数字。');
}
function audit(job,tables,sources,product,check,note){
  const request=[job.brief,...(job.changes||[]).map(x=>x.text)].join('\n');
  const limits=money.rules(job),target=limits.total;
  for(const r of limits.unknown)check('核对'+r.name+'上限',false,r.source+'的“'+r.phrase+'”未能识别。请用明确的人民币数字补充'+r.name+'，例如总预算不超过 10000 元。');
  const docs=[...sources.filter(f=>['md','txt','html','pdf','docx'].includes(f.ext)),{name:'成果摘要',body:product.summary},{name:'交付正文',body:product.document}];
  eventChecks(request,docs,check,note);
  const sheets=tables.map(t=>examine(t,check,note)).filter(Boolean);
  for(const part of limits.parts){
    const items=money.itemsFor(sheets,tables,part.name);
    if(!items.length){
      note('未找到可单独核算的'+part.name+'，请确认'+part.source+'上限 '+fmt(part.value)+'。');
      continue;
    }
    const sum=items.reduce((n,x)=>n+fen(x.amount),0);
    check(part.name+'合计 '+fmt(sum)+'，'+part.source+'上限 '+fmt(part.value),sum<=part.value,
      part.name+'合计 '+fmt(sum)+'，超过上限 '+fmt(part.value)+'，超出 '+diff(sum,part.value)+'（'+part.source+'）。请调整'+part.name+'明细');
  }
  if(sheets.length>1){
    note('有多份金额表，已分别复算。请确认表与表的关系及总预算。');return;
  }
  const sheet=sheets[0];
  if(!sheet&&!target)return;
  const printed=docs.flatMap(printedTotals);
  const actuals=printed.filter(v=>!(v.label==='总预算'&&v.value===target?.value&&sheet&&sheet.sum!==v.value));
  const total=sheet?.sum??actuals[0]?.value;
  if(total==null){
    if(target?.hard)check('经费上限',false,'无法核对经费上限 '+fmt(target.value)+'。请在正文写清费用合计，或提供一张可复算的明细表');
    else if(target)note('未找到可以对照目标金额的统一合计，请确认实际费用。');
    return;
  }
  const wrong=actuals.find(x=>x.value!==total);
  if(sheet&&actuals.length||actuals.length>1){
    check(sheet?'正文金额与明细一致':'各处合计金额一致',!wrong,wrong?
      wrong.name+' 写了 '+fmt(wrong.value)+'，'+(sheet?'表格明细':'另一处合计')+'是 '+fmt(total)+'，相差 '+diff(total,wrong.value):'');
  }else if(sheet&&docs.some(d=>d.body)&&target)note('未识别正文中的明确合计，请对照表格确认金额。');
  if(target){
    const delta=total-target.value;
    const msg=delta===0?'恰好等于':delta>0?'高于':'低于';
    const detail='合计 '+fmt(total)+'，'+msg+(target.hard?'上限 ':'目标 ')+fmt(target.value)+(delta?'，相差 '+diff(total,target.value):'');
    if(target.hard)check(target.source+' · 经费不超过 '+fmt(target.value),delta<=0,detail+'（'+target.source+'）。请按上限修改');
    else note(detail+'。请确认是否合适。');
  }
}
module.exports={examine,audit,numberText,fen,budgetOf};
