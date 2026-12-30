'use strict';
// Keep a separate, sourced constraint for each subject. Never use a model's
// own cost estimates to loosen a user limit. Chinese units are parsed as words.
const categories=[
 ['餐费',/餐饮|早餐|午餐|晚餐|餐食|餐费|吃喝|餐点|饮食|午饭|晚饭|餐券|饮料|水果|小吃|零食|茶歇|饮水|矿泉水|餐钱|聚餐|盒饭|用餐|饭费/],
 ['交通',/交通|出行|包车|大巴|车费|车租|油费|车票|路费|停车|打车/],
 ['住宿',/住宿|房费|酒店/],['场地',/场地|门票|场租/],['物料',/物料|道具|器材|物资/],
 ['保险',/保险|保费/],['奖品',/奖品|礼物|礼品/],['备用',/预备|备用|机动|应急/]
];
const cost=/预算|经费|总(?:金额|花费|用费|费用|支出|额|开支|价|成本)|上限|金额|费用|花费|开销|开支|支出|成本|限额|控制在/;
const bound=/上限|限额|不得超|不能超|不许超|不应超|不可超|不要超|不超|严禁超|最多|至多|不能高于|不高于|不得高于|控制在|≤|<=|小于等于|以内|之内|以下|封顶|不能多于|不得多于|别超/;
const model=/(?:AI|接口|调用|模型|推理|Token|DeepSeek|Harness|Codex|OpenCode|千问|API)\s*(?:的|总|使用|调用|额外|本次|项目|推理|模型|费用|消耗|花费|金额|费|成本|预算|开支|额度|余额|最多|上限|不超过|限额)/i;
const unit=/人均|每人|每位|单人|每组|每份|单价|每次|每桌|单项/;
const normal=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'').replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1').replace(/人民币|RMB|CNY|¥/ig,'');
const patterns=/\d+(?:\.\d+)?(?:万|千|[wWkK])?|[零一二两三四五六七八九十百千万]+/g;
function yuan(input){
  if(/^\d+(?:\.\d{1,2})?[万千]?$/.test(input)){
    const x=parseFloat(input);
    const v=Math.round(x*100)*(input.endsWith('万')?10000:input.endsWith('千')?1000:1);
    return Number.isSafeInteger(v)?v:null;
  }
  if(!/^[零一二两三四五六七八九十百千万]+$/.test(input))return null;
  let total=0,piece=0,digit=0;
  for(const ch of input.replaceAll('两','二')){
    const val='零一二三四五六七八九'.indexOf(ch);
    if(val>=0){digit=digit*10+val;continue;}
    if(ch==='万'){total+=(piece+digit||1)*10000;piece=digit=0;}
    else{piece+=(digit||1)*({十:10,百:100,千:1000}[ch]);digit=0;}
  }
  if(/[万千百][一二两三四五六七八九]$/.test(input))return null;
  const n=(total+piece+digit)*100;
  return Number.isSafeInteger(n)?n:null;
}
function entries(j){
  const out=[{text:j.brief,source:'原需求'},...require('./carry.cjs').chosen(j).map(t=>({text:t.text,source:'沿用条件'}))],changes=j.changes||[],replies=j.replies||[];
  for(let i=0;i<=changes.length;i++){
    if(i)out.push({text:changes[i-1].text,source:'变更 '+i});
    for(const r of replies.filter(r=>(r.afterChange||0)===i)){
      let text=r.answer;
      if(!text)continue;
      if(/^(?:约|最多|不超过|上限|控制在|人民币|¥)?[\d.,零一二两三四五六七八九十百千万wk]+元?(?:以内)?[。！]?$/.test(normal(text))&&cost.test(r.text||'')&&!model.test(r.text)){
        const cat=categories.find(([,rx])=>rx.test(r.text))?.[0];
        text=(cat||'总预算')+(bound.test(r.text)?'上限':'')+text;
      }
      out.push({text,source:'补充回答'});
    }
  }
  return out;
}
function rules(job){
  const parts={},soft={},unresolved={},records=[];
  for(const {text,source} of entries(job)){
    const clauses=normal(String(text||'').replace(/[\r\n]+/g,'。')).split(/[，,；;。！？!?\n]/);
    for(let n=0;n<clauses.length;n++){
      const clause=clauses[n];let last=0;
      for(const match of clause.matchAll(patterns)){
        const raw=match[0],pos=match.index,end=pos+raw.length;
        const left=clause.slice(last,pos),right=clause.slice(end);
        if(/^(?:个|位|组|人|名|天|次|轮|月|日|时|点|张|件|队|份|页|列|行|%|万名|分钟|[：:])/.test(right)){last=end;continue;}
        if(!/^\d/.test(raw)&&!/^(?:元|块|以内|以下|左右|封顶|$)/.test(right))continue;
        const scope=left.split(/(?:其中|另外|另有|并且)/).at(-1),suffix=right.match(/^(?:元|块)?(?:以内|之内|以下|封顶|左右|上下|为上限)?/)?.[0]||'';
        const qualified=scope+raw+suffix;
        last=end;
        if(/可以(?:提高|调整|增加)|能否|能不能|是否(?:可以|允许)/.test(scope)||model.test(scope)||unit.test(scope)||/每人|每份|\/人/.test(right.slice(0,4)))continue;
        const full=/总预算|总体|预算总额|经费总额|总经费|总额|总成本/.test(scope);
        const cat=!full&&categories.find(([,rx])=>rx.test(scope))?.[0];
        const hard=bound.test(qualified)||/^(?:严禁|不能|不得|不可|请勿|不要|不许)超/.test(clauses[n+1]||'');
        if(!cost.test(scope)&&!(hard&&/[元万千块wW]/.test(raw+suffix))&&!(cat&&/^元/.test(right)))continue;
        if(!cost.test(scope)&&!hard&&!cat)continue;
        if(!/[\d万千十百]/.test(raw)&&!/^元/.test(right))continue;
        if(/(?:版本|第|表格|核对|格式|方案|任务|项目编号|[.])$/.test(scope)||/^(?:[.]\d|[年岁]|[a-zA-Z])/.test(right))continue;
        const name=cat||'总额',value=yuan(raw);
        const row={name,value,hard,source,phrase:qualified.slice(-64)};
        records.push(row);
        if(value===null||/美元|港币|欧元|美金|日元/.test(right.slice(0,5))){
          if(hard||!cat)unresolved[name]=row;
        }else if(hard){
          if(!parts[name]||parts[name].value>=value||source!=='原需求'||/调整为|改为|更正|已确认|后续更正/.test(scope))parts[name]=row;
          delete unresolved[name];
        }else soft[name]=row;
      }
    }
  }
  return {total:parts['总额']||soft['总额'],parts:Object.values(parts).filter(x=>x.name!=='总额'),unknown:Object.values(unresolved),records};
}
function overview(j){
  const {total,parts,unknown}=rules(j);
  return [total,...parts].filter(Boolean).map(row=>({name:row.name,source:row.source,hard:row.hard,amount:row.value,
    text:(row.name==='总额'?'总预算':row.name)+(row.hard?'不超过':'约')+row.value/100+' 元'}))
    .concat(unknown.map(r=>({name:r.name,source:r.source,text:'待确认 '+r.phrase})));
}
function verifyLimits(j){
  const r=rules(j).unknown[0];
  if(r){
    const hint=r.source+'中的“'+r.phrase+'”金额不明确。请用人民币数字写清'+r.name+'，例如总预算不超过 10000 元。';
    throw Object.assign(Error(hint),{pause:hint});
  }
}
function itemsFor(sheets,tables,category){
  const categoryRule=categories.find(c=>c[0]===category)?.[1];
  const values=[];
  for(const s of sheets){
    const table=tables.find(t=>t.name===s.name);
    if(!table)continue;
    const label=table.headers.findIndex(h=>/项目|科目|名称|类别|分类|品名|费用项|开支内容|事项/.test(h));
    for(const [i,row] of table.rows.entries()){
      if(i===s.totalRow)continue;
      const title=label<0?row.find((v,k)=>k!==s.col&&v):row[label];
      if(categoryRule?.test(title||'')||categoryRule?.test(s.name)&&!categories.some(([,rx])=>rx.test(title||'')))
        values.push({name:table.name,line:i+2,amount:row[s.col]});
    }
  }
  return values;
}
module.exports={rules,entries,itemsFor,overview,verifyLimits};
