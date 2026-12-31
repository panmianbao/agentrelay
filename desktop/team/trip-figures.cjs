'use strict';
// Audit claims about the *same* cost base. Never treat a quoted meal price,
// one day's allowance, the model spending cap or an unpaid bill as the trip.
const {fen,numberText}=require('./amounts.cjs');
const print=n=>(n/100).toLocaleString('zh-CN',{maximumFractionDigits:2,useGrouping:false})+' 元';
// The currency sign may be the only unit. For a bare amount require a
// complete field; don't take the numeric prefix of “4 人” or “9:30”.
const money='([+-]?\\d+(?:\\.\\d{1,2})?万?)(?:元(?![每起元至到~%]|/(?:天|晚|顿|餐|日|间|次|张|单|小时))|(?=$|[。；;!！?？)\\n|、]|,(?!\\d)))';
const average=new RegExp('(人均|每人(?:平均)?(?:分摊|均摊|承担|摊到|平摊|合计|总计|费用|花费|支出|开销|需付|应付)|平均每人)(?:总共|费用合计|总费用|费用|花费|开销|支出|总计|合计|总额|分摊|为|约|大约|:|=|≈|是|共需|约为|为约|[（(]含预备金[）)]){0,4}'+money,'g');
const balance=new RegExp('((?:预算|经费|全队|资金)?(?:还剩余?|剩余|结余|尚余|剩下|余额|余款|富余|可结余)|预算余|余下|(?:预算)?超支|(?:超出|超过|超)预算|(?:预算)?缺口|差额超出|预算不足)(?:金额|资金|预算|还有|了|为|约|共|:|=|≈|是|约为){0,4}'+money,'g');
const other=/(?:餐费|餐饮|吃饭|午饭|早餐|午餐|晚餐|小吃|咖啡|美食|酒店|住宿|房费|车票|高铁|交通|往返|接驳|打车|机票|船票|门票|景点|餐馆|餐厅|每餐|每天|每日|一日|单日|每晚|预备金|备用金|尾款|已付|待付|未付|定金|余额宝|钱包|单次|儿童|孩子|小孩|成人|大人|模型|AI|接口|第二组|第一组)(?:的|费用|预算|合计|总计|约|是|平均|按|:|共|每顿|为|单价|花费|开销)*$/i;
const varied=/儿童价|成人价|儿童票|半价票|儿童半价|分摊不均|按比例分[摊配]|不同(?:人|比例|价格|分摊|票价)|不均摊|不平摊|各付各|分别承担|分开结算|[美港日欧澳加]元|美金|港币|英镑|USD|JPY|HKD|EUR|GBP|多种币种|外币|[€£$]|方案(?:A|甲|一)[\s\S]*方案(?:B|乙|二)|备选方案|多套报价|两套报价/i;
const compact=s=>numberText(s)
  .replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?=,(?!\d))/g,m=>m.replaceAll(',',''))
  .replace(/[ \t]/g,'').replace(/(?:CNY|RMB)(?=[+-]?\d)/ig,'');
const mismatch=/(?:保留|预留|留出|未含|扣除|未计|不算|不含|不计入|不计|不包括)(?:了)?(?:预备金|备用金|应急金|机动金)/;
function verifyFigures(files,request,finance,scope,alternatives,check,note,grid){
  const all=[request,...files.map(f=>f.body)].map(compact);
  const contains=all.some(t=>/人均|每人|还剩|结余|余额|剩余|预算余|超支|超出预算|超预算|缺口|尚余|余款|不足/.test(t));
  const notice=new Set(),notify=s=>{if(!notice.has(s)){note(s);notice.add(s);}};
  // A request to label contingency costs does not create a second quote.
  // Keep the warning for priced, unclear or multiple alternatives.
  let wording=all[0],contingency=false;
  if(!alternatives&&grid&&/备选方案/.test(wording)){
    const options=all.slice(1).flatMap(t=>t.match(/备选[^\n。;|]*/g)||[]);
    // A single ledger may describe unpriced fallback routes in prose.
    // Verify the stated base case only; never extend that result to a reroute.
    const lines=all.slice(1).flatMap(t=>t.match(/备选[^\n|]*/g)||[]);
    const oneLedger=Number.isSafeInteger(finance?.sum)&&Number.isSafeInteger(finance?.limit)&&
      all.slice(1).some(t=>/费用合计/.test(t)&&/全程人均/.test(t)&&/预算余额/.test(t))&&
      lines.length>0&&lines.every(v=>/^备选[:(]/.test(v)&&
        /免费|不加门票|已计入|沿用原额度|计入市内交通|不另收费/.test(v)&&
        !/[\d零一二两三四五六七八九十百千万]+(?:\.\d+)?元|另计|另付|加价|报价|自费|差价|需补|额外收费|方案[AB甲乙一二]|备选.*备选|(?:费用|合计|人均|余额|总计)\d/i.test(v));
    if(oneLedger||options.some(v=>/^备选\(免费\)/.test(v))&&options.every(v=>
      /^备选(?:\(免费\)|不增加门票费)/.test(v)&&!/(?:\d+(?:\.\d+)?元|另计|另付|加价|报价|自费|方案[AB甲乙一二]|备选.*备选)/i.test(v))){
      wording=wording.replace(/备选方案(?:要|请|需|应)?(?:分清|标明|注明|说明|写明|标注)是否(?:计价|收费|另计|计费)(?=[,。;！!？?\n]|$)/g,'');
      contingency=oneLedger&&wording!==all[0]&&lines.some(v=>/停航|改乘|改道|费用有变|不计船费|再用预备金/.test(v));
    }
  }
  if(alternatives||varied.test(wording)||all.slice(1).some(t=>varied.test(t))){
    if(contains)notify('待核对人均与余额。涉及不同报价、币种或分摊方式，请先确认采用哪份合计、哪些人分摊、是否含预备金。');
    return;
  }
  if(contingency)notify('人均与余额按原行程明细复算。若改走备选路线，请按实际交通和活动重新计算。');
  require('./trip-costs.cjs').verifyDaily(files.filter(f=>f.ext==='docx'||f.ext==='pptx'),request,finance,scope,grid,check,notify);
  if(!contains)return;
  const {sum,limit}=finance||{},count=scope.people;
  for(const f of files){
    const text=compact(f.body);
    for(const [pattern,per] of [[average,true],[balance,false]]){
      const hits=[...text.matchAll(pattern)];
      for(const m of hits){
        const [,kind,num]=m,at=m.index,before=text.slice(Math.max(0,at-50),at),after=text.slice(at+m[0].length,at+m[0].length+18);
        const context=before.split(/[,;。，；\n|]/),local=context.at(-1);
        const qualifier=/,\s*$/.test(before)?context.at(-2)||'':'';
        if(mismatch.test(local)||mismatch.test(qualifier)&&!/(?:每日|每天|当天|单日|当日|各天)小计/.test(qualifier)||
           /^\(?(?:不含|未含|不计|扣除)(?:预备金|备用金)/.test(after)){
          notify(f.name+' 有不含预备金的另一种口径，请自行确认人均和余额。');continue;
        }
        if(other.test(local)||/(?:未|不|禁止|不能|若|假设|如果|不要|建议|最多|上限|不能够|尽量|比如|例如|可能|至少|避免|预防|防止|假如|不许|预计最多|若有|如有|当|万一|少于|高于|低于|若发生|起码|不应|争取|一旦|不含)$/.test(local)||
           /^(?:[以之]内|以下|以上|起步|为例|的?餐标|[以内]?\/[天日餐晚]|[\/每]人[天日]|每[天日]|[到至~-]\d|时再)/.test(after))continue;
        const value=fen(num);
        if(!Number.isSafeInteger(value)||!Number.isSafeInteger(sum)||sum<0||
            (per?!(Number.isSafeInteger(count)&&count>0):!Number.isSafeInteger(limit))){
          notify(f.name+' 的'+(per?'人均金额':'预算余额')+'待核对。请确认全队人数、费用合计及总预算。');continue;
        }
        const excess=/超|不足|缺口/.test(kind);
        const expected=per?Math.round(sum/count):limit-sum;
        const signed=excess?-value:value;
        // Rounded whole yuan and tenths are legitimate when splitting cents.
        const digits=num.split('.')[1]?.length||0;
        const quantum=10**(2-digits);
        const rounded=per?Math.round(sum/(quantum*count))*quantum:expected;
        const valid=(signed===expected||signed===rounded)&&!(excess&&value<0);
        const metric=per?'人均费用':expected<0?'预算超支':'预算余额';
        const calculation=per?'费用合计 '+print(sum)+' ÷ '+count+' 人':'总预算 '+print(limit)+' 减去费用合计 '+print(sum);
        check(f.name+' · '+metric+' '+print(Math.abs(expected)),valid,
          f.name+' 写了“'+kind+print(value)+'”。按'+calculation+'，应为'+metric+' '+print(Math.abs(expected))+'，请更正金额和方向');
      }
    }
  }
}
module.exports={verifyFigures};
