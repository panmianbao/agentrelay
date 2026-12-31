'use strict';
// Only an explicit upper bound is a constraint. A sample quote, a
// per-person share or a row total cannot stand in for a unit price.
const room=/每(?:间|房)(?:房间?|客房)?每?晚|每晚每(?:间|房)|每(?:间夜|房晚|房夜)|(?:间夜|房晚)单价|元\/(?:间夜|房晚)/;
const priceToken=/每(份|张|件|瓶|盒|包|套|公里|床|晚|间|房|次|桌|本|个|页|人次|人天)|元\/(份|张|件|瓶|盒|包|套|公里|床|晚|间|房|次|桌|本|个|页|人次|人天)|单价|房价|票价/;
const lodging=/房价|住宿|房晚|间夜|每间|每房|酒店|旅馆|房费/;
const rail=/高铁|火车|动车/;
const normalize=s=>String(s||'').normalize('NFKC').replace(/\s/g,'');
const scope=require('./budget-scope.cjs');
function parse({before,right,previous,bounded,subject}){
  const source=before.split(/其中|另外|另有|并且/).at(-1);
  const tail=/^元\/(?:间夜|房晚|份|张|件|瓶|盒|包|套|公里|床|晚|间|房|次|桌|本|个|页|人次|人天)/.exec(right)?.[0]||'';
  const text=source+tail;
  if(!bounded||/总预算|预算总额|总费用|总经费|总额|合计|总共|一共|共计|每人(?!次|天)|人均|每位|每组|原价|原来|曾经|假如|例如|比如|如果|是否|也许|可能/.test(text))return;
  const token=priceToken.exec(text);
  if(!token&&!room.test(text))return;
  const unit=room.test(text)?'间夜':token[1]||token[2]||'';
  const per=unit==='间夜'?'每间每晚':unit?'每'+unit:'单价';
  let item='';
  let noun=source.replace(room,'').replace(priceToken,'').replace(/(?:单价|每张|房价|票价|按|不高于|不超过?|不得超过?|不能超过?|最高|最多|上限|封顶|控制在|限额|至多|合计|为|[:=]|的)+$/g,'');
  if(!noun&&previous&&!/(?:元|块|总预算|上限|封顶|支出|费用|单价|每人|模型|额度|[￥¥])/.test(previous))noun=previous;
  if(unit==='间夜'||lodging.test(source))item='住宿';
  else if(rail.test(noun))item='高铁票';
  else if(/门票/.test(noun))item='门票';
  else if(/机票/.test(noun))item='机票';
  else if(/车票/.test(noun))item='车票';
  else if(noun){
    const semantic=scope.resolve({scope:noun,before:noun,subject,previous:'',hasTotal:true});
    item=semantic.name!=='总额'&&!semantic.ambiguous?semantic.name:scope.named(noun,subject,true);
  }
  return {name:(item||'')+per,item,unit,per};
}
function match(label,rate,categories){
  const title=normalize(label).split(/含有|包含|包括|含|涵盖|附赠|其中|另有|不含|不计/)[0];
  if(!rate.item||/[+、和及与]/.test(title))return false;
  if(rate.item==='住宿')return lodging.test(title)||/客房|民宿|宾馆/.test(title);
  if(rate.item==='高铁票')return rail.test(title);
  return scope.standalone(title,rate.item,categories);
}
function proof(headers,row,price,label,rate,quantity){
  const unitCol=headers.findIndex(h=>/^(?:计量)?单位$/.test(h));
  const declared=[headers[price],headers[quantity],row[label],row[unitCol]].map(normalize).join('|');
  // "两间房、四晚" is not proof of the price's denominator.
  if(rate.unit==='间夜')return /间夜|房晚|房夜|每晚每(?:间|房)|每(?:间|房)每晚/.test(declared)||
    row.some(v=>/(?:按|共|计|^)\s*\d*\s*(?:间夜|房晚)(?:$|[，,。;；])/.test(normalize(v)));
  if(!rate.unit)return true;
  const token=rate.unit;
  if(token==='晚'&&/间夜|房晚|每间每晚/.test(declared))return false;
  if(token==='间'&&/间夜|房晚|每间每晚/.test(declared))return false;
  if(unitCol!==-1&&normalize(row[unitCol])===token)return true;
  return declared.includes('元/'+token)||declared.includes('每'+token)||declared.includes('('+token+')')||
    declared.includes('单程'+token+')')||declared.includes('往返'+token+')')||declared.includes(token+'数|');
}
function inspect(rate,grids,categories,fen,fmt){
  const checks=[],notes=[];
  let matched=false,unknown=false,averaged=false;
  for(const g of grids){
    const heads=g.headers.map(normalize);
    const label=heads.findIndex(h=>/项目|科目|名称|类别|分类|品名|费用项|开支内容|事项/.test(h));
    const prices=heads.flatMap((h,k)=>/^(?:单价|含税单价|每间夜单价|间夜单价|房晚单价|单价估算)(?:\(?(?:人民币|CNY)?元(?:\/[^()]+)?\)?)?$/.test(h)?[k]:[]);
    const q=heads.findIndex(h=>/^(?:数量|份数|张数|间夜数|房晚数|件数)(?:\([^()]+\))?$/.test(h));
    if(label<0||prices.length!==1)continue;
    const price=prices[0];
    for(const [i,row]of g.rows.entries()){
      if(!match(row[label],rate,categories))continue;
      const title=g.name+' 第 '+(i+2)+' 行 '+rate.name;
      const value=fen(row[price]),num=Number(row[q]);
      if(!proof(heads,row,price,label,rate,q)||value==null||value<0||q>=0&&(!Number.isFinite(num)||num<=0)){
        unknown=true;continue;
      }
      const average=(num>1||q<0)&&row.some(v=>/均价|平均单价|平均每|按平均|综合单价|均摊|单价不一/.test(normalize(v)));
      if(average){
        averaged=true;
        notes.push('待核实 · '+title+'不超过 '+fmt(rate.value)+'，此行只有均价 '+fmt(value)+'，请分行核对每一笔。');
        if(value<=rate.value)continue;
      }
      matched=true;
      const delta=value-rate.value,excess=delta*num;
      const valueText=title+(average?'均价 ':' ')+fmt(value)+'，'+rate.source+'上限 '+fmt(rate.value);
      const total=Number.isSafeInteger(num)&&num>1&&Number.isSafeInteger(excess)?
        '，按本行数量 '+num+' 计算共超出 '+fmt(excess):'';
      checks.push({label:valueText,ok:delta<=0,detail:delta>0?valueText+'，'+(average?'平均':rate.per)+'超出 '+fmt(delta)+total+'。请调整单价。':''});
    }
  }
  if(!matched&&!averaged||unknown)notes.push('待核实 · '+rate.name+'不超过 '+fmt(rate.value)+'（'+rate.source+'）'+
    (matched?'尚有部分明细未核对':'尚未核对')+'。'+(rate.item?'请在对应费用行列明单价'+(rate.unit?'和单位“'+rate.unit+'”':''):'请注明是哪个项目的单价')+'，合计不能证明每笔单价符合要求。');
  return {notes,checks};
}
module.exports={parse,inspect};