'use strict';
// The original user requirements are authoritative. Neither an optimistic plan
// nor a reviewer's verdict may erase a concrete acceptance condition.
const {nameOf,validateFiles}=require('./product.cjs');
const {audit,numberText,fen}=require('./amounts.cjs');
const activity=require('./activity.cjs');
// Earlier exports retain the contract they were checked against. Explicit
// rechecks (including blocked drafts) always use the current rules.
const CHECK_REVISION=14;
const DeliveryIntent=require('../ui/requests.js');
const unique=items=>[...new Set(items)];
const split=text=>unique(text.split(/[,，、;；\r\n]/).map(x=>x.trim()).filter(Boolean));
function equation(input){
  const source=numberText(input).replace(/[×x]/g,'*').replace(/÷/g,'/').replace(/\s+/g,'');
  if(source.length>128||!/^-?\d+(?:\.\d+)?(?:[+*/-]\d+(?:\.\d+)?)*$/.test(source))
    throw Error('验收数字请填写数值或简单四则算式，例如 8+6+5+2。');
  const parts=source.match(/(?:^[-]?|[+*/-])\d+(?:\.\d+)?/g);
  let total=0,term=Number(parts.shift());
  for(const entry of parts){
    const n=Number(entry.slice(1)),op=entry[0];
    if(op==='*')term*=n;
    else if(op==='/')term/=n;
    else {total+=term;term=op==='-'?-n:n;}
  }
  const answer=total+term;
  if(!Number.isFinite(answer)||Math.abs(answer)>1e12)throw Error('请检查验收算式中的数值和除数。');
  return Math.round(answer*1e8)/1e8;
}
// A numeric seat target has several common Chinese names. A column called
// "座位数" is normally an item count, not a column full of grand totals.
const seatTotal=/^(?:总座数|总席数|总(?:座位|席位)(?:总数|数量|数)?|(?:座位|席位|座数|席数)(?:总数|合计|总计)|(?:总计|合计)(?:座位|席位|座数|席数))$/;
const seatField=/^(?:(?:座位|席位)(?:数|数量)?|座数|席数)$/;
const isSeatTarget=label=>seatTotal.test(label)||seatField.test(label);
function rule(line){
  const parts=line.split(/[=＝]/);
  if(parts.length!==2||!parts[0].trim()||parts[0].trim().length>36)
    throw Error('验收数字每行一项，例如 总座位=8+6+5+2。');
  const label=parts[0].trim();
  return {label,expression:parts[1].trim(),value:equation(parts[1]),seats:isSeatTarget(label)};
}
function explicit(fields={}){
  const field=(key,max)=>{
    const s=fields?.[key]??'';
    if(typeof s!=='string'||s.length>max||s.includes('\0'))throw Error('请检查交付要求的长度和格式。');
    return s.trim();
  };
  const names=split(field('names',1400)).map(nameOf),columns=split(field('columns',500));
  const numbers=field('numbers',700).split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(rule);
  if(names.length>12||columns.length>40||numbers.length>12||unique(numbers.map(x=>x.seats?'#seats':x.label)).length!==numbers.length)
    throw Error('最多核对 12 个文件、40 列和 12 个不同的数字。');
  return {names,columns,numbers};
}
const formats={pptx:'可编辑 PowerPoint 演示文稿',xlsx:'Excel 表格',docx:'Word 文档',pdf:'PDF 文件',html:'网页',csv:'CSV 表格',tsv:'TSV 表格',json:'JSON 文件',md:'Markdown 文档'};
function natural(text,inputs){
  const names=[],types=[];
  const more=DeliveryIntent.outputs(text,inputs);
  for(const file of more.names)try{names.push(nameOf(file));}catch{}
  types.push(...more.types);
  const columns=/(?:必备列|必须包含的列|表头|列名|字段)(?:包含|分别为|为|包括|需要有|是)?\s*[:：]\s*([^。；;\n]{1,380})/.exec(text);
  const numbers=[];
  for(const match of text.matchAll(/(?:验收数字|核对数字|核对算式)\s*[:：]\s*([^，。；;\n]{1,160})/g))
    numbers.push(rule(match[1]));
  // File names (including “交付文件”) are parsed once for preview and checking.
  return {names:unique(names),types:unique(types),counts:more.counts,columns:columns?split(columns[1]):[],numbers};
}
const userRequest=job=>require('./money-rules.cjs').entries(job).map(x=>x.text).join('\n').normalize('NFKC').replace(/[ \t]/g,'');
function seats(text){
  const chars=text.normalize('NFKC');
  const match=[...chars.matchAll(/(?:改为|改成|调整为|更正为|最终(?:共|按|需要)?|(?:总座数|总席数|总(?:座位|席位)数?|座位总数|席位总数)(?:应为|为|是|共计)?|共需|合计|总共|共计|准备)\s*[:：]?\s*(\d{1,6})\s*(?:个)?(?:席位|座位|席)/g)].at(-1);
  if(match)return rule('总座位='+match[1]);
  const groups=/((?:\d{1,5}\s*(?:人\s*)?[、,+]\s*){0,9}\d{1,5})\s*人(?:参加|出席|到场|报名)?\s*[,。;]?\s*(?:再|另|加|需|另外|额外)?(?:预留|留出|留|另加|加上|增加|补|加)\s*(\d{1,5})\s*(?:个)?(?:预留)?(?:座位|席位|席|位)/.exec(chars);
  if(groups)return rule('总座位='+groups[1].match(/\d+/g).concat(groups[2]).join('+'));
}

function contract(job,{allowUnsupported=false}={}){
  const inputs=(job.sources||[]).map(f=>f.name);
  const wanted=DeliveryIntent.office(job.brief,typeof job.requirements?.names==='string'?job.requirements.names:'',inputs);
  const unsupported=wanted.choices.map(c=>c.label);
  if(unsupported.length&&!allowUnsupported)throw Error('当前不能直接生成 '+unsupported.join('、')+' 文件。可改用 '+unique(wanted.choices.map(c=>c.desc)).join('、')+'，请先确认交付格式。');
  const explicitRules=explicit(unsupported.length?{...job.requirements,names:''}:job.requirements);
  const auto=natural(job.brief,inputs);
  let names=explicitRules.names.length?explicitRules.names:auto.names;
  let columns=explicitRules.columns.length?explicitRules.columns:auto.columns;
  let types=auto.types,counts=auto.counts,conflicts=[];
  const bounds=require('./output-scope.cjs').boundaries(job);
  let history=job.brief;
  const withdrawals=new Map();
  const indexed=new Map();
  const add=x=>{if(x)indexed.set(x.seats?'#seats':x.label,x);};
  add(seats(job.brief));
  for(const r of [...auto.numbers,...explicitRules.numbers])add(r);
  function update(change){
    const conflict=DeliveryIntent.office(change.text,'',inputs).choices;
    const next=natural(change.text,inputs);
    const revised=DeliveryIntent.revise({names,types,counts},change.text,inputs,history,withdrawals);
    bounds.change({names,types,counts},{...revised,raw:change.text});
    history+='\n'+change.text;
    const {replace,drops}=revised;
    if(replace)conflicts=[];
    conflicts=conflicts.filter(c=>!drops.has(c.key)).concat(conflict);
    names=revised.names.map(nameOf);types=revised.types;counts=revised.counts;
    if(next.columns.length)columns=replace?next.columns:unique([...columns,...next.columns]);
    add(seats(change.text));
    for(const r of next.numbers)add(r);
  }
  for(const term of require('./carry.cjs').chosen(job))update(term);
  // The editor shows the whole approved request. Apply its opt-outs after
  // carried terms and before any later, explicitly recorded user changes.
  if(job.ignoredFiles?.length||job.requirements?.formats||job.requirements?.fileCounts){
    ({names,types,counts}=DeliveryIntent.selected({names,types,counts},job.ignoredFiles,job.requirements?.formats,job.requirements?.fileCounts));
    DeliveryIntent.verifyCounts({names,types,counts},job.requirements?.fileCounts);
  }
  for(const change of job.changes||[])update(change);
  if(conflicts.length)throw Object.assign(Error('format'),{pause:'更改要求中包含暂不支持的 '+unique(conflicts.map(c=>c.label)).join('、')+'。请明确改用 .docx、.xlsx 或 .pptx 等支持的格式。'});
  const latest=bounds.effective(job,names,types);
  const extra=require('./file-rules.cjs').contract(latest,explicit,names,types,columns);
  if(job.requirements?.fileCounts&&DeliveryIntent.items({names,types,counts}).reduce((n,row)=>n+row.quantity,0)>12)
    throw Error('每次最多交付 12 份文件，请减少份数。');
  const {offline}=DeliveryIntent.webRules(userRequest(job));
  const itinerary=require('./trip-dates.cjs').itinerary(require('./money-rules.cjs').entries(job).map(x=>x.text));
  if(itinerary)extra.itinerary=itinerary;
  const meeting=activity.resolve(job,rule);
  if(meeting){
    // A generic “N 人，另留 M 席” match may only see the last named group.
    // Prefer the full roster. Conflicting user-supplied totals require a reply.
    const manual=[...auto.numbers,...explicitRules.numbers].findLast(n=>n.seats);
    if(meeting.expression&&meeting.event.groups?.length&&!meeting.seatEdit&&manual&&manual.value!==meeting.expression.value)
      meeting.event.question='请确认活动座位。按分组和预留应有 '+meeting.expression.value+' 席，验收数字为 '+manual.value+' 席。请补充最终参会人数、预留和总座位。';
    if(meeting.expression&&(meeting.seatEdit||meeting.event.groups?.length||!indexed.has('#seats')))add(meeting.expression);
    extra.event=meeting.event;
  }
  return {names,types,...extra,...bounds.fields(),...(Object.keys(counts).length?{counts}:{}),columns,numbers:[...indexed.values()],offline,...(unsupported.length?{unsupported}:{})};
}

const {table}=require('./table.cjs');

const visible=text=>(text.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)?.[1]||'')
  .replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
  .replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();

function isSeatPart(text,offset){
  if(activity.afterReserveTotal(text,offset))return false;
  // A single row in a printed/Markdown table may say "一组 | 8 人 | 8 席".
  const before=text.slice(Math.max(0,offset-45),offset).replace(/[|—·•、*:：,\x60]/g,' ').trimEnd();
  return /(?:预留|另留|留出|另加|加上|备用|追加|新增|增加|小计|每组|每人|每位|多留|再留|留|加|补|组|读者|志愿者|工作人员|区域|排|桌|\+)(?:席位|席|座位)?\s*(?:\d{1,7}\s*人\s*)?(?:了|共|有|为|各|需|需要|安排|各需|共需)?$/.test(before)||
    /(?:原来|原有|旧版|之前|原计|从)\s*(?:是|为|共)?$/.test(before);
}
function values(text,r) {
  const normalized=r.seats?text.normalize('NFKC'):numberText(text);
  const escaped=r.label.normalize('NFKC').replace(/[.*+?^$()|[\]\\]/g,'\\$&');
  const label=r.seats?'(?:'+seatTotal.source.slice(1,-1)+'|'+escaped+')':escaped;
  const exact=new RegExp(label+'\\s*(?:数|总数)?\\s*(?:应为|为|是|共计|共|[:=])?\\s*(-?\\d+(?:\\.\\d+)?(?:\\s*[+*/×÷-]\\s*\\d+(?:\\.\\d+)?)*)(?:\\s*=\\s*(-?\\d+(?:\\.\\d+)?))?','g');
  const out=[];
  for(const match of normalized.matchAll(exact)){
    if(r.seats&&seatField.test(r.label)&&match[0].startsWith(r.label)&&isSeatPart(normalized,match.index))continue;
    try{out.push(equation(match[1]));}catch{out.push('无效算式');}
    if(match[2]!==undefined)out.push(Number(match[2]));
  }
  if(!r.seats)return out;
  for(const m of normalized.matchAll(/(\d{1,7})\s*(?:个)?(?:座位|席位|席)/g)){
    if(isSeatPart(normalized,m.index)||activity.reserveDetail(normalized,m.index+m[1].length))continue;
    out.push(Number(m[1]));
  }
  return out;
}

function checkProduct(job,product=job.product,{legacy=false,saved=false}={}){
  const files=validateFiles(product.files),spec=legacy||saved?job.criteria:contract(job),items=[],sources=[],tables=[],notes=[];
  const check=(label,ok,detail='')=>items.push({label,ok:!!ok,detail});
  check('收到可识别的交付文件',files.length>0,'没有可交付的文件');
  for(const name of spec.names)check('文件 '+name,files.some(f=>f.name===name),'缺少指定文件 '+name+'，请按原文件名交付');
  for(const type of spec.types){
    const n=spec.counts?.[type]||1,found=files.filter(f=>f.name.toLowerCase().endsWith('.'+type)).length;
    if(spec.names.filter(v=>v.toLowerCase().endsWith('.'+type)).length>=n)continue;
    const label=formats[type]||type.toUpperCase()+' 文件';
    check(label+(n>1?' × '+n:''),found>=n,n>1?'需要 '+n+' 份'+label+'，只收到 '+found+' 份':'缺少'+label+'（.'+type+'）');
  }
  if(!legacy&&!saved){
    require('./output-scope.cjs').checkScope(files,spec,check);
    if(spec.itinerary?.question)check('出行日期与天数一致',false,spec.itinerary.question);
  }
  const request=legacy||saved?'':userRequest(job);
  const pages=new Map();
  const single=DeliveryIntent.webRules(request).single&&(spec.types.includes('html')||spec.names.some(n=>/\.html$/i.test(n)));
  const expectedPages=job.requirements?.fileCounts?.html?spec.counts?.html||1:1;
  if(single)check('HTML 单文件交付',files.filter(f=>/\.html?$/i.test(f.name)).length===expectedPages&&!files.some(f=>/\.(?:css|[mc]?js)$/i.test(f.name)&&!spec.names.includes(f.name)),
    (expectedPages>1?'需要 '+expectedPages+' 份独立 HTML 文件':'需要单个 HTML 文件')+'，脚本和样式请写入同一文件，不能另附依赖');
  const pageTarget=DeliveryIntent.pageTarget(request);
  for(const {name,text} of files){
    const ext=name.split('.').at(-1).toLowerCase();
    let body=text;
    if(ext==='pptx'){
      const pages=require('./powerpoint.cjs').layout(text);
      if(pageTarget&&files.filter(f=>/\.pptx$/i.test(f.name)).length===1){
        if(pageTarget.exact)check(name+' 严格页数 '+pageTarget.pages,pages.length===pageTarget.pages,
          name+' 要求严格 '+pageTarget.pages+' 页，排版后实际 '+pages.length+' 页（含封面）。请调整页数后再交付');
        else if(pages.length!==pageTarget.pages)notes.push(name+' 目标 '+pageTarget.pages+' 页，实际排版 '+pages.length+' 页（含封面），请确认页数。');
      }
      check(name+' 的可编辑逐页内容（'+pages.length+' 页）',pages.length>=2,name+' 缺少演示文稿正文');
    }
    if(ext==='html'){
      if(!legacy&&!saved)pages.set(name,require('./html-evidence.cjs').evidence(text));
      body=visible(text);
      check(name+' 的页面正文',body.length>0||/<(?:canvas|svg|img|video)\b/i.test(text),name+' 缺少可见正文或完整 body');
      if(single)check(name+' 资源内嵌',
        !/<(?:script|img|iframe|link|video|audio|source|embed|object)\b[^>]*\b(?:src|href|srcset|poster|data)\s*=\s*["']?\s*(?!["'\s]|data:|blob:|#)[^"'\s>]+|\burl\s*\(\s*(?!["'\s)]|data:|blob:|#)[^"'\s)]+|(?:url\s*\(|@import\s+|fetch\s*\()\s*["'](?!data:|blob:|#)[^"'\s)]+/i.test(text),
        name+' 含外部资源或依赖同目录文件，单文件无法独立使用，请把脚本、样式和素材嵌入 HTML');
      if(spec.offline)check(name+' 未引用网上资源',
        !/<(?:script|img|iframe|link|video|audio|source|embed|object)\b[^>]*\b(?:src|href|srcset|poster|data)\s*=\s*["']?\s*(?:https?:)?\/\/|(?:url\s*\(|@import\s+|fetch\s*\()\s*["']?\s*(?:https?:)?\/\//i.test(text),
        name+' 含外部资源地址，离线时可能无法加载');
    }
    if(['csv','tsv','xlsx'].includes(ext)){
      try{
        const rows=table(text,ext==='tsv'?'\t':',');
        check(name+' 的表头和行列',rows.length>1||!spec.columns.length,name+' 缺少内容行');
        const data={name,headers:rows[0],rows:rows.slice(1)};
        tables.push(data);
        if(ext==='xlsx')require('./workbook.cjs').planGrid(data,check,{skipSum:!legacy});
      }catch{check(name+' 的表格格式',false,name+' 的表头重复、列数不齐或引号未闭合');}
    }
    if(ext==='json'&&(spec.columns.length||spec.numbers.length||spec.fileRules?.some(x=>x.name===name))){
      const entry=JSON.parse(text),rows=Array.isArray(entry)?entry:[entry];
      const headers=rows.length?Object.keys(rows[0]||{}).filter(k=>rows.every(r=>r&&Object.hasOwn(r,k))):[];
      tables.push({name,headers,rows:rows.map(r=>headers.map(k=>String(r[k])))});
    }
    if(['txt','md','csv','tsv','json','html','xlsx','docx','pptx','pdf'].includes(ext))sources.push({name,body,ext});
  }
  if(!legacy&&!saved){
    const content=require('./content-check.cjs');
    for(const source of sources)content.inspect(source,request,check,msg=>notes.push(msg));
    content.gameplay(files,request,check,msg=>notes.push(msg));
    activity.inspect(spec.event,sources,files,tables,check,msg=>notes.push(msg));
    activity.checkReserve(spec.event,product.summary,'摘要',check);
    activity.checkReserve(spec.event,product.document,'正文',check);
  }
  const sets=legacy?[]:spec.fileRules||[];
  function columnsFor(columns,scope={}){
    if(!columns.length)return;
    const candidates=tables.filter(t=>scope.name?t.name===scope.name:scope.type?t.name.toLowerCase().endsWith('.'+scope.type):true);
    const subject=scope.name||scope.type?.toUpperCase()||'任一份数据文件';
    const ok=candidates.some(t=>t.rows.length&&columns.every(c=>t.headers.includes(c)));
    const best=candidates.map(t=>({name:t.name,missing:columns.filter(c=>!t.headers.includes(c))})).sort((a,b)=>a.missing.length-b.missing.length)[0];
    check(subject+' · 必备列 '+columns.join('、'),ok,best?best.name+(best.missing.length?' 缺列 '+best.missing.join('、'):' 缺少内容行'):
      subject+' 未提供，无法核对必备列 '+columns.join('、'));
  }
  columnsFor(spec.columns,legacy?{}:spec.columnScope);
  for(const rule of sets)columnsFor(rule.columns,rule);
  if(!legacy)require('./same-copy.cjs').verifyCopies(job,files,check,msg=>notes.push(msg));
  const finance=legacy?null:audit(job,tables,sources,product,check,msg=>{if(!notes.includes(msg))notes.push(msg);},{event:saved?undefined:spec.event,historical:saved&&(job.checks?.revision||0)<9,previous:saved&&(job.checks?.revision||0)<=9,revision10:saved&&job.checks?.revision===10,frozen:saved&&(job.checks?.revision||0)<13});
  if(!legacy&&!saved){
    require('./delivery-check.cjs').verify(job,sources,tables,finance,check,msg=>notes.push(msg));
    require('./event-costs.cjs').verify(job,spec.event,sources,tables,pages,finance,check,msg=>notes.push(msg));
    require('./code-check.cjs').verify(job,request,files,pages,check,msg=>notes.push(msg));
  }
  for(const n of [...spec.numbers,...sets.flatMap(s=>s.numbers.map(n=>({...n,file:s.name})))]){
    const hits=[];
    for(const f of sources){
      if(n.file&&(f.name!==n.file||tables.some(t=>t.name===f.name)))continue;
      // Do not join a count at the end of one row to "座位合计" on the next.
      const source=['csv','tsv','xlsx'].includes(f.ext)?f.body.replace(/[\r\n]+/g,'；'):f.body;
      for(const v of values(source,n))hits.push({name:f.name,v});
    }
    for(const {headers,rows,name} of tables){
      if(n.file&&name!==n.file)continue;
      const seatColumn=n.seats&&headers.length===2&&(seatField.test(headers[1])||/^(?:数量|人数)$/.test(headers[1]));
      const labeled=c=>n.seats?seatTotal.test(c)||seatColumn&&/^(?:总计|合计|总数)$/.test(c):c===n.label;
      const i=headers.findIndex(labeled);
      if(i>=0){
        const totals=n.file&&rows.filter(row=>row.some((v,k)=>k!==i&&/^(?:合计|共计|总计|汇总|总数)$/.test(v.trim())));
        for(const row of totals?.length?totals:rows)if(row[i]&&fen(row[i])!==null)hits.push({name,v:fen(row[i])/100});
      }
      for(const row of rows){
        const pos=row.findIndex(c=>labeled(c)||c===n.label);
        if(pos<0||pos+1>=row.length)continue;
        const field=row[pos+1].normalize('NFKC').replace(/\s*(?:个)?(?:座位|席位|席|人|元)$/,'');
        if(field&&fen(field)!==null)hits.push({name,v:fen(field)/100});
        else if(row.length===2)hits.push({name,v:'非数字'});
      }
      // Recalculate unambiguous two-column itemizations without subtotals.
      const lines=rows.slice(0,-1);
      if(seatColumn&&lines.length&&(labeled(rows.at(-1)[0])||rows.at(-1)[0]===n.label)&&
        lines.every(row=>!labeled(row[0])&&!/计|总数|共|合并/.test(row[0]))){
        const counts=lines.map(row=>row[1].normalize('NFKC').replace(/\s*(?:个)?(?:座位|席位|席|人)$/,''));
        hits.push({name:name+' 的分项合计',v:counts.every(v=>/^\d+$/.test(v))?counts.reduce((v,x)=>v+Number(x),0):'分项含非整数'});
      }
    }
    const summary=n.file?[]:[...values(product.summary||'',n),...values(product.document||'',n)].map(v=>({name:'正文或摘要',v}));
    const bad=[...hits,...summary].find(x=>x.v!==n.value);
    const title=(n.file?n.file+' · ':'')+n.label+' = '+n.value;
    const required=sources.filter(s=>spec.names.includes(s.name)||spec.types.includes(s.ext));
    const present=hits.some(x=>!required.length||required.some(f=>f.name===x.name));
    check(title,present&&!bad,bad?bad.name+' 写了 '+bad.v+'，应为 '+title:'请在交付文件中明确写出 '+title);
  }
  const errors=items.filter(x=>!x.ok).map(x=>x.detail);
  const codeItems=items.filter(x=>/语法（静态检查|本地资源引用|本地模块引用|导出名称|测试依赖|独立用例|调用真实交付模块/.test(x.label));
  const code=!legacy&&!saved&&codeItems.length?{checked:true,ok:codeItems.every(x=>x.ok),ran:false}:undefined;
  return {revision:CHECK_REVISION,...(finance?{finance}:{}),...(code?{code}:{}),notes,items:items.map(x=>x.ok?{label:x.label,ok:true}:x),errors,ok:!errors.length,
    files:files.map(({name,sha256,text})=>({name,sha256,characters:text.length}))};
}
module.exports={contract,checkProduct,table,equation,explicit,CHECK_REVISION};
