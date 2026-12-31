'use strict';
// A cap on four snacks is narrower than a cap on all meals. Only use
// the current phrase or the immediately preceding, linked noun phrase.
const narrow=[
  ['小吃',/小吃/],['茶歇',/茶歇|茶点/],['零食',/零食/],['饮料',/饮料|饮品/],
  ['伴手礼',/伴手礼|纪念品/],['海报印刷',/海报印刷|印刷海报/],['门票',/门票/],
  ['早餐',/早餐|早饭/],['午餐',/午餐|午饭/],['晚餐',/晚餐|晚饭/],
  ['市内交通',/市内交通|当地交通/],['道具',/道具/]
];
const whole=/(?:全队|整队|全体|团体|团队|全部|整个|全程|全团|全场|整场|全班|大家|整体|全家|所有人)(?:的|费用|活动|共|一共|合计|开支|总|花费|出行|经费|本次|支出|预算){0,4}(?:总共|一共|共计|合计|总计|总额|总费用|总成本|费用|经费|预算|花费|开支|最多|上限|不超|控制在)|(?:^|本次|原来|旅行|旅游|活动|团建|读书会|项目)(?:的)?(?:总预算|预算总额|总经费|总开销|预算上限|总成本|总费用|费用合计)/;
const partUnit=/(?:\d+|[一二两三四五六七八九十百几]+)(?:份|套|件|张|瓶|盒|包|个奖品)|这(?:笔|些|几样|几件|几份|部分|一项|项)|该项|单独这项|单项/;
const sum=/(?:一共|总共|合计|总计|共计|加起来|一并|共同|共|最多|封顶|上限|控制在|不超)/;
const noContext=/(?:总预算|总额|全队|全程|共计|单价|上限|每份|每张|每间|电话|模型|AI|接口|调用|额度|已付|预算表|费用表|明细表|预算清单|元|块钱|[¥￥])/i;
const datePart=/(?:第([一二两三四五六七八九十百0-9]{1,4})[天日]|首日|末日|最后一天|当天)/;
function day(text){
  const m=datePart.exec(text);
  if(!m)return '';
  if(!m[1])return m[0]==='首日'?'第1天':m[0];
  const n=require('../ui/preflight.js').number(m[1]);
  return n?'第'+n+'天':m[0];
}
function detail(text,category){
  const when=day(text);
  if(category.includes('＋'))return when?when+category:category;
  // A breakdown (“餐费含小吃”) must not replace the parent.
  const parent=text.split(/(?:包括|包含|内含|含有|含|涵盖|比如|例如)/)[0];
  const keys=narrow.filter(([,rx])=>rx.test(parent));
  const label=keys.length===1?keys[0][0]:category;
  if(when)return when+(label==='总额'?(/活动/.test(text)?'活动':''):label);
  return label;
}
function resolve({scope,before,previous,subject,hasTotal}){
  const label=subject(scope);
  if(label.includes('＋'))return {name:label};
  const subTotal=scope.match(/([\p{Script=Han}]{2,12}?)(?:的)?(?:总预算|总额|总经费|总开销|总费用|总成本)/u);
  if(subTotal&&!/(?:全队|整个|全部|整场|全场|包括|包含|涵盖|内含|总预算含)/.test(scope)){
    const part=detail(subTotal[1],subject(subTotal[1]));
    if(part!=='总额')return {name:part};
  }
  if(whole.test(scope)&&label==='总额'&&!day(before))return {name:'总额'};
  const current=before.split(/其中|另外|另有|并且/).at(-1);
  const local=detail(current,subject(current));
  if(local!=='总额')return {name:local};
  if(label!=='总额')return {name:label};
  // Never transfer a scope from an unrelated sentence or a previous price.
  const continuation=sum.test(current)&&!/^(?:请|给我|做|制作|写|另给|另附|需要|提交|生成|交付|提供|创建|份|一份|[一二三四五两0-9]+份)*(?:Excel|Word|PPT|表格|文档|方案|活动方案|攻略)/i.test(current)&&!/(?:全队|所有人|全团|全程|人均|每人|总额|总预算|预算总额|费用总计|[0-9一二两三四五六七八九十]个人)/.test(current);
  if(continuation&&previous&&!noContext.test(previous)){
    const noun=previous.slice(-60);
    const part=detail(noun,subject(noun));
    if(part!=='总额'&&!/^(?:预算|经费)/.test(current))return {name:part,context:noun};
    if(/(?:买|采购|定制|购买|订购)/.test(noun)&&!/(?:总开销|总经费|费用合计)/.test(current))
      return {name:'未明确分项',ambiguous:true,context:noun};
  }
  // Never make an unlabelled batch of items a replacement for the whole trip.
  if(continuation&&(partUnit.test(current)&&!/(?:份|张)(?:可编辑的?|单独的?|独立的?)?(?:Excel|Word|PPT|方案|文档|预算表|清单|表格|活动方案|攻略)/i.test(current)||hasTotal&&/^(?:其余|部分|上述|以上|本项|另购|购买|单独)/.test(current)))
    return {name:'未明确分项',ambiguous:true};
  return {name:'总额'};
}
function isNarrow(name){
  return !!day(name)||narrow.some(([label])=>label===name);
}
function standalone(title,key,categories){
  const text=String(title||'').normalize('NFKC').replace(/\s/g,'');
  const when=day(key);
  if(when&&day(text)!==when)return false;
  const item=key.slice(when.length);
  // Only explicit item labels count. Notes and inclusive parent rows are
  // not evidence of this smaller amount.
  if(!item)return true;
  const matcher=[...narrow,...categories].find(([n])=>n===item)?.[1];
  const main=text.split(/(?:含有|包含|包括|含|涵盖|附赠|其中|内有|另有|不含|不计|折算)/)[0];
  if(!(matcher?matcher.test(main):main.includes(item)))return false;
  if(!when&&/(?:餐费|餐饮|餐食|三餐|伙食|所有活动|全程费用|总费用|交通费及|物料及)/.test(main.replace(item,'')))return false;
  if(/[+＋、和及与]/.test(main)&&!when)return false;
  return true;
}
function question(row){
  return '请确认这笔限额。“'+row.phrase+'”中的 '+(row.value/100)+' 元只限这一项，还是全队总预算？请填写“仅此项”或“全队总预算”，也可以写明具体项目和金额。';
}
function answer(job,row,subject){
  const reply=(job.replies||[]).findLast(r=>r.text===question(row)&&r.answer?.trim());
  if(!reply)return;
  const text=reply.answer.normalize('NFKC').trim();
  if(/^(?:是|指|作为|改为|用于)?(?:全队|全部|全程|整场|团队|总预算|总额)(?:总预算|总额|的总预算|预算)?[。!]?$/.test(text))return '总额';
  const part=detail(text,subject(text));
  if(part!=='总额')return part;
  // The answer itself is replayed by entries(). An explicit corrected
  // amount there wins. Unidentified subitems remain visible for review.
  if(/仅此项|只限|单独|这一项|分项|仅限|这项|小项|此项|单项|这笔|仅这/.test(text))return '单项待核实';
  if(/总预算|整场|全队|总额/.test(text)&&!/(?:不是|不要|不改|没有|并非|不算|无关)/.test(text))return '总额';
  return;
}
module.exports={resolve,isNarrow,standalone,question,answer};
