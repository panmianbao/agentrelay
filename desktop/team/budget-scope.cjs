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
// Match a labelled line item, not an arbitrary word before a number. Unclear
// pronouns go through the same question before and after a project restart.
const precise=[
  ['打印费',/打印(?:费用|费|成本)?/],['下午茶',/下午茶/],['场地布置',/场地布置|布置场地/],
  ['矿泉水',/矿泉水/],['水果',/水果/],['盒饭',/盒饭/],['停车费',/停车费/]
];
const namedCost=/(?:费|租赁|补贴|补助|印刷|摄影|布置|制作|餐点|定制|设备|材料|用纸|文具|纪念册|手册|布景|茶水|点心|横幅|水杯|胸牌|鲜花|运送|邮寄)$/;
const unsure=/^(?:这|那|某|该|本项|其余|其他|上述|以上|一个|余下|单独这|未定|部分|剩下|所有|仅此|另购|单项|备选|另外|其中|几份|几项|没说明)/;
const general=/预算|经费|总额|总计|合计|费用表|活动|出游|出行|旅游|全队|团队|全程|团建|所有人|整个|总体|方案|人均|每人|人数|文档|表格|全家|晚会|总共|共计|总费用|总成本|报名表|旅行|项目|任务|读书会|整个|最多|上限|不超|报价|费用合计|整场|全体|花费|开支|开销|支出|预计|汇总|剩余|已付|模型|单价|希望|调整|变更|降至|追加|限额|请问/;
const capWords=/(?:的|费用|价格|金额|单独列一行|单独一行|单列|单列一行|总预算|预算|经费|合计|总共|一共|总计|共计|共|总额|总价|总费用|总成本|限额|封顶|控制在|最高|最多|上限|不高于|不得高于|不超过?|不得超过?|不能超过?|至多|少于|小于等于|≤|<=|以内|为|改为|调整到|调整为|改成|改到|改至|增加到|追加|提高到|增加|减少|再加|再减|提高|下调|调低|降低|加|减|是|等于|定为|:|=)+$/;
function named(text,subject,marked=false){
  const raw=text.split(/其中|另外|另有|并且/).at(-1).split(/包括|包含|含有|涵盖|内含/)[0];
  if(!raw||day(raw)||/全队总|预算总额|人均|每人|全程总|总预算含|^总(?:金额|花费|用费|费用|支出|额|开支|价|成本)/.test(raw))return '';
  const name=raw.replace(/^(?:请把|请将|将|让|请|再|把|只限|仅限|仅|限于|用于|只算|单独|采购|订购|购买|买|的|另购|这批|本次|新增|增加|追加|补充|[一二两三四五六七八九十百\d]+(?:份|套|件|张|瓶|盒|包|个))+/,'')
    .replace(/^([\p{Script=Han}]{2,12}?)费用(?=(?:的|上限|封顶|不超|不能超|不得超|最高|最多|限额|为|控制在|$))/u,'$1费')
    .replace(/(?:这(?:一)?项|这一笔|这个项目|该项|这一项的|这一部分)/g,'').replace(capWords,'');
  if(!/^[\p{Script=Han}]{2,18}$/u.test(name)||unsure.test(name)||general.test(name)||/^(?:场租|预算|费用|总|综合|每|全|经|全部|总预|这一|大家|限额|上限|物料费|交通费|餐费|餐饮费|服装总|住宿费|场地费|经费|保险费|奖品费|备用金|人均|所有费用|花销|开销|消费|付费|自费|花费)$/.test(name))return '';
  if(/[、及与和＋+]/.test(name))return '';
  const exact=precise.find(([,rx])=>rx.test(name));
  if(exact&&(!subject(name).includes('＋'))&&(name===exact[0]||name===exact[0].replace(/费$/,'')||name===exact[0]+'费'||name==='布置场地'))return exact[0];
  if(/^(?:综合费|全队费|费用|活动费|全程费|集体费|所有费|全部费|整体费|总费|出游费|预计费|出行费|出差费|一切费|全员费|预算费|团建费|大概费|估算费|本次费|共计费|全部花费)$/.test(name)||narrow.some(([,rx])=>rx.test(name)))return '';
  if(subject(name)!=='总额'&&!/(租赁费?|布置费?|补贴|制作费|印刷费|补助|摄影费|管理费|服务费)$/.test(name))return '';
  return namedCost.test(name)||marked?name:'';
}
// Determine the item before interpreting its old/new amount. Neither the
// connector “从/由” nor the direction in “下调至” is part of the item's name.
// Keep the complete original phrase as evidence in the caller.
function adjustmentSubject(label){
  return label.replace(/^(?:请|这次|现在)?(?:只|仅)(?:调整|修改|把|将|改动|改)/,'')
    .replace(/(?:从|由|(?:改|修改|更改|调整?|变更|更正|替换|上调|提高|调高|提升|增(?:加)?|加|涨|降(?:低)?|下调|调低|减(?:少)?|削减|跌)(?:到|成|为|至))$/,'');
}
function resolve({scope,before,previous,subject,hasTotal,legacy=false,frozen=false}){
  const current=before.split(/其中|另外|另有|并且/).at(-1);
  const marked=/(?:其中|另外|另有|并且)/.test(before);
  if(!legacy){
    const pending=/(?:这(?:一)?项|该项|这(?:一)?笔|此项|本项|单项)/.test(current);
    const item=frozen?current:adjustmentSubject(current);
    const direct=named(item,subject,marked)||(item!==current&&named(current,subject,marked));
    const reference=/^(?:仅此项|只限该项|只限此项|这一项|单项|此项|这项)$/.test(previous||'');
    const hint=direct||(!noContext.test(previous||'')&&named(previous||'',subject,/其中/.test(previous)))||'';
    if(pending&&detail(current,subject(current))==='总额')
      return {name:'未明确分项',ambiguous:true,suggest:hint,context:hint&&!direct?previous:''};
    if(direct)return {name:direct};
    if(hint&&/(?:单独列一行|单独一行|单列|单列一行)$/.test(previous)&&/^(?:预算|经费)(?:不超|上限|最多|限额|控制在|封顶|为|金额)/.test(current))
      return {name:hint,context:previous};
    if(!reference&&hint&&/^(?:单独|预算|经费|合计)?(?:改为|改到|改成|调整为|增加|减少|上调|下调|追加|增加到|降到|上限|封顶|控制在|最多|不超过|限额|金额为|为)/.test(current)&&!whole.test(current)&&!/(?:总预算|全程|全队)/.test(current))return {name:hint,context:previous};
    if(!direct&&hint&&sum.test(current)&&!whole.test(current)&&!noContext.test(previous||'')&&
       /^(?:(?:合计|共计|总计|一共|共|加起来|总共|最多|不超过?|不能超过?|上限|封顶|控制在|不得超过?|限额|为|约|:|≤))+$/.test(current))
      return {name:hint,context:previous};
  }
  const label=subject(scope);
  if(label.includes('＋'))return {name:label};
  const subTotal=scope.match(/([\p{Script=Han}]{2,12}?)(?:的)?(?:总预算|总额|总经费|总开销|总费用|总成本)/u);
  if(subTotal&&!/(?:全队|整个|全部|整场|全场|包括|包含|涵盖|内含|总预算含)/.test(scope)){
    const part=detail(subTotal[1],subject(subTotal[1]));
    if(part!=='总额')return {name:part};
  }
  if(whole.test(scope)&&label==='总额'&&!day(before))return {name:'总额'};
  const local=detail(current,subject(current));
  if(local!=='总额')return {name:local};
  if(label!=='总额')return {name:label};
  if(!legacy&&marked&&!whole.test(current)&&!/(?:总预算|预算总额|全队|整场|全程|全部)/.test(current))
    return {name:'未明确分项',ambiguous:true};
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
  return !!day(name)||!['总额','餐费','交通','住宿','场地','物料','保险','奖品','备用'].includes(name);
}
function standalone(title,key,categories){
  const text=String(title||'').normalize('NFKC').replace(/\s/g,'');
  const when=day(key);
  if(when&&day(text)!==when)return false;
  const item=key.slice(when.length);
  // Only explicit item labels count. Notes and inclusive parent rows are
  // not evidence of this smaller amount.
  if(!item)return true;
  const matcher=[...narrow,...precise,...categories].find(([n])=>n===item)?.[1];
  const main=text.split(/(?:含有|包含|包括|含|涵盖|附赠|其中|内有|另有|不含|不计|折算)/)[0];
  const stem=item.replace(/(?:费用|费)$/,'');
  if(!(matcher?matcher.test(main):main.includes(item)||stem.length>=2&&main.includes(stem)))return false;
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
  if(!row.legacy){
    const first=text.split(/[，,；;。！!]/)[0].replace(/^(?:是指|是|仅指|指|只指|仅限|仅|只限|限于|用于)/,'').replace(/\s/g,'');
    const choice=named(first.replace(/[\d.]+元?$/,''),subject);
    if(choice)return choice;
    if(row.suggest&&/仅此项|只限|单独|这一项|分项|仅限|这项|小项|此项|单项|这笔|仅这|仅|只算/.test(text))return row.suggest;
  }
  const part=detail(text,subject(text));
  if(part!=='总额')return part;
  // The answer itself is replayed by entries(). An explicit corrected
  // amount there wins. Unidentified subitems remain visible for review.
  if(/仅此项|只限|单独|这一项|分项|仅限|这项|小项|此项|单项|这笔|仅这/.test(text))return '单项待核实';
  if(/总预算|整场|全队|总额/.test(text)&&!/(?:不是|不要|不改|没有|并非|不算|无关)/.test(text))return '总额';
  return;
}
module.exports={resolve,isNarrow,standalone,question,answer,named};
