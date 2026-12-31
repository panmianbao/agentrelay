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
    if(/预算明细|费用明细|经费清单/.test(name)||fields.some(h=>/金额|币种|汇率|单价|总价|费用.*元/.test(h)))skip('未找到唯一的人民币金额列');
    return;
  }
  if(cols.length>1||fields.some(v=>/税率|税额|币种|汇率|未税|外币|折扣率/.test(v)))return skip('有多个金额口径或税费规则');
  const col=cols[0],details=[],totals=[];
  const title=fields.findIndex(h=>/^(?:项目|费用项目|科目|类别|名称|开支|费用项|内容|明细|开支项目|支出项目)$/.test(h));
  const paidCol=fields.findIndex(h=>/^(?:已付(?:款)?|实付|已支付)(?:金额)?(?:\(元\)|元)?$/.test(h));
  let reserve=null,paid=null,paidTotal=null;
  let uncertain=false;
  for(const row of rows){
    const labels=row.filter((_,k)=>k!==col).map(s=>plain(s).trim());
    const value=fen(row[col]);
    const item=title<0?labels.find(s=>s):plain(row[title]).trim();
    const total=title<0?labels.some(v=>totalName.test(v)):totalName.test(item);
    if(total){
      totals.push(value);
      if(paidCol!==-1&&row[paidCol].trim())paidTotal=fen(row[paidCol]);
      if(/不含|未含|不计|不包括|仅|人均|每人|另计|未计|美元|欧元|港币|日元/.test(item))uncertain=true;
    }else{
      details.push(value);
      if(/^(?:预备|备用|应急|机动|预留)(?:金|款|费|资金|费用)?(?:\s*[(（].{0,42}[)）])?$/.test(item))reserve=(reserve??0)+value;
      // Already-paid money is a property of a line, never an extra expense.
      if(/^(?:已付|已支付|实付|未付|已缴|已花|预算上限|预算目标|总预算|剩余|可用余额|人均|其中)/.test(item))uncertain=true;
      if(paidCol!==-1){
        const n=fen(row[paidCol]);
        if(n==null||n<0||n>value)uncertain=true;
        else paid=(paid??0)+n;
      }
    }
    if((!total&&labels.some(v=>ambiguous.test(v)))||/[$€£%]|美元|美金|欧元|港币|英镑|日元/i.test(row[col]))uncertain=true;
  }
  if(uncertain||totals.length>1)return skip('包含分组小计、多币种或需要另算的金额');
  if(!details.length)return skip('没有可复算的明细');
  if(details.includes(null)||totals.includes(null)){
    check(name+' 的金额格式',false,name+' 有空白或无法识别的金额。请逐项填入人民币元，最多两位小数');
    return;
  }
  const sum=details.reduce((v,x)=>v+x,0);
  if(paidTotal!==null)check(name+' 的已付金额列',paid===paidTotal,name+' 已付列相加与表尾相差 '+diff(paid,paidTotal));
  if(![sum,reserve??0,paid??0].every(Number.isSafeInteger))return skip('金额超出可安全复算的范围');
  const given=totals[0];
  check(name+' 的 '+details.length+' 项明细合计 '+fmt(sum),given==null||given===sum,
    given==null?'':name+' 明细合计 '+fmt(sum)+'，表中合计 '+fmt(given)+'，相差 '+diff(sum,given)+'。请检查漏项或修改合计');
  return {name,sum,col,reserve,paid,totalRow:rows.findIndex(row=>row.some((s,k)=>k!==col&&totalName.test(plain(s).trim())))};
}
const totalRe=new RegExp('(预计合计|预算合计|总花费|合计费用|费用合计|总计费用|预算总额|总支出|总开销|总费用|总金额|总成本|合计|总计|总预算|共计|花费|费用总和|计划总开销|总开销|预计总花费)\\s*(?:\\(\\s*(?:[全整]程|全队|总共|人民币|含(?:预备金|备用金|应急金|机动金|预留金|往返(?:交通)?|交通|食宿|全部费用)|[0-9一二三四五六七八九十两]+人|元)(?:[、, /+及与和]*(?:含)?(?:预备金|备用金|应急金|交通|住宿|食宿|全队|元|人民币|[0-9一二三四五六七八九十两]+人))*\\s*\\)\\s*)?(?:[|:：=]\\s*)?(?:为|是|约为?|预计|共|合计)?\\s*('+currency+'?\\s*'+amount+'(?![\\d.]|,\\d)\\s*万?\\s*元?)','ig');
// Look at the subject of this amount, not at arbitrary characters from a
// preceding sentence. "吃喝合计" is a subtotal; "…餐饮。费用合计" is global.
function partialAmount(before){
  // A comma does not reset the scope of a split. For example, "人均餐费
  // 100 元，预备金 20 元，合计 120 元" is still per person.
  const sentence=before.split(/[\n。！？;!?]/).at(-1);
  const scopes=[...sentence.matchAll(/每(?:人|位|组|间|天|日|桌)|人均|各自|单人|均摊|分摊|每份|全队|全团|全员|全程|所有人|整体|全体|团队总|全场|总共|整场|总体|全部/g)];
  if(/^(?:每|人均|各自|单人|均摊|分摊)/.test(scopes.at(-1)?.[0]))return true;
  const topic=before.split(/[\n。！？,;!?]/).at(-1).replace(/[\s|:（）()【】\[\]#—-]/g,'');
  if(/(?:全程|整场|全场|全部|整次|总体|整体|最终|所有项目|各项费用|整场活动|总共)$/.test(topic))return false;
  if(/目标|上限|原定|原来|原有|调整前|扣除|不含|未含|不超过|分摊|[单分小]项|分组|分队|每人|每组|人均|单价|不计入?|已付|已支付|实付|未付|已花|尚需|已支出|计划开销|AI|模型|推理|服务费|第[一二三四五六七八九十0-9]+天|当天|其中|每日/i.test(topic.slice(-9)))return true;
  return /(?:交通|车费|包车|车租|出行|往返|停车|过路|过桥|油费|住宿|住行|餐饮|餐食|吃喝|吃饭|茶歇|饮食|餐费|[早午晚正用聚]餐|午饭|饭费|零食|小吃|水果|便当|饮水|饮料|饮品|矿泉水|瓶装水|物资|物料|道具|奖品|礼品|保险|保费|场地|门票|场租|器材|备用|预备|应急|机动|基础|安全用品|杂费|服务费|运费|税费)(?:费|用|款|金|部分|项目|开销|支出|费用|开支|成本|金额|预估|预算|预计|的){0,3}$/.test(topic);
}
function printedTotals(source){
  const totals=[];
  const text=plain(source.body);
  for(const m of text.matchAll(totalRe)){
    const before=text.slice(Math.max(0,m.index-110),m.index);
    const after=text.slice(m.index+m[0].length,m.index+m[0].length+10);
    if(partialAmount(before)||/^(?:总预算|预算总额)$/.test(m[1]))continue;
    if(/^(?:美元|美金|欧元|日元|英镑|港币|港元|[A-Z]{3}|\/人|每人|人均|[（(](?:不含|未含|不包括|未计|人均|每人))/.test(after.trimStart()))continue;
    if(/^(?:人|席|位|个|组|桌|队|次|轮|项|%|[+*×÷=]|以内|以下|封顶|为上限)/.test(after.trimStart()))continue;
    if(!/元|¥|CNY|RMB|万/i.test(m[2])&&/^(合计|总计|共计|花费)$/.test(m[1]))continue;
    if(m[1]==='花费'&&!/(?:^|[，,;；。:\s]|活动|团建|预计|共|实际)$/.test(before))continue;
    const n=fen(m[2]);if(n!==null)totals.push({value:n,name:source.name,label:m[1]});
  }
  return totals;
}
function checkParts(limits,tables,chosen,check,note,scope=''){
  for(const part of limits.parts){
    if(part.price){
      const result=money.inspectPrice(part,tables.filter(t=>chosen.some(s=>s.name===t.name)),fen,fmt);
      for(const item of result.checks)check(scope+item.label,item.ok,scope+item.detail);
      for(const warning of result.notes)note(scope+warning);
      continue;
    }
    const items=money.itemsFor(chosen,tables,part.name);
    if(!items.length){
      note(scope+'未找到可单独核算的'+part.name+'，请确认'+part.source+'上限 '+fmt(part.value)+'。'+(require('./budget-scope.cjs').isNarrow(part.name)?'该项待核实，未将其他项目合并比较。':''));
      continue;
    }
    const missing=part.name.split('＋').filter(k=>!items.some(x=>x.matched.includes(k)));
    if(missing.length)note(scope+'未找到可单独核算的'+missing.join('、')+'，请确认是否已计入'+part.name+'的共同上限。');
    const sum=items.reduce((n,x)=>n+fen(x.amount),0);
    if(!Number.isSafeInteger(sum)){note(scope+part.name+'合计超出可安全计算的范围，请人工核对。');continue;}
    check(scope+part.name+'合计 '+fmt(sum)+'，'+part.source+'上限 '+fmt(part.value),sum<=part.value,
      scope+part.name+'合计 '+fmt(sum)+'，超过上限 '+fmt(part.value)+'，超出 '+diff(sum,part.value)+'（'+part.source+'）。请调整'+part.name+'明细');
  }
}
function audit(job,tables,sources,product,check,note,{event,historical=false,previous=false,revision10=false,frozen=false}={}){
  const request=money.entries(job).map(x=>x.text).join('\n');
  const limits=money.rules(job,{historical,previous,revision10,frozen}),target=limits.total;
  for(const r of limits.unknown)check('核对'+r.name+'上限',false,r.source+'的“'+r.phrase+'”未能识别。请用明确的人民币数字补充'+r.name+'，例如总预算不超过 10000 元。');
  const docs=[...sources.filter(f=>['md','txt','html','pdf','docx','pptx'].includes(f.ext)),{name:'成果摘要',body:product.summary},{name:'交付正文',body:product.document}];
  require('./people.cjs').audit(request,tables,docs,check,note,event);
  // A Word/Markdown table is evidence about the same delivery. Recompute it
  // separately; never add it to a workbook containing the same expenses.
  const embedded=[],ambiguousDocs=new Set(),documentTables=[];
  const articles=docs.filter(d=>d.ext);
  for(const d of articles){
    const grids=require('./people.cjs').markdown(d).filter(t=>
      t.headers.some(h=>moneyHeader.test(h))&&t.rows.some(row=>row.some(s=>totalName.test(s))));
    if(!grids.length)continue;
    if(grids.length>1){
      ambiguousDocs.add(d.name);note(d.name+' 含多张金额表，未合并，需核实哪张是全程合计。');continue;
    }
    const grid=grids[0];
    const result=examine(grid,check,msg=>{ambiguousDocs.add(d.name);note(msg);});
    if(result&&result.totalRow>=0){
      embedded.push(result);documentTables.push(grid);
    }else ambiguousDocs.add(d.name);
  }
  const uncertain=[];
  const sheets=tables.map(t=>examine(t,check,msg=>{uncertain.push(t.name);note(msg);})).filter(Boolean);
  if(!sheets.length&&!uncertain.length&&embedded.length&&!ambiguousDocs.size){
    sheets.push(embedded[0]);tables=[...tables,documentTables[0]];
  }
  function pendingParts(){
    for(const part of limits.parts)note('待核实 · '+part.name+'不超过 '+fmt(part.value)+'（'+part.source+'）尚未核对。请先确认表格和明细的范围。');
  }
  const {mode,summaryName}=require('./file-rules.cjs').relation(job);
  let sheet=sheets[0];
  if(uncertain.length){
    pendingParts();
    note('待确认 · '+uncertain.join('、')+' 未计入。'+(sheets.length?'已单独复算 '+sheets.map(s=>s.name).join('、')+'。':'')+'未核对跨表金额及总上限。');
    return;
  }
  if(mode==='summary'&&sheets.length<2){
    pendingParts();
    note('待确认 · 一总多明细需要一份汇总表和至少一份明细表，暂未核对跨表金额。');return;
  }
  if(sheets.length>1){
    if(!mode){
      pendingParts();
      note('待确认 · 有多份金额表，仅分别复算。请确认是共同计入、互为备选还是一总多明细，尚未核对跨表金额及上限。');return;
    }
    if(mode==='alternative'){
      for(const s of sheets){
        checkParts(limits,tables,[s],check,note,s.name+' · ');
        if(target?.hard)check(s.name+' · 方案单独核对上限 '+fmt(target.value),s.sum<=target.value,
          s.name+' 合计 '+fmt(s.sum)+'，高于上限 '+fmt(target.value)+'，超出 '+diff(s.sum,target.value));
        else if(target)note(s.name+' 作为备选，合计 '+fmt(s.sum)+'，请对照目标 '+fmt(target.value)+'。');
      }
      note('各方案互为备选，未相加。请核对正文中的金额对应哪一份方案。');return;
    }
    const candidates=sheets.filter(s=>summaryName?s.name===summaryName:/汇总|总表|总预算|总清单/.test(s.name));
    if(mode==='summary'&&candidates.length!==1){
      pendingParts();
      note('待确认 · 无法唯一识别汇总表，未合并金额。请指定汇总文件名并核对明细。');return;
    }
    const main=mode==='summary'?candidates[0]:null;
    const detail=sheets.filter(s=>s!==main);
    const sum=detail.reduce((n,s)=>n+s.sum,0);
    if(!Number.isSafeInteger(sum)){note('跨表合计金额过大，请人工核对。');return;}
    const breakdown=detail.map(s=>s.name+' '+fmt(s.sum)).join(' ＋ ');
    if(main)check(main.name+' 与 '+detail.length+' 份明细相符，汇总表不重复计入',sum===main.sum,
      main.name+' 合计 '+fmt(main.sum)+'，'+breakdown+'＝'+fmt(sum)+'，相差 '+diff(sum,main.sum));
    else check('共同计入　'+breakdown+'＝'+fmt(sum),true);
    checkParts(limits,tables,detail,check,note);
    const aggregate=key=>detail.every(s=>s[key]==null)?null:detail.reduce((n,s)=>n+(s[key]??0),0);
    sheet={name:main?.name||'共同计入',sum,reserve:aggregate('reserve'),paid:detail.some(s=>s.paid==null)?null:aggregate('paid')};
  }else checkParts(limits,tables,sheets,check,note);
  if(!sheet&&!target)return;
  const actuals=[...docs.flatMap(printedTotals),...embedded.map(x=>({name:x.name,value:x.sum,label:'表内合计'}))];
  const missing=articles.filter(d=>!actuals.some(x=>x.name===d.name)&&
    (/(?:预算|合计|费用|经费|金额|总花费|开销|支出)/.test(d.body)||target&&articles.length===1)&&
    !/^@同稿\s/.test(d.body)).map(d=>d.name);
  if(missing.length)note('未核对 '+missing.join('、')+' 的合计。请注明“费用合计（含预备金）”和人民币总额。');
  const evidence=actuals.find(x=>articles.some(d=>d.name===x.name));
  const total=sheet?.sum??evidence?.value??actuals[0]?.value;
  if(total==null){
    if(target?.hard)check('经费上限',false,'无法核对经费上限 '+fmt(target.value)+'。请在正文写清费用合计，或提供一张可复算的明细表');
    else if(target&&!missing.length)note('未找到可以对照目标金额的统一合计，请确认实际费用。');
    return;
  }
  if(!sheet&&target?.hard&&!evidence&&missing.length)
    check('经费上限',false,missing.join('、')+' 未列费用合计，仅凭成果摘要无法核对经费上限。');
  const wrong=actuals.find(x=>x.value!==total);
  if(sheet&&actuals.length||actuals.length>1){
    check(sheet?'正文金额与明细一致':'各处合计金额一致',!wrong,wrong?
      wrong.name+' 写了 '+fmt(wrong.value)+'，'+(sheet?'表格明细':'另一处合计')+'是 '+fmt(total)+'，相差 '+diff(total,wrong.value):'');
  }else if(sheet&&docs.some(d=>d.body)&&target&&!missing.length)note('未识别正文中的明确合计，请对照表格确认金额。');
  const figures={sum:total,source:sheet?.name??evidence?.name??actuals[0].name,limit:target?.value,hard:target?.hard,
    missing:[...new Set([...missing,...ambiguousDocs])]};
  // Reserve is included in the control total. Payments overlap planned costs.
  // Do not infer zero paid, or mark an estimate as an actual transaction.
  const facts=[
    ['reserve','预备金','(?:预备金|备用金|应急金|机动金|预留金)'],
    ['paid','已付金额','(?:已付金额|已付款|已支付|已付|实付金额|已付合计)'],
    ['planned','计划开销','(?:计划开销|计划花费|计划支出)(?:\\s*\\((?:不含|未含)预备金\\))?']
  ];
  for(const [key,title,pattern] of facts){
    const observations=[];
    for(const doc of docs){
      const line=new RegExp('(?:^|[\\n。;，,])\\s*(?:[-•–]\\s*)?(?:全队|全程)?'+pattern+'\\s*(?:[=:]|为|共计|共|合计)?\\s*('+currency+'?\\s*'+amount+'\\s*万?\\s*元)(?![/每])','ig');
      const body=plain(doc.body);
      // A section label such as “经费速览：计划开销…” is not part of
      // the figure; avoid assigning arbitrary subheadings to the whole trip.
      const factsBody=historical?body:body.replace(/(?:经费|费用|预算|开销|花费)(?:概览|速览|概况|汇总|总览|说明|摘要)\s*:\s*/g,'\n');
      for(const hit of factsBody.matchAll(line)){
        const value=fen(hit[1]);if(value!==null)observations.push({name:doc.name,value});
      }
    }
    for(const s of embedded)if(s[key]!=null)observations.push({name:s.name,value:s[key]});
    const planned=!historical&&key==='planned'&&sheet?.reserve!=null&&observations.length?total-sheet.reserve:null;
    const value=sheet?.[key]??planned??observations[0]?.value;
    if(value==null)continue;
    const bad=observations.find(x=>x.value!==value);
    if(bad)check('各处'+title+'一致',false,bad.name+' 的'+title+' '+fmt(bad.value)+' 与 '+fmt(value)+' 不符');
    figures[key]=value;
    check(title+' '+fmt(value),value>=0&&value<=total,title+' '+fmt(value)+' 不在 0 至费用合计 '+fmt(total)+' 之间，请核对');
  }
  if(figures.reserve!=null){
    if(figures.planned!=null)check('计划开销加预备金与合计一致',figures.planned+figures.reserve===total,
      '计划开销 '+fmt(figures.planned)+' 加预备金 '+fmt(figures.reserve)+' 与合计 '+fmt(total)+' 不符');
    else figures.planned=total-figures.reserve;
  }
  if(target){
    const delta=total-target.value;
    const msg=delta===0?'恰好等于':delta>0?'高于':'低于';
    const detail='合计 '+fmt(total)+'，'+msg+(target.hard?'上限 ':'目标 ')+fmt(target.value)+(delta&&(!target.hard||delta<0)?'，相差 '+diff(total,target.value):'');
    const scope=figures.missing.length?figures.source+' 单独核对 · ':'';
    if(figures.missing.length&&delta<=0)return figures;
    if(target.hard)check(scope+target.source+' · 经费不超过 '+fmt(target.value),delta<=0,detail+(delta>0?'，超出 '+fmt(delta):'')+'（'+target.source+'）。请按上限修改');
    else if(delta===0&&!wrong)check(scope+detail,true);
    else if(delta!==0)note(scope+detail+'。请确认是否合适。');
  }
  return figures;
}
module.exports={checkParts,examine,audit,numberText,fen,budgetOf,printedTotals};
