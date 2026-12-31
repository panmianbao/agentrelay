'use strict';
// Keep a separate, sourced constraint for each subject. Never use a model's
// own cost estimates to loosen a user limit. Chinese units are parsed as words.
const scopes=require('./budget-scope.cjs');
const prices=require('./price-rules.cjs');
const categories=[
 ['餐费',/餐饮|早餐|午餐|晚餐|餐食|餐费|吃喝|餐点|饮食|午饭|晚饭|餐券|饮料|水果|小吃|零食|茶歇|饮水|矿泉水|餐钱|聚餐|盒饭|用餐|饭费/],
 ['交通',/交通|出行|包车|大巴|车费|车租|油费|车票|路费|停车|打车|公交|高铁|地铁|车资|租车/],
 ['住宿',/住宿|房费|酒店/],['场地',/场地|门票|场租/],['物料',/物料|道具|器材|物资/],
 ['保险',/保险|保费/],['奖品',/奖品|礼物|礼品/],['备用',/预备|备用|机动|应急/]
];
const cost=/预算|经费|总(?:金额|花费|用费|费用|支出|额|开支|价|成本)|上限|金额|费用|花费|开销|开支|支出|成本|限额|控制在/;
const bound=/上限|限额|最高(?!价为|价格为|峰|气温)|不得超|不能超|不许超|不应超|不可超|不要超|不超|严禁超|最多|至多|不能高于|不高于|不得高于|控制在|≤|<=|小于等于|以内|之内|以下|封顶|不能多于|不得多于|别超/;
const model=/(?:AI|接口|调用|模型|推理|Token|DeepSeek|Harness|Codex|OpenCode|千问|API)\s*(?:的|总|使用|服务费|调用|额外|本次|项目|推理|模型|费用|消耗|花费|金额|费|成本|预算|开支|额度|余额|最多|上限|不超过|限额)/i;
const unit=/人均|每人|每位|单人|每组|每份|单价|每次|每桌|单项/;
const normal=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'').replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1').replace(/人民币|RMB|CNY|¥/ig,'');
// A composite amount must be consumed in one token. Never fall back to
// the first digit group of an incomplete shorthand such as "1万5".
const patterns=/\d+(?:\.\d+)?(?:[万千百十](?:\d+[千百十])*\d*|[wWkK])?|[零一二两三四五六七八九十百千万]+/g;
function yuan(input){
  if(/^\d+[万千百十]\d/.test(input)){
    const match=/^(\d+)(万|千|百|十)(.*)$/.exec(input);
    const scale={万:10000,千:1000,百:100,十:10};
    let last=scale[match[2]],total=Number(match[1])*last;
    for(const part of match[3].matchAll(/(\d+)([千百十]?)/g)){
      const factor=scale[part[2]]||1;
      if(factor>=last||Number(part[1])*factor>=last)return null;
      if(factor===1&&part[1].length!==String(last).length-1)return null;
      total+=Number(part[1])*factor;last=factor;
    }
    return Number.isSafeInteger(total*100)?total*100:null;
  }
  if(/^\d+(?:\.\d{1,2})?[万千]?$/.test(input)){
    const [w,f='']=input.replace(/[万千]$/,'').split('.');
    const v=(Number(w)*100+Number(f.padEnd(2,'0')))*(input.endsWith('万')?10000:input.endsWith('千')?1000:1);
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
const replaceAmount=/(?:改成|改为|改到|调整为|调整至|替换为|更正为|改至|降至|上调到|下调到|提高至|修改为|变更为|(?:增(?:加)?|加|追加|提高|提升|上调|下调|调低|调高|降(?:低)?|减(?:少)?|削减|调|改)(?:到|至|为))/;
const deltaRe=/(追加|增加|增补|新增|再加|再增|多加|加上|补充|提高|调高|上调|加|降低|减少|减去|削减|下调|调低|扣除|减|[+−-])(?:了|的|共|约|为|总|额外|预算|经费|费用|金额|总额|上限|:|=)*$/;
const uncertainAction=/建议|暂估|大概|假如|如果|可否|能否|能不能|是否|考虑|可能|不增加|不加|不减|不追加|不提高|不降|不能(?!超)|不要|不再|不想|不用|不能再|不许|暂不|暂时不|无需|不要再|不允许|避免|别再|别把|不要把|能否把|可以再?|希望能/;
const foreign=/美元|港币|港元|欧元|美金|美刀|日元|日圆|台币|新台币|澳元|加元|英镑|韩元|泰铢|[$€£₩]|(?:USD|EUR|GBP|JPY|HKD|CAD|AUD|TWD|KRW|THB)/i;
const moneyText=v=>(v/100).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
const labelFor=name=>name==='总额'?'总预算':name+'预算';
const nonMoney=/^(?:个|位|组|人(?!民币)|名|天|次|轮|月|日(?!元)|时|点|张|件|队|份|页|列|行|%|分钟|字|词|项|条|段|章|部|款式|家|场|辆|小时|秒|周|岁|年|公里|米|台|号|席|桌|张|[：:])/;
const identifier=/(?:电话|手机|联系方式|联系号码|编号|序号|单号|日期|截止时间|日期时间|版本号|邮编|工号|页码|号码|预算单号|身份证)(?:号码|为|是|上限|最多|不超过|[:=])*$/;
function subject(scope){
  const matches=categories.filter(([,rx])=>rx.test(scope)).map(([name])=>name);
  // A named group is a subtotal. Keep unrelated items out and count any
  // row matching two names just once. The order of the names is immaterial.
  if(matches.length>1&&/(?:合计|共计|总计|一共|共用|总(?:金额|花费|费用|支出|成本|预算|开销|额)|加起来|加在一起|合起来|合并)/.test(scope)&&
     !/(?:全场|整场|全程|总体|整体|活动总|总预算含|含有|包括|包含|涵盖|含交通|含餐饮)/.test(scope))return matches.join('＋');
  if(/总预算|总体|预算总额|经费总额|总经费|总额|总成本|活动总费用|整场|全场/.test(scope))return '总额';
  return matches[0]||'总额';
}
function entries(j){
  const seenChanges=new Set();
  const out=[{text:j.brief,source:'原需求'},...require('./carry.cjs').chosen(j).map(t=>({text:t.text,source:'沿用条件'}))],changes=j.changes||[],replies=j.replies||[];
  for(let i=0;i<=changes.length;i++){
    if(i){
      const change=changes[i-1];
      if(change.id==null||!seenChanges.has(change.id))out.push({text:change.text,source:'变更 '+i});
      if(change.id!=null)seenChanges.add(change.id);
    }
    for(const r of replies.filter(r=>(r.afterChange||0)===i)){
      let text=r.answer;
      if(!text)continue;
      if(/^(?:约|最多|不超过|上限|控制在|人民币|¥)?[\d.,零一二两三四五六七八九十百千万wk]+元?(?:以内)?[。！]?$/.test(normal(text))&&cost.test(r.text||'')&&!model.test(r.text)){
        const target=r.text.match(/^请确认(.{2,24}?)预算。/u)?.[1];
        const name=r.text.startsWith('请确认总预算')?'总额':target||subject(r.text);
        text=(name==='总额'?'总预算':name+(name.includes('＋')?'合计':''))+(bound.test(r.text)?'上限':'')+text;
      }
      if(r.text?.startsWith('请确认这笔限额。')){
        const hint=scopes.named(normal(r.text.match(/“([^”]+)”/)?.[1]||'').replace(/[\d.]+元?$/,''),subject);
        if(hint)text=text.replace(/^(?:仅此项|只限此项|这一项|这项|此项)[,，\s]*(?=改为|调整为|改成|增加|减少|最多|上限|封顶|不超过)/,hint);
      }
      out.push({text,source:'补充回答'});
    }
  }
  return out;
}
// Only carry a subject across a directly adjacent money adjustment.
// "住宿上限 500 元再加 100" belongs to accommodation, not to the team.
const adjustment=/^(?:元|块钱?|圆)?(?:现(?:在)?|后(?:来)?|已|又|再|直接|然后|并|最终|最后|现已)*(?:(?:增(?:加)?|加|追加|提高|提升|上调|下调|调低|调高|降(?:低)?|减(?:少)?|削减|调整?|改|修改|变更|更正|替换|涨|跌)(?:到|至|为|成)|(?:追加|增加|增补|新增|再加|再增|多加|加上|补充|提高|调高|上调|加|降低|减少|减去|削减|下调|调低|扣除|减)(?:了|约|共|额外|:|=)*)$/;
// “印刷费从 300 元降到 200 元” is one edit. The reference amount
// should neither create a new total nor overwrite the last confirmed cap.
// Leave relative changes (“减少 100”) and different units untouched.
const transition=new RegExp('(?:从|由)(?:'+patterns.source+')(?:元|块钱?|圆)?(?=(?:调整|下调|上调|调高|调低|提高|提升|增(?:加)?|改|修改|调|减(?:少)?|降(?:低)?|削减|替换|更正|变更|加)(?:为|成|到|至)(?:'+patterns.source+'))','g');
function rules(job,{historical=false,previous=false,revision10=false,frozen=false}={}){
  const scoped=!historical&&!previous;
  const parts=Object.create(null),soft=Object.create(null),unresolved=Object.create(null),records=[];
  // Replay only the immutable user inputs. No previous calculated balance is fed back.
  const personal=new Set();
  for(const {text,source} of entries(job)){
    const flat=normal(String(text||'').replace(/((?:[一二三四五六七八九十两\d]+个?人|全家|全队|全程|大家)\s*(?:总共|共计|合计|一共|总计))(?=\s*\d+(?:\.\d+)?(?:万|千)?元)/g,'$1总预算').replace(/[\r\n]+/g,'。'));
    const clauses=flat.split(/[，,；;。！？!?\n]/);
    const separators=flat.match(/[，,；;。！？!?\n]/g)||[];
    let anchor;
    for(let n=0;n<clauses.length;n++){
      const clause=scoped&&!revision10&&!frozen?clauses[n].replace(transition,''):clauses[n];
      let last=0,moneyEnd=0;
      for(const match of clause.matchAll(patterns)){
        const raw=match[0],pos=match.index,end=pos+raw.length;
        const left=clause.slice(last,pos),right=clause.slice(end);
        if(nonMoney.test(right)||identifier.test(left)||
           /^\d{8,}$/.test(raw)&&!/^(?:元|块)/.test(right)||
           /^\d{4}$/.test(raw)&&/^[-/.]\d{1,2}[-/.]\d{1,2}/.test(right)){
          last=end;continue;
        }
        if(!/^\d/.test(raw)&&!/^(?:元|块|以内|以下|左右|封顶|$)/.test(right)&&
          (historical||!adjustment.test(right.split(patterns,1)[0])))continue;
        const linked=!historical&&anchor&&adjustment.test(left)&&(
          n===anchor.n&&last===anchor.end||
          n===anchor.n+1&&!last&&/^(?:元|块)?$/.test(clauses[anchor.n].slice(anchor.end)));
        const prior=linked?anchor:null;
        last=end;
        // An adjacent correction to a service fee, payment or unit price
        // cannot refer back to an earlier project-wide hard limit.
        if(!historical)anchor={n,end,excluded:true};
        if(prior?.excluded)continue;
        const scope=prior?labelFor(prior.name)+left.replace(/^(?:元|块钱?|圆)/,''):left.split(/(?:其中|另外|另有|并且)/).at(-1);
        const suffix=right.match(/^(?:元|块)?(?:以内|之内|以下|封顶|左右|上下|为上限)?/)?.[0]||'';
        const qualified=scope+raw+suffix;
        if(/已付|实付|已缴|已支付|已花|已支出|已用|待付|尚欠|未付|剩余|余额|已开销|计划开销|计划支出|计划花费|预计开销|预计支出|实际花费|实际支出/.test(scope)&&!/(?:全队|整体|总预算|预算上限)/.test(scope))continue;
        const before=clause.slice(Math.max(moneyEnd,pos-90),pos);
        const previousClause=!moneyEnd&&separators[n-1]===','?clauses[n-1]:'';
        const price=scoped&&!revision10&&(prior?.price||prices.parse({before,right,previous:previousClause,bounded:bound.test(qualified),subject}));
        if(!price&&!historical&&/(?:房价|每间|每晚|每房|每床|单价|票价|每张|每件|每瓶|每公里)/.test(scope)&&
            !/(?:总预算|预算总额|总费用|总额|总经费)/.test(scope))continue;
        if(model.test(scope)||/(?:能否|能不能|是否(?:可以|允许))/.test(scope))continue;
        const local=scoped&&!price&&!prior&&!model.test(scope)&&(bound.test(qualified)||cost.test(scope)||deltaRe.test(scope)||replaceAmount.test(scope));
        const context=local?scopes.resolve({scope,before,previous:previousClause,subject,legacy:revision10,frozen,hasTotal:!!(parts['总额']||soft['总额'])}):null;
        let name=price?.name||prior?.name||context?.name||subject(scope);
        const phrase=((context?.context?context.context+'，':'')+(context?.ambiguous?clause.slice(Math.max(moneyEnd,pos-64),pos)+raw+suffix:qualified)+(foreign.test(right.slice(0,5))?right.slice(0,4):'')).slice(-64);
        const pending=context?.ambiguous&&yuan(raw)!=null;
        if(pending)name=scopes.answer(job,{phrase,value:yuan(raw),legacy:revision10,suggest:context.suggest},subject)||name;
        const cat=name!=='总额';
        const prev=parts[name]||soft[name],unresolvedBefore=unresolved[name];
        const explicit=replaceAmount.test(scope)||!historical&&(!!prior||cost.test(scope))&&/(?:调整到|(?:涨|跌)(?:到|至))$/.test(scope);
        const action=scope.replace(/(?:美元|港币|欧元|美金|日元|英镑|USD|JPY|EUR|GBP|HKD|[$€£])$/i,'');
        const verb=explicit?null:deltaRe.exec(action)?.[1];
        const standalone=!!verb&&(!/^[+−-]$/.test(verb)||pos===scope.length&&!!prev)&&/^(?:请|再|另外|额外|还|要|继续|帮我|把|再帮我|现在|共|多)*(?:追加|增加|增补|新增|再加|再增|多加|加上|提高|调高|上调|加|降低|减少|减去|削减|下调|调低|扣除|减|[+−-])(?:了|约|共|:|=)*$/.test(action);
        if((verb||explicit)&&(uncertainAction.test(scope)||prior?.uncertain))continue;
        if(/^(?:元|块)?(?:的)?(?:预算表格|预算表|个字|款式|份文件)/.test(right))continue;
        const replace=explicit&&!/约|尝试/.test(scope);
        const bare=(standalone||explicit&&/^(?:请|再|直接)?(?:改为|改到|改成|调整为|调整到|改至|增加到|增至|减少到|减至)$/.test(scope))&&
          ((/^(?:元|块|$)/.test(right)||foreign.test(right.slice(0,5))||foreign.test(scope))&&(!!prev||!!unresolvedBefore||source!=='原需求'||/元|块/.test(suffix)||standalone&&/追加|增加|减少/.test(scope)));
        const hard=bound.test(qualified)||/^(?:严禁|不能|不得|不可|请勿|不要|不许)超/.test(clauses[n+1]||'')||
          !!((replace||verb)&&(parts[name]||unresolvedBefore?.hard));
        if(!price&&!cost.test(scope)&&!bare&&!(cat&&verb&&prev)&&!(hard&&/[元万千块wW]/.test(raw+suffix))&&!(cat&&/^(?:元|块)/.test(right)))continue;
        if(!cost.test(scope)&&!hard&&!cat&&!bare)continue;
        if(!/[\d万千十百]/.test(raw)&&!/^元/.test(right))continue;
        const foreignMoney=foreign.test(scope)||foreign.test(right.slice(0,5));
        if(/(?:版本|第|表格|核对|格式|方案|任务|项目编号|[.])$/.test(scope)||/^(?:[.]\d|[年岁])/.test(right)||!foreignMoney&&/^[a-zA-Z]/.test(right))continue;
        const personalUnit=!price&&(/人均|每人|每位|单人|每组|每份|每桌/.test(scope)||/^(?:元|块)?(?:每人|每份|\/人|一人|人均)/.test(right));
        if(!price&&!personalUnit&&unit.test(scope)&&!pending)continue;
        const value=yuan(raw);
        moneyEnd=end;
        const row={name,value,hard,source,...(price?{price}:{}),phrase:scoped?phrase:(qualified+(foreignMoney?right.slice(0,4):'')).slice(-64)};
        if(personalUnit){
          personal.add(name);
          if(!verb&&!/还是|或者|或全|全队或|不确定/.test(clause))continue;
        }
        if(!verb&&!personalUnit)personal.delete(name);
        const unclearScope=personalUnit||verb&&personal.has(name)&&!/(总预算|全队|全程|整体|总额|合计)/.test(scope);
        if(pending&&name==='未明确分项'&&!foreignMoney){
          row.reason='需要确认金额适用于哪一项';row.askScope=true;
        }else if(unclearScope)row.reason='请区分人均和全队金额';
        else if(foreignMoney)row.reason='含有其他币种，不能直接和人民币相加';
        else if(verb){
          const direction=/减|降|扣|下调|调低|[-−]/.test(verb)?-1:1;
          if(!prev||unresolvedBefore)row.reason='没有可直接加减的原金额';
          else if(value==null||!Number.isSafeInteger(prev.value+direction*value)||prev.value+direction*value<0)row.reason='调整后的金额无法确定或低于零';
          else {
            row.previous=prev.value;
            row.delta=direction*value;
            row.value=prev.value+row.delta;
          }
        }else if(prev&&replace&&value!==null)row.previous=prev.value;
        records.push(row);
        anchor={n,end,name,price,uncertain:uncertainAction.test(scope)};
        if(row.reason||row.value===null){
          if(row.reason||hard||!cat)unresolved[name]=row;
        }else if(hard){
          if(!parts[name]||parts[name].value>=row.value||source!=='原需求'||replace||verb||/已确认|后续更正/.test(scope))parts[name]=row;
          delete unresolved[name];
        }else{
          soft[name]=row;
          if(!unresolvedBefore?.hard)delete unresolved[name];
        }
      }
    }
  }
  return {total:parts['总额']||soft['总额'],parts:Object.values(parts).filter(x=>x.name!=='总额'),unknown:Object.values(unresolved),records};
}
function describe(row){
  const name=row.price?row.name:labelFor(row.name);
  if(row.previous===undefined)return (row.name==='总额'?name:row.name)+(row.hard?'不超过':'约')+row.value/100+' 元';
  return name+(row.hard?'上限':'')+'原有 '+moneyText(row.previous)+'，'+
    (row.delta===undefined?'改为 ':((row.delta<0?'减少 ':'追加 ')+moneyText(Math.abs(row.delta))+'，现为 '))+moneyText(row.value);
}
function overview(j){
  const {total,parts,unknown}=rules(j);
  return [total,...parts].filter(row=>row&&!unknown.some(x=>x.name===row.name)).map(row=>({
    name:row.name,source:row.source,hard:row.hard,amount:row.value,text:describe(row),
    ...(row.price?{per:row.price.per}:{}),
    ...(row.previous===undefined?{}:{previous:row.previous,delta:row.delta})}))
    .concat(unknown.map(r=>({name:r.name,source:r.source,text:'待确认 '+r.phrase+(r.reason?'，'+r.reason:'')})));
}
function hint(r){
  if(r.askScope)return scopes.question(r);
  const label=labelFor(r.name);
  return '请确认'+label+'。'+r.source+'中的“'+r.phrase+'”金额不明确'+(r.reason?'，'+r.reason:'')+
    '。调整后全队的'+label+(r.hard?'上限':'')+'是多少人民币？请直接填写最终数字，例如 10000 元。';
}
function verifyLimits(j,{ask=false,preflight=false}={}){
  const r=rules(j).unknown[0];
  if(!r)return;
  if(preflight&&r.reason)return; // The run opens an answer card before any model call.
  if(ask){
    const questions=require('./questions.cjs');
    questions.ask(j,{text:hint(r),slot:0});
    questions.checkpoint(j);
  }
  const message=hint(r);
  throw Object.assign(Error(message),{pause:message});
}
function itemsFor(sheets,tables,category){
  const keys=category.split('＋');
  const wanted=categories.filter(([name])=>keys.includes(name));
  const local=keys.filter(scopes.isNarrow);
  const values=[];
  for(const s of sheets){
    const table=tables.find(t=>t.name===s.name);
    if(!table)continue;
    const label=table.headers.findIndex(h=>/项目|科目|名称|类别|分类|品名|费用项|开支内容|事项/.test(h));
    for(const [i,row] of table.rows.entries()){
      if(i===s.totalRow)continue;
      const title=label<0?row.find((v,k)=>k!==s.col&&v):row[label];
      const source=categories.some(([,rx])=>rx.test(title||''))?title:s.name;
      const matched=wanted.filter(([,rx])=>rx.test(source)).map(([key])=>key);
      for(const key of local)if(scopes.standalone(title,key,categories))matched.push(key);
      if(matched.length)values.push({name:table.name,line:i+2,amount:row[s.col],matched});
    }
  }
  return values;
}
function inspectPrice(part,grids,fen,fmt){
  return prices.inspect({...part.price,value:part.value,source:part.source},grids,categories,fen,fmt);
}
module.exports={rules,entries,itemsFor,overview,verifyLimits,inspectPrice};
