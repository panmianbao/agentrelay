'use strict';
// Shared by the composer and the local acceptance rules. Never start a call,
// change a request or read a file when interpreting the text.
const DeliveryIntent=(()=>{
  const categories={
    word:['Word','可打印网页','html','文档'],excel:['Excel','CSV 表格','csv','表格'],
    pdf:['PDF','可打印网页','html','打印稿'],ppt:['PPT','可打印网页','html','演示稿'],
    legacySlides:['旧版或含宏的 PPT','PowerPoint 演示文稿','pptx','演示稿']
  };
  const parser=typeof module!=='undefined'?require('./deliverables.js'):Deliverables;
  const list=s=>s.split(/[\n，,、；;]+/).map(x=>x.trim()).filter(Boolean);
  const unique=l=>[...new Set(l)];
  // Only parse the user's instructions. Text in attached files or a model answer
  // is never a spending instruction or a new deliverable.
  // A number limits calls only if both the subject and unit agree. Strip
  // the matched span before the legacy currency parser sees a bare number.
  const digits='零一二三四五六七八九';
  function roundNumber(raw){
    const s=raw.replace(/两/g,'二');
    if(/^\d{1,3}$/.test(s))return Number(s);
    if(!/^(?:一百(?:零?[一二三四五六七八九]|[一二]?十[一二三四五六七八九]?)?|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])$/.test(s))return NaN;
    const rest=s.replace(/^一百零?/,'');
    const [a,b]=rest.split('十');
    return (s.startsWith('一百')?100:0)+(b===undefined?(a?digits.indexOf(a):0):(a?digits.indexOf(a):1)*10+(b?digits.indexOf(b):0));
  }
  function roundTerms(input=''){
    const limits=[];
    let unknown=false;
    const scope='(?:AI|模型|调用AI|调用模型|项目|接口|API|Harness|DeepSeek|Codex|OpenCode|千问)';
    const action='(?:调用|工作|运行|执行|请求|对话|处理|使用|协作|消耗|进行|用|跑|做)';
    const bound='(?:最多|至多|上限|限制在|控制在|限于|限用|限|不得超过|不能超过|不要超过|不超过|不多于|不高于|只允许|只能|≤|<=)';
    const number='[+-]?[0-9零一二两三四五六七八九十百几.到至~～-]+';
    const subject=scope+'(?:的|本次|总共|合计|总|共)?'+action+'?(?:的)?(?:轮数|次数|轮次)?';
    const prefix='(?:'+subject+bound+'(?:为|是|设为|设置为|[:=])?'+action+'?|'+bound+action+'?'+scope+'(?:工作|调用)?|'+subject+'(?='+number+'(?:轮|次)(?:以内|之内|以下)))';
    const re=new RegExp('('+prefix+')('+number+')(轮|次)?(?:以内|之内|以下)?','gi');
    const text=String(input).normalize('NFKC').replace(/[^\S\n]/g,'').replace(re,(full,head,n,unit,pos,all)=>{
      const tail=all.slice(pos+full.length,pos+full.length+14);
      const labelled=/次数|轮数|轮次/.test(head);
      if(!unit&&!labelled)return full;
      if(/^(?:的)?(?:小?游戏|比赛|活动|抽奖|互动|面试|投票|竞赛|培训|问答游戏|演练|团建|分组)/.test(tail))return ' ';
      if(!unit&&/^(?:元|块|¥|人民币)/.test(tail))return full;
      const count=roundNumber(n);
      if(!Number.isInteger(count)||count<1||count>120)unknown=true;
      else limits.push(count);
      return /^项目/.test(head)?' ':'AI';
    });
    return {limits,unknown,text:text.replace(/AI(?:且|并且|并|同时|,)(?=费用|花费|成本|扣费|开销)/gi,'AI')};
  }
  function rounds(input){
    const {limits,unknown}=roundTerms(input);
    return {max:limits.length?Math.min(...limits):null,unknown};
  }
  const roundWarning='AI 轮数上限请用 1 到 120 的整数，例如“AI 最多 8 轮”。尚未发送。';
  function spending(input=''){
    const parts=roundTerms(input).text.replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1').split(/[。!?！？；;\n,]+/);
    let max=null,unknown=false;
    for(const raw of parts){
      const s=raw.replace(/\s/g,'');
      const scope=/(?:AI|模型|调用|推理|接口|API|余额|积分|token|Harness|DeepSeek|Codex|OpenCode|千问)/i;
      const no=/(?:不要|别|不允许|不得|禁止|不能|不准|无需|不想|避免|不)(?:使用|用|调用|产生|额外|再|任何|花费|消耗|扣除|走|启用|让|AI|模型|接口|付费的){0,9}(?:扣费|扣款|收费|花钱|额外费用|扣钱|付费|扣余额|扣积分|消耗余额|使用余额|用余额)|(?:仅|只|限)(?:用|允许|使用|选择|能用|可用|能使用)?免费(?:的)?(?:AI|模型|额度|工具|接口)|(?:AI|模型|调用)(?:必须|只用|只要|完全|需要|用)?免费/i;
      if(/(?:只用|仅用|用)?0元(?:AI|模型|接口)|(?:AI|模型|调用)(?:费|费用|预算)?(?:不得|不能|不许|不可|不要)?(?:超出|超过|高于)?0元/i.test(s)||no.test(s)&&(scope.test(s)||!/团建|活动|交通|公园|场地|门票|餐费|旅游|出行|住宿|游戏/.test(s))||/(?:别扣费|不要扣费|不扣费|不用付费模型|不使用付费模型)|^(?:免费|不花钱|只用免费|只要免费|免费模型|只用免费版)$/.test(s)){max=0;continue;}
      if(!scope.test(s))continue;
      const m=/(?:AI|模型|调用|推理|API|接口|token|Harness|DeepSeek|Codex|OpenCode|千问)(?:的|总|额外|本次|使用|调用|项目|合计|费用|费|用量|花费|成本|预算|金额|开销|最多|限额|上限|不超过|不能超过|控制在|不得超过|不能超过|限于|最多花|最多用|最多扣|是|为|设置|设|[:=≤]|人民币|¥){1,18}(\d+(?:\.\d+)?|零)(?![\d.万千wW])(?:元|块|人民币)?/i.exec(s);
      if(m&&/^(?:美(?:元|金|分)|英镑|欧元|港(?:元|币)|日(?:元|币)|韩元|新台币|台币|澳元|加元|分(?:钱)?|角(?:钱)?|毛(?:钱)?|(?:USD|GBP|EUR|JPY|HKD|TWD|CAD|AUD|KRW)\b|[$€£])/i.test(s.slice(m.index+m[0].length))){
        unknown=true;continue;
      }
      if(m&&/^(?:个?(?:字|行|项|条|人|组|份|token|小时|分钟|文件|表格|任务)|轮|次|页|天|秒)/i.test(s.slice(m.index+m[0].length)))continue;
      if(m&&/预算|费|成本|上限|最多|限额|控制在|不超过|不能超过|不得超过|花费|开销|金额|≤/.test(m[0])){
        if(m[1]==='零'||Number(m[1])===0)max=0;
        else if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(m[1]))unknown=true;
        else max=Math.min(max??Infinity,Math.round(Number(m[1])*100));
      }else if(/(?:AI|模型|调用|接口)(?:调用|总|的)?(?:费用|费|预算|成本)?(?:上限|最多|不超过|不得超过|限额|≤)/i.test(s))unknown=true;
    }
    return {max,unknown:unknown&&max!==0};
  }
  function feeGuard(input,feeFen){
    const rule=spending(input);
    if(rule.unknown)return {message:'没有读懂文字里的 AI 费用上限。请用数字和人民币元明确金额并核对设置，尚未发送。'};
    if(rule.max!=null&&(feeFen==null||feeFen>rule.max))return {...rule,message:'需求限制 AI 费用最多 '+rule.max/100+' 元，当前设置'+(feeFen==null?'未设上限':'为 '+feeFen/100+' 元')+'。请先核对，尚未发送。'};
    return null;
  }
  // Ranges are inclusive. Equal names or equal cell contents are not identities.
  function groupKey(f){
    const s=f.selection;
    return JSON.stringify([f.hash,f.name,s?.sheetIndex,s?.sheet,s?.total,[...(s?.columns||[])].sort((a,b)=>a-b),
      [...(f.allow||[])].sort(),[...(f.slots||[])].sort(),f.kind]);
  }
  function overlaps(items=[]){
    const groups=new Map();
    items.forEach((f,index)=>{
      if(!f.selection?.columns||!f.hash||f.revoked)return;
      const key=groupKey(f);
      if(!groups.has(key))groups.set(key,{key,index,name:f.name,sheet:f.selection.sheet,rows:new Set(),twice:new Set(),count:0});
      const g=groups.get(key);
      for(let n=f.selection.first;n<=f.selection.last;n++){
        if(g.rows.has(n))g.twice.add(n);
        g.rows.add(n);g.count++;
      }
    });
    return [...groups.values()].filter(g=>g.twice.size).map(g=>({...g,covered:g.rows.size,duplicates:g.twice.size,
      caption:g.name+(g.sheet?' · '+g.sheet:'')+' 覆盖 '+g.rows.size+' 行，其中 '+g.twice.size+' 行重复选择'}));
  }
  function office(brief='',names='',sources=[]){
    const required=list(names),groups=new Set(),manual=new Set(),named=new Map(),counts=new Map();
    function note(key,stem,n){
      groups.add(key);
      const suffix=categories[key][2];
      counts.set(key,Math.max(counts.get(key)||1,n));
      if(stem)named.set(key,unique([...(named.get(key)||[]),stem+'.'+suffix]));
      return suffix;
    }
    // Explicit fields contain literal names. Never treat their stems as prose.
    const parsed=parser.parse(brief,sources);
    const converted=required.length?required.map(name=>name.replace(/\.(docm?|xlsm?|pptm?)$/i,(end,ext)=>{
      const key=parser.unsupported[ext.toLowerCase()];
      manual.add(key);return '.'+note(key,'',1);
    })):parser.summarize(parsed.entries).names;
    const edits=[];
    for(const t of parsed.entries){
      if(!t.kind)continue;
      const suffix=note(t.kind,t.name?.slice(0,t.at-t.start),t.count);
      edits.push([t.at,t.end,t.mode==='suffix'?'.'+suffix:categories[t.kind][1]]);
    }
    let nextBrief=brief;
    for(const [start,end,replacement] of edits.reverse())nextBrief=nextBrief.slice(0,start)+replacement+nextBrief.slice(end);
    const choices=Array.from(groups,key=>{
      const [label,desc,suffix,stem]=categories[key];
      return {label,desc,suffix,stem,key};
    });
    for(const {key,suffix,stem} of choices){
      if(manual.has(key))continue;
      const files=named.get(key)||[];
      if(!files.length&&required.some(v=>v.toLowerCase().endsWith('.'+suffix)))continue;
      for(let n=files.length;n<counts.get(key);n++)files.push(stem+(n?n+1:'')+'.'+suffix);
      for(const file of files)if(!converted.includes(file))converted.push(file);
    }
    return {choices,nextBrief,nextNames:choices.length?unique(converted).join('，'):names};
  }
  // Store only the original file types and the selected alternatives. Deleted
  // draft text and attachment paths must not be kept or sent to providers.
  function substitutions(keys=[]){
    if(!Array.isArray(keys)||keys.length>4||keys.some(key=>!['word','excel','ppt','legacySlides'].includes(key)))throw Error('请重新确认替代格式。');
    return unique(keys).map(key=>{
      const [,desc,suffix]=categories[key];
      const original={word:'旧版 Word（.doc 或 .docm）',excel:'旧版 Excel（.xls 或 .xlsm）',ppt:'可编辑演示文稿（PPT/PPTX）',legacySlides:'旧版或含宏的 PPT（.ppt 或 .pptm）'}[key];
      return {key,original,desc,suffix,text:'原要求为'+original+'，已选择改用'+desc+'（.'+suffix+'），不生成原格式。'};
    });
  }
  const outputs=parser.outputs;
  const countNames=(names,t)=>names.filter(n=>n.toLowerCase().endsWith('.'+t)).length;
  function pageTarget(text){
    const t=String(text||'').normalize('NFKC').replace(/[ \t]/g,'');
    const matches=[...t.matchAll(/(?:PPTX?|PowerPoint|幻灯片|演示(?:文)?稿)([^，。；,;\n\d]{0,11})(\d{1,2})页(?!以内|左右|以下|以上|内|起|[到至~-]\d)|(?:^|[^\d])([^，。；,;\n\d]{0,9})(\d{1,2})页的?(?:PPTX?|PowerPoint|幻灯片|演示(?:文)?稿)/gi)];
    const last=matches.at(-1);
    if(!last||/至少|至多|不超|最多|不少|第|大约|不必|不要|原有|参考|已有|读取|约|可达/.test(last[1]||last[3]||''))return;
    return {pages:Number(last[2]||last[4]),exact:/严格|恰好|刚好|必须|固定|正好|精确|限定为|只能是/.test(last[0])};
  }
  const quickFormats={docx:'Word',pptx:'PPT',xlsx:'Excel',pdf:'PDF',html:'HTML'};
  function additions(values=[]){
    if(!Array.isArray(values)||values.length>Object.keys(quickFormats).length||
       values.some(v=>typeof v!=='string'||!Object.hasOwn(quickFormats,v)))throw Error('请重新选择交付格式。');
    return unique(values);
  }
  // An edit changes the minimum for that type, not the list of named
  // deliverables. Never infer a count for an unknown or removed format.
  function countEdits(value={}){
    if(!value||typeof value!=='object'||Array.isArray(value)||
       ![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('请重新确认交付份数。');
    const out={};
    for(const [type,n] of Object.entries(value)){
      if(!Object.hasOwn(formats,type)||!Number.isInteger(n)||n<1||n>12)throw Error('每种成品请填写 1 到 12 的整数份数。');
      out[type]=n;
    }
    return out;
  }
  function selected(auto,ignored,extra,edits){
    const result=adjusted(auto,ignored);
    result.types=unique([...result.types,...additions(extra)]);
    for(const [type,n] of Object.entries(countEdits(edits))){
      if(!result.types.includes(type))continue;
      const count=Math.max(n,countNames(result.names,type));
      if(count===1)delete result.counts[type];else result.counts[type]=count;
    }
    return result;
  }
  function editable(auto,manual,extra,edits){
    const pinned=additions(extra),raw=selected(auto,[],pinned);
    const rows=items(raw,manual),names=rows.filter(x=>x.key.startsWith('name:')).map(x=>x.label);
    return rows.filter(r=>!r.fixed).map(r=>{
      if(!r.key.startsWith('type:'))return r;
      const type=r.key.slice(5),locked=pinned.includes(type);
      if(!Object.hasOwn(formats,type)||countNames(names,type))return {...r,locked};
      return {...r,type,locked,label:r.label.replace(/ × \d+$/,''),quantity:edits?.[type]??r.quantity,initial:r.quantity};
    });
  }
  function verifyCounts(spec,value,manual=''){
    const active=countEdits(value);
    if(!Object.keys(active).length)return;
    for(const type of Object.keys(active)){
      if(!spec.types.includes(type)||countNames(spec.names,type)||countNames(list(manual),type))
        throw Error('文件名或格式已变化，请重新确认交付份数。');
    }
    if(items(spec,manual).reduce((total,row)=>total+row.quantity,0)>12)throw Error('每次最多交付 12 份文件，请减少份数。');
  }
  function correctionAllowed(changes=[]){
    // A later explicit change to the deliverables takes precedence.
    return changes.every(({text})=>{
      const parsed=parser.parse(text);
      return !parsed.entries.length&&!parsed.drops.size&&!parsed.dropNames.size&&!parser.textOnly(text);
    });
  }
  const itemType=k=>k.startsWith('type:')?k.slice(5):k.split('.').at(-1).toLowerCase();
  function choices(raw,manual,ignored,formats,edits){
    const fixed=list(manual||''),current=items(selected(raw,ignored,formats,edits),manual);
    const rows=Object.entries(quickFormats).map(([type,label])=>{
      const matches=current.filter(r=>itemType(r.key)===type);
      return {type,label,locked:countNames(fixed,type)>0,count:matches.reduce((n,x)=>n+x.quantity,0)};
    });
    return {current,rows};
  }
  function toggle(raw,manual,ignored=[],formats=[],type,on){
    if(!Object.hasOwn(quickFormats,type)||countNames(list(manual||''),type))return {ignored,formats};
    const inferred=items(raw,manual).filter(r=>!r.fixed).map(r=>r.key);
    const group=inferred.filter(k=>itemType(k)===type);
    const pinned=additions(formats).filter(t=>t!==type);
    const optOut=ignored.filter(k=>inferred.includes(k)&&!group.includes(k));
    if(!on)optOut.push(...group);
    else if(!group.length)pinned.push(type);
    return {ignored:unique(optOut),formats:pinned};
  }
  function adjusted(auto,ignored=[]){
    if(!Array.isArray(ignored)||ignored.length>48||ignored.some(x=>typeof x!=='string'||x.length>130))throw Error('交付设置有变化，请重新确认。');
    const names=auto.names.filter(n=>!ignored.includes('name:'+n));
    const types=[],counts={};
    for(const t of auto.types){
      const before=countNames(auto.names,t),remaining=countNames(names,t);
      const extra=ignored.includes('type:'+t)?0:Math.max(0,(auto.counts?.[t]||1)-before);
      const n=remaining+extra;
      if(n)types.push(t);
      if(n>1)counts[t]=n;
    }
    return {names,types,counts};
  }
  const formats={pptx:'可编辑 PowerPoint 演示文稿',docx:'Word 文档',xlsx:'Excel 表格',pdf:'PDF 文件',html:'网页',md:'Markdown 文档',csv:'CSV 表格',tsv:'TSV 表格',json:'JSON 文件'};
  function outstanding(auto,names){
    return auto.types.flatMap(t=>{
      const n=(auto.counts?.[t]||1)-countNames(names,t);
      if(n<1)return [];
      const suffix=t.toUpperCase();
      const label=formats[t]?.includes(suffix)?formats[t]:(formats[t]||'文件')+'（'+suffix+'）';
      return [{key:'type:'+t,label:label+(n>1?' × '+n:''),quantity:n}];
    });
  }
  function items(auto,manual=''){
    const fixed=list(manual),names=fixed.length?fixed:auto.names;
    return [...names.map(n=>({key:'name:'+n,label:n,quantity:1,fixed:!!fixed.length})),...outstanding(auto,names)];
  }
  function inferred(text,manual='',sources=[]){
    return items(outputs(text,sources),manual).filter(v=>!v.fixed).map(({key,label})=>({key,label}));
  }
  // A correction concerns the named file or format. A change to dates or
  // money must not silently clear unrelated files from the checklist.
  function restrict(text){
    // A nearby format is not sufficient. In “PPT 保留，只要改预算” the
    // second clause limits the edit, not the set of files.
    return text.split(/[，,。；;\n!！]/).some(clause=>{
      const match=/^\s*(?:请|这次|现在|最后|最终|文件|成品|交付物|交付要求|需要|我|其余不变|改成|改为)*\s*(?:只|仅)(?:交付?|保留|留|要|需要?|给我?|输出|提交|提供|生成|做)(?!求|有|写明|包括|包含|列出|检查|改动|修改|调整|删|撤|取消)/.exec(clause);
      return !!match&&parser.parse(clause).entries.length>0;
    });
  }
  // Bind unformatted titles back to their declared format. A user may
  // cancel a "主持稿" without repeating Word. Do not assume an arbitrary
  // "汇报" implies PPT unless it was part of the requested deliverables.
  function titleEdits(current,text,history,parsed,withdrawals){
    const single=new Map(),slots=new Map();
    const edit=text.replace(/[ \t]/g,'');
    const prior=history.replace(/[ \t]/g,'');
    for(const [type,fmt,titles] of [
      ['docx','(?:Word|docx|文档)',['主持稿','主持词','发言稿','演讲稿','讲解稿','邀请函','通知书','通知','旅行攻略']],
      ['pptx','(?:PPTX?|PowerPoint|幻灯片|演示文稿)',['汇报稿','汇报','演示汇报','汇报材料']],
      ['xlsx','(?:Excel|xlsx|电子表格)',['报名表','签到表','费用表','预算表','经费表','明细表']]
    ]){
      for(const title of titles){
        const previous=new RegExp(fmt+'(?:版的?|格式的?|的)?'+title+'|'+title+'(?:都|请)?(?:做成|用|[（(]|采用|写成|[.])'+fmt,'i');
        // A list following a shared format is still a set of titled files,
        // e.g. “两份 Word 文件，分别是通知和主持稿”。Do not cross a new format.
        const listed=new RegExp(fmt+'(?:格式的?|版的?)?(?:文档|文件|材料|稿件)?[，,：:]?(?:分别为|分别是|包括|为|是|分别交付|分别做|分别写|分别提供)(?:[\\u4e00-\\u9fa5]{1,12}[、与和及，,]){0,8}'+title+'(?=和|以及|与|及|[、，,。；;！!\\n]|$)','i');
        if(!previous.test(prior)&&!listed.test(prior)&&!current.names.some(n=>n.includes(title)&&n.toLowerCase().endsWith('.'+type)))continue;
        if(!slots.has(type))slots.set(type,[]);
        slots.get(type).push(title);
        const ref=new RegExp('(?:^|[，,。；;！!、])(?:请|先|再交|再给|再附|再|之前说的|上次说的|之前的|原来的|原本的|另外|还有|那份|现在|这次|也|连|把|一份|只|仅|的|'+fmt+'|不要|取消|撤下|撤掉|删掉|删去|删除|移除|去掉|不需要|不用|无需|不再需要|不再|再做|做|交|提供|制作|单独|保留|还要|恢复|还是要|还是需要|重新加上|重新要|重新交){0,8}'+title+'([^，,。；;！!、]*)','ig');
        for(const m of edit.matchAll(ref)){
          const before=m[0].slice(0,m[0].lastIndexOf(title));
          const replacement=new RegExp('^(?:请)?(?:格式)?(?:改用|改成|改为|改交|换成|替换为)(?:一[个份张])?'+formatWord,'i').exec(m[1]);
          const to=replacement&&labels[replacement[1].toLowerCase()];
          const drop=to&&to!==type&&parsed.entries.some(e=>e.ext===to)||parser.withdrawn(m[1])||!/(?:不要|不用|别|不|无需|不必)(?:再)?(?:取消|删除|删去|去掉|撤掉|移除|删掉)/.test(before)&&
            /取消|撤下|撤掉|删除|移除|删去|删掉|去掉|不需要|不要|不用|无需|不再/.test(before)&&/^(?:了|吧|即可)?$/.test(m[1]);
          const refKey=type+':'+title;
          const priorDrop=withdrawals.get(refKey);
          const keepEntry=e=>e.ext!==type||(e.name?!e.name.includes(title):
            e.end!=null&&!text.slice(e.end).trimStart().startsWith(title));
          const files=current.names.filter(n=>n.toLowerCase().endsWith('.'+type));
          const count=Math.max(files.length,current.counts?.[type]||Number(current.types.includes(type)));
          if(!drop){
            if(!parsed.drops.has(type)&&/(?:恢复|保留|还要|还是要|还是需要|重新加上|重新要|重新交|再交|再给|再附)/.test(before)){
              if(priorDrop){
                const size=priorDrop.name&&files.includes(priorDrop.name)?count:count+1;
                parsed.entries.push({ext:type,count:size,...(priorDrop.name?{name:priorDrop.name}:{})});
                withdrawals.delete(refKey);
              }else if(!parsed.entries.some(x=>x.ext===type))parsed.entries.push({ext:type,count:1});
            }
            continue;
          }
          // Repeating the same cancellation must not remove the remaining
          // file of the same type. A later restoration recovers the name.
          if(priorDrop){
            if(count)parsed.drops.delete(type);
            parsed.entries=parsed.entries.filter(keepEntry);
            continue;
          }
          const match=files.find(n=>n.includes(title));
          if(count&&(match||count>files.length))withdrawals.set(refKey,{name:match});
          if(count>1){
            parsed.drops.delete(type);
            if(match)parsed.dropNames.add(match);
            else if(count>files.length)single.set(type,title);
          }else if(count)parsed.drops.add(type);
          parsed.entries=parsed.entries.filter(keepEntry);
        }
      }
    }
    // Resolve role-only selections against the actual earlier declaration.
    // No title ever supplies a new format when there was no binding.
    for(const [type,titles] of slots){
      const present=titles.filter(title=>!withdrawals.has(type+':'+title));
      const named=current.names.filter(name=>name.toLowerCase().endsWith('.'+type));
      const size=Math.max(current.counts?.[type]||Number(current.types.includes(type)),named.length);
      if(!size||!present.length)continue;
      for(const clause of edit.split(/[，,。；;！!\n]/)){
        const keep=/^(?:请|现在|这次|最终)?(?:只留|只保留|仅保留|只需|只要|只交|仅交|除了?)((?:[一二两1-2]份)?[^。！？]{1,45})$/.exec(clause);
        if(!keep||/修改|调整|改动|保留原|内容|封面|页数|标题|取消|删除|去掉/.test(keep[1]))continue;
        const selected=present.filter(title=>keep[1].includes(title));
        if(!selected.length)continue;
        if(!parsed.entries.some(e=>e.ext===type))parsed.entries.push({ext:type,count:selected.length});
        if(size===2&&present.length===2&&selected.length===1&&!single.has(type)){
          const drop=present.find(title=>!selected.includes(title));
          const name=named.find(n=>n.includes(drop));
          if(name)parsed.dropNames.add(name);
          else if(!named.length)single.set(type,drop);
          else continue;
          withdrawals.set(type+':'+drop,{name});
        }
      }
    }
    return single;
  }
  const labels={word:'docx',docx:'docx',文档:'docx',excel:'xlsx',xlsx:'xlsx',表格:'xlsx',预算表:'xlsx',
    ppt:'pptx',pptx:'pptx',powerpoint:'pptx',演示稿:'pptx',演示文稿:'pptx',幻灯片:'pptx',
    pdf:'pdf',html:'html',网页:'html',csv:'csv',tsv:'tsv',markdown:'md',md:'md',json:'json'};
  const formatWord='(?<![a-zA-Z0-9_.])('+Object.keys(labels).sort((a,b)=>b.length-a.length).join('|')+')(?![a-zA-Z0-9_])';
  const units='([1-9]|1[0-2]|十二|十一|[一二两三四五六七八九十])(?:个|份|张|篇)';
  const merge='(?:合并|整合|合|归并)(?:成|为|到|作|至|在)?';
  const resize='(?:减至|减为|减到|减少到|减少为|缩减到|缩减为|精简为|缩为|调整为|改成|改为|改到|限为|只交|只要|只留|仅留|只保留|仅保留|保留|只需|需要|增加为|加到|增到|增至|扩为|'+merge+')';
  const noun='(?:文件|文档|格式|版|报告|汇报材料|汇报|报名表|签到表|经费表|预算表|明细表|通知书?|主持稿|发言稿|演讲稿|说明书|表格|演示稿|演示文稿|稿件|材料|附件|成品|手册|攻略|方案|清单)';
  function directives(text,parsed,partial,current){
    // A format change and a quantity change are local to their clause.
    // “另外两份不变” is neither a request for two extra CSVs nor a
    // reason to remove files of unrelated formats.
    const sizes=new Map(),add=new Set(),swap=new Set();
    let except=false;
    const short=text.normalize('NFKC').replace(/[ \t]/g,'');
    const chunks=short.split(/[,。;!\n]/);
    const suffix=new RegExp(formatWord+'(?:的?'+noun+')?(?:的)?(?:份数|数量)?(?:从|由)?(?:'+units+')?(?:全部|都|统一|请|一共|只需)?'+resize+units+'(?:文件|文档|表格|即可|就好|不变|了|$)','i');
    const prefix=new RegExp('(?:'+merge+'|减少?到|改为|调整为|缩减为|精简为|数量减至)'+units+'(?:独立的?)?'+formatWord,'i');
    const addition=new RegExp('(?:另外|另|再|增加|追加|额外|多)(?:加|附|交|做|给我?|写|出|提供|生成|要|增)?(?:给我)?'+units+'(?:新的?|独立的?|[\\u4e00-\\u9fa5]{1,8}?)?'+formatWord,'ig');
    const substitute=new RegExp(formatWord+'(?:的?'+noun+'){0,2}(?:都|请|统一|直接)?(?:改为|改用|改成|替换为|换成|换为|转换为|变为|改交|改为交)'+
      '(?:一[份个张])?(?:可编辑的?|离线的?|单文件的?)?'+formatWord,'ig');
    for(let idx=0;idx<chunks.length;idx++){
      const part=chunks[idx];
      if(!part||/(?:别|不必|无需|不要|不用|不需要|不能)(?:再|把|将)?[^,。;!\n]{0,28}(?:改成|换成|改为|合并|合成|减到|减少为|减为|替换|增加)/.test(part))continue;
      if(/^(?:请|最终|这次|现在)?除(?:了)?/.test(part)&&
         /^(?:其他|其它|别的|剩下|其余)(?:的|文件|材料|附件|交付物|格式|一律|全部|都|先|暂时)*(?:不需要|不要|不用|取消|去掉|删掉|不交|不做)/.test(chunks[idx+1]||''))except=true;
      for(const name of current.names){
        const start=part.toLowerCase().indexOf(name.toLowerCase());
        if(start<0)continue;
        const rest=part.slice(start+name.length);
        if(/^(?:改成|改为|换成|替换为|改名为|更名为)/.test(rest)&&
            parsed.entries.some(e=>e.name&&e.name!==name&&rest.includes(e.name))){
          parsed.dropNames.add(name);
          parsed.entries=parsed.entries.filter(e=>e.name!==name);
          swap.add(name);
        }
      }
      for(const m of part.matchAll(substitute)){
        const from=labels[m[1].toLowerCase()],to=labels[m[2].toLowerCase()];
        if(from===to||!parsed.entries.some(e=>e.ext===to))continue;
        if(!partial.has(from)&&![...parsed.dropNames].some(n=>n.toLowerCase().endsWith('.'+from)))parsed.drops.add(from);
        parsed.entries=parsed.entries.filter(e=>e.ext!==from);
        swap.add(from);
      }
      const right=suffix.exec(part),left=right?null:prefix.exec(part);
      if(right||left){
        const type=labels[(right?right[1]:left[2]).toLowerCase()];
        const count=roundNumber(right?right[3]:left[1]);
        if(count>=1&&count<=12&&!parsed.drops.has(type)){
          sizes.set(type,count);
          if(!parsed.entries.some(e=>e.ext===type))parsed.entries.push({ext:type,count});
        }
      }
      for(const m of part.matchAll(addition))add.add(labels[m[2].toLowerCase()]);
    }
    return {sizes,add,swap,except};
  }
  function revise(current,text,inputs=[],history='',withdrawals=new Map()){
    const parsed=parser.parse(text,inputs);
    const partial=titleEdits(current,text,history,parsed,withdrawals);
    const edits=directives(text,parsed,partial,current);
    const next=parser.summarize(parsed.entries);
    const changed=next.types.length||next.names.length||parsed.entries.some(t=>t.kind);
    const onlyText=parser.textOnly(text)||/(?:只要|只交|只保留|只需|仅需|仅要)(?:给我|一段)?(?:正文|文字)(?:即可|就好|就行|了)?(?:[。！!，,；;\n]|$)/.test(text);
    const target=edits.swap.size?null:/(文档|预算表|表格|Word|Excel|PDF|CSV|PPTX?|PowerPoint|幻灯片|演示文稿|演示稿)\s*(?:文件|格式)?\s*(?:都|请)?(?:改为|改成|替换为|换成)/i.exec(text);
    const exclusive=!!(onlyText||changed&&(edits.except||!target&&!edits.swap.size&&restrict(text)));
    const replace=exclusive||!!(changed&&!target&&!edits.swap.size&&/(?:^|[\n。！!，,；;])\s*(?:请|现在|最后|最终|交付物|文件|格式|文件名|交付要求|需求|全部|都|统一|直接|请把交付物)*(?:改为|改成|替换为|换成|改交|指定文件|改名|更名)/.test(text));
    const {drops,dropNames}=parsed;
    if(changed&&target)drops.add(({文档:'docx',word:'docx',表格:'xlsx',预算表:'xlsx',excel:'xlsx',pdf:'pdf',csv:'csv',ppt:'pptx',pptx:'pptx',powerpoint:'pptx',演示文稿:'pptx',幻灯片:'pptx',演示稿:'pptx'})[target[1].toLowerCase()]);
    for(const [type,n] of edits.sizes){
      if(n>1)next.counts[type]=n;else delete next.counts[type];
    }
    if(replace)return {...next,replace,drops,dropNames,exclusive,partial};
    const remove=new Set([...dropNames].map(n=>n.toLowerCase()));
    for(const [type,n] of edits.sizes){
      const named=current.names.filter(f=>f.toLowerCase().endsWith('.'+type));
      if(named.length<=n)continue;
      // Explicitly kept names survive. A merge with no chosen filename
      // sets a new slot count rather than insisting on both old names.
      const mentioned=named.filter(f=>next.names.includes(f)||text.includes('只需'+f.slice(0,f.lastIndexOf('.'))));
      for(const f of named)if(!mentioned.includes(f)&&!next.names.includes(f)){
        remove.add(f.toLowerCase());
        if(mentioned.length)dropNames.add(f);
      }
    }
    const names=current.names.filter(n=>!remove.has(n.toLowerCase())&&!drops.has(n.split('.').at(-1).toLowerCase()));
    const kept={names,types:[],counts:{}};
    for(const t of current.types){
      if(drops.has(t))continue;
      const n=(current.counts?.[t]||1)-countNames(current.names,t)+countNames(names,t)-Number(partial.has(t));
      if(n<1)continue;
      kept.types.push(t);
      if(n>1)kept.counts[t]=n;
    }
    const combined=unique([...names,...next.names]);
    for(const t of next.types){
      const add=edits.add.has(t);
      const prior=kept.types.includes(t)?kept.counts[t]||1:0;
      const size=next.counts[t]||1;
      const n=Math.max(countNames(combined,t),edits.sizes.get(t)??(add?prior+size:Math.max(prior,size)));
      if(n>1)kept.counts[t]=n;
      else delete kept.counts[t];
    }
    return {names:combined,types:unique([...kept.types,...next.types]),counts:kept.counts,replace,drops,dropNames,exclusive,partial};
  }
  function moneyModes(text){
    const kinds=[];
    if(/一总多明细|汇总表.{0,16}(?:明细|分表)|明细表.{0,16}汇总表|一张总表.{0,12}明细/.test(text))kinds.push('summary');
    if(/互为备选|二选一|多选一|择一|任选其一|各方案单独|分别控制|方案[互为各是]{1,3}备选/.test(text))kinds.push('alternative');
    if(/(?:共同|一起|全部|合并|汇总|加总|相加后?)(?:计入|纳入|算入|计作|计算|核算|按|受|计为)(?:同一|本次|一个|活动|团建|项目|整体|总)?(?:总)?(?:预算|金额|费用|上限)|(?:两|多|各|所有)张?表(?:金额|费用|的金额|的费用)?相加/.test(text)&&
        !/不(?:要|用|应|必|能)?(?:共同|一起|合并|相加)|不能相加|不计入/.test(text))kinds.push('joint');
    return kinds;
  }
  function askBudget(text,names=[],sources=[],ignored=[],formats=[],edits){
    const data=names.filter(n=>/\.(xlsx|csv|tsv|json)$/i.test(n));
    const expense=/预算|金额|经费|报价|报销|花费|餐费|车费|费用|开支|餐饮|吃喝|餐食|伙食|交通|住宿|场地费|材料费|成本|支出/;
    const named=data.filter(n=>expense.test(n.replace(/^.*\//,'')));
    if(!expense.test(text)&&!named.length||moneyModes(text).length===1)return false;
    if(named.length>=2)return true;
    if(!edits?.xlsx&&(/(?:两|多|[2-9二三四五六七八九十])(?:份|张|套|个)(?:独立的?)?(?:预算|报价|金额|费用|开支|成本|支出)表|分别(?:出|做|列出|提供|制作|生成)(?:一张|一份)?(?:报价|预算|金额|费用)表/.test(text)))return true;
    const auto=selected(outputs(text,sources),ignored,formats,edits);
    const count=['xlsx','csv','tsv','json'].reduce((n,k)=>n+(auto.types.includes(k)?(auto.counts[k]||1):0),0);
    return count>1&&/预算|经费|报价|费用|支出|成本/.test(text)&&!/(?:名单|报名|花名册|人员表|座位|分组表)/.test(text);
  }
  // Apply user edits in order. Permission to browse for source material
  // does not waive the offline requirement for the delivered webpage.
  function webRules(request){
    let offline=false,single=false;
    for(const part of request.normalize('NFKC').replace(/[ \t]/g,'').split(/[,。;!?\n]/)){
      if(/(?:取消|不用|无需|不再|不必|不需要|不要求|不要)(?:再)?(?:保留|支持|强制|必须|能|限制为)?(?:离线|断网可用|断网运行)|改为联网运行/.test(part))offline=false;
      else if(/离线|(?:无需|不必|不用|不依赖)联网|(?:断网|没有网络|没网|不联网|无网络|无网)(?:时|后|状态下)?(?:也|都|仍然|仍)?(?:能|可|要|照样|一样|正常|直接)|单文件网页/.test(part))offline=true;
      if(/(?:不要|不用|无需|取消|不必|不是|不要求|不需要).{0,6}单文件|改为多文件|改成多文件/.test(part))single=false;
      else if(parser.justOne.test(part)||/(?:HTML|网页|游戏|\.html).{0,9}单文件|单文件.{0,20}(?:HTML|网页|游戏|\.html)|(?:只交|只给|只要)(?:一|1)(?:个|份).{0,32}\.html|(?:全部|所有东西|所有内容|脚本和样式).{0,10}(?:放在|放进|内嵌在|写在|写进|合并到)[一1]个(?:HTML)?文件/i.test(part))single=true;
    }
    // A local page followed by “给我一个 HTML 文件” asks for a
    // self-contained page, unless the user also requested separate assets.
    const compact=request.normalize('NFKC').replace(/[ \t]/g,'');
    if(!single&&offline&&/网页/.test(compact)&&/(?:^|[,。;!?\n])(?:请|最终|最后)?(?:给我|交付|提交|输出|发我|生成|提供)[一1][份个]HTML文件(?:即可|就行|就好)?(?:$|[,。;!?\n])/i.test(compact)&&
      !/(?:另|再做|再给|再交|多文件|分开|拆分|不要单文件|不必单文件|无需单文件|不要求单文件|取消单文件)|(?:另外|附带|独立|交付|包括|及|和|加上|同时|与|、)(?:一份|一个)?(?:CSS|JS|JavaScript|脚本|样式|素材|图片)|\.(?:css|js)\b/i.test(compact)){
      const spec=outputs(request);
      single=Math.max(spec.counts?.html||0,spec.names.filter(n=>/\.html$/i.test(n)).length,spec.types.includes('html')?1:0)===1;
    }
    return {offline,single};
  }
  return {office,substitutions,outputs,items,revise,restrict,list,adjusted,inferred,pageTarget,choices,toggle,quickFormats,selected,additions,countEdits,editable,verifyCounts,correctionAllowed,rounds,roundWarning,spending,feeGuard,overlaps,groupKey,moneyModes,askBudget,webRules};
})();
if(typeof module!=='undefined')module.exports=DeliveryIntent;
