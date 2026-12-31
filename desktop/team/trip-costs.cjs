'use strict';
// Only audit fully enumerated additions. Non-numeric ranges, discounts,
// alternative quotes and "including ..." lists are not complete equations.
const {fen,numberText}=require('./amounts.cjs');
const {headings}=require('./trip-dates.cjs');
const print=v=>(v/100)+' 元';
const compact=s=>numberText(s).replace(/[ \t]/g,'');
const cents='(\\d+(?:\\.\\d{1,2})?)元';
const equation=new RegExp('^(?:[-•]|\\d+[)､、])?(?:全队|全团|全组|全家|当天|当日|今日|本日)(?:费用|开销|支出)?(?:小计|合计|共计|总计|共)?(?:为|约|:)?'+cents+'[:=](.+?)。?$');
const component=new RegExp('^([\\p{L}]{1,18})'+cents+'$','u');
const rate=new RegExp('(?:每间每晚|每房每晚|每间夜|每房晚|每晚每间|间夜单价)(?:为|约|按|:|=)?'+cents+'(?!起|至|到|以上|以下|以内|左右的备选|[-~])','g');
const hotel=/^(?:住宿|住宿费|酒店|酒店住宿|房费|住宿房费|酒店费)(?:\((?:元|间夜)\))?$/;
function daily(line){
  const match=equation.exec(compact(line));
  if(!match||!match[2].includes('+'))return;
  const parts=[];
  let total=0;
  for(const token of match[2].split('+')){
    const item=component.exec(token);
    if(!item||/减免|优惠|折扣|最多|起价|已付|待付|人均|预付|定金|另计|每人/.test(item[1]))return;
    const value=fen(item[2]);
    if(value===null||!Number.isSafeInteger(total+value))return;
    total+=value;
    parts.push({name:item[1],value});
  }
  const claimed=fen(match[1]);
  if(claimed!==null)return {claimed,total,parts};
}
function accommodation(grid){
  if(!grid)return;
  const fields=grid.headers.map(compact);
  const col=fields.findIndex(h=>/^(?:项目|类别|费用项目|科目|名称|开支|费用项|支出项目)$/.test(h));
  const price=fields.findIndex(h=>/^单价(?:\(元(?:\/间夜)?\))?$/.test(h));
  if(col<0||price<0)return;
  const matches=grid.rows.filter(r=>hotel.test(compact(r[col])));
  if(matches.length!==1||!/间夜|房晚|每晚每间|每间每晚/.test(fields[price]+matches[0].join(' ')))return;
  const unit=fen(matches[0][price]);
  return unit==null?undefined:{unit,name:grid.name};
}
function verifyDaily(files,request,finance,scope,grid,check,note){
  const price=accommodation(grid);
  const variable=/分段住|换酒店|分别入住|换住宿|分开住|多家酒店|房价不同|价格不同|不同房价|多种房型|每晚不同/.test([request,...files.map(f=>f.body)].join('\n'));
  for(const f of files){
    const days=[],problems=[];
    for(const [i,line] of f.body.split(/\r?\n/).entries()){
      const row=daily(line);
      if(row){
        days.push(row);
        if(row.claimed!==row.total)problems.push('原稿第 '+(i+1)+' 行写了 '+print(row.claimed)+'，逐项相加应为 '+print(row.total));
      }
    }
    if(days.length)check(f.name+' · '+days.length+' 处逐项相加',!problems.length,problems.length?f.name+' '+problems[0]+'，请核对当天小计和明细':'');
    if(price&&!variable){
      const text=compact(f.body);
      const rates=[...text.matchAll(rate)].filter(m=>{
        const before=text.slice(Math.max(0,m.index-36),m.index).split(/[。;,\n|]/).at(-1);
        return !/原来|原先|如果|如遇|假设|上限|最高|至少|最多|超过|不超|若|备用|备选|改为|旧价|涨到|最低|原价|另一/.test(before);
      });
      const bad=rates.find(m=>fen(m[1])!==price.unit);
      if(rates.length)check(f.name+' · 每间每晚 '+print(price.unit),!bad,
        bad?f.name+' 写了“'+bad[0]+'”，'+price.name+' 的住宿单价为 '+print(price.unit)+'，请统一每间每晚的价格':'');
    }
    if(problems.length||!grid||!days.length||!Number.isSafeInteger(finance?.planned))continue;
    // Independent of split headings in a slide deck, each date needs one
    // complete itemisation. Do not assume missing items or reserve are zero.
    const dates=headings(f.body);
    if(days.length!==scope.days||dates.length!==days.length||new Set(dates.map(d=>d.date)).size!==days.length)continue;
    const sum=days.reduce((n,d)=>n+d.total,0);
    const inc=days.some(d=>d.parts.some(p=>/备用金|预备金|应急金|机动金/.test(p.name)));
    const expected=inc?finance.sum:finance.planned;
    const partial=/另计|另算|分开算|部分费用|未列入|不含(?:车票|城际|酒店|交通|食宿|机票|餐费|住宿|往返|高铁)|不计入每日/.test(request+'\n'+f.body);
    if(!Number.isSafeInteger(sum)||partial){
      if(sum!==expected)note(f.name+' 的每日清单可能只列出了部分支出，请和全程费用分别核对。');
      continue;
    }
    check(f.name+' · '+days.length+' 天小计与'+(inc?'费用合计':'计划开销')+'一致',sum===expected,
      f.name+' 的 '+days.length+' 天小计相加为 '+print(sum)+'，'+grid.name+' 的'+(inc?'费用合计':'计划开销（不含预备金）')+'为 '+print(expected)+'，请核对逐日支出');
  }
}
module.exports={daily,verifyDaily,hotel};
