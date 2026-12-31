'use strict';
// Compare only visible cells. Only the app's own quantity × unit formula
// layout can produce a local draft. Never transplant cells or evaluate Excel.
const {createHash,randomUUID}=require('node:crypto');
const path=require('node:path'),fs=require('node:fs');
const {table}=require('./table.cjs');
const {planGrid,extended,spreadsheet}=require('./workbook.cjs');
const {column}=require('./ooxml.cjs');
const {fen}=require('./amounts.cjs');
const {workbook}=require('./sheets.cjs');
const {localParent}=require('./destinations.cjs');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const money=n=>(n/100).toFixed(2).replace(/\.00$/,'')+' 元';
const signed=n=>(n>0?'+':'')+money(n);
const range=data=>column(data.fields[0])+data.sourceRows[0]+':'+column(data.fields.at(-1))+data.sourceRows.at(-1);
function read(bytes){
  const book=workbook(bytes);
  const sheet=book.select(0,true);
  sheet.multiple=book.sheets.length>1||book.hiddenSheets>0;
  sheet.range=range(sheet);
  if(book.sheets.length>1)sheet.warnings.push('本次只对照首张可见工作表「'+sheet.sheet+'」，另有 '+(book.sheets.length-1)+' 张可见工作表。');
  if(book.hiddenSheets)sheet.warnings.push('没有读取隐藏工作表。');
  sheet.sha256=digest(bytes);
  return sheet;
}
function formulas(before,after){
  const coverage='「'+before.sheet+'」'+before.range+' → 「'+after.sheet+'」'+after.range+'（仅首张可见工作表的可见区域）';
  const report={coverage,count:0,lost:0,added:0,changed:0,changes:[]};
  if(before.incomplete||after.incomplete||before.sheet!==after.sheet){
    return {...report,partial:true,warning:'仅比数值，公式未核对。可能有隐藏行列、工作表改名或无法可靠识别的公式。'};
  }
  const keys=new Set([...before.signatures.keys(),...after.signatures.keys()]);
  for(const place of keys){
    const a=before.signatures.get(place),b=after.signatures.get(place);
    if(a?.hash===b?.hash)continue;
    const kind=!a?'added':!b?'lost':'changed';
    report[kind]++;report.count++;
    if(report.changes.length<100)report.changes.push({place,kind,from:a?.range,to:b?.range});
  }
  return report;
}
const decimal=n=>String(n/100);
const csv=grid=>grid.map(row=>row.map(v=>/[",\n\r]/.test(v)?'"'+v.replaceAll('"','""')+'"':v).join(',')).join('\n');
function locations(job,old,rows,limit,reserve){
  const {daily,hotel}=require('./trip-costs.cjs');
  const targets=new Set([old,...rows.map(r=>r.was)]);
  const changed=rows.filter(r=>r.item);
  const room=changed.some(r=>hotel.test(r.item));
  const names=new Set(changed.map(r=>r.item));
  const units=new Set(changed.map(r=>r.unit));
  const moneyRules=require('./money-rules.cjs');
  const {people}=require('../ui/preflight.js').facts(moneyRules.entries(job).map(e=>e.text));
  const balance=Number.isSafeInteger(limit)?Math.abs(limit-old):null;
  const averages=people>0?new Set([1,10,100].map(q=>Math.round(old/(q*people))*q)):new Set();
  const planned=Number.isSafeInteger(reserve)?old-reserve:null;
  const matches=value=>{
    const line=String(value).normalize('NFKC').replace(/\*\*|__/g,'');
    const parts=daily(line)?.parts;
    const changedPart=parts?.find(p=>names.has(p.name)||room&&hotel.test(p.name));
    if(changedPart)return Math.max(0,line.indexOf(changedPart.name));
    const label=room&&/房价|房费|住宿|酒店|间夜|每间|每晚/.test(line)||
      changed.some(r=>line.includes(r.item));
    for(const m of line.matchAll(/(?:¥\s*)?[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d\d?)?\s*元?/g)){
      const amount=fen(m[0]);
      if(amount===null)continue;
      const before=line.slice(Math.max(0,m.index-20),m.index);
      const expressed=/[¥元]/.test(m[0]);
      const standalone=line.trim()===m[0].trim()||/^\s*\|/.test(line);
      if(targets.has(amount)&&(expressed||standalone||/(?:金额|总计|合计|预算|总费用)\s*[:=]?\s*$/.test(before))||
         label&&units.has(amount)&&(expressed||standalone)||
         averages.has(amount)&&/(?:人均|每人|均摊)[^，,。;；|]{0,10}$/.test(before)||
         balance===Math.abs(amount)&&/(?:余额|结余|剩余|还剩|余款|超支|超预算|超出预算|缺口|预算余)[^，,。;；|]{0,8}$/.test(before)||
         planned===amount&&/计划(?:开销|支出|花费)[^，,。;；|]{0,10}$/.test(before))return m.index;
    }
    return -1;
  };
  return job.product.files.filter(x=>/\.(docx|pptx|pdf|md|txt)$/i.test(x.name)).map(f=>{
    const hits=[],pages=[];
    let more=false;
    if(/\.pptx$/i.test(f.name)){
      try{
        for(const [i,p] of require('./powerpoint.cjs').layout(f.text).entries()){
          const cells=[p.title,...p.blocks.flatMap(b=>b.type==='table'?b.rows.map(r=>'|'+r.join('|')+'|'):
            [b.label?b.label+'：'+b.value:b.value])];
          if(!cells.some(value=>matches(value)>=0))continue;
          if(pages.length===16){more=true;break;}
          pages.push(i+1);
        }
      }catch{/* Older layouts may have no exact page reference. */}
    }
    for(const [i,line] of f.text.split(/\r?\n/).entries()){
      const at=matches(line);
      if(at<0)continue;
      if(hits.length===16){more=true;break;}
      const start=Math.max(0,at-28);
      hits.push({line:i+1,text:(start?'…':'')+line.slice(start,at+42).trim()+(line.length>at+42?'…':'')});
    }
    return {name:f.name,hits,...(pages.length?{pages}:{}),...(more?{more}:{})};
  });
}
function analyze(job,file,other,report,hasChanges){
  if(!hasChanges&&!report.count)return;
  const manual=why=>({why,documents:job.product.files.filter(f=>/\.(docx|pptx|pdf|txt|md)$/i.test(f.name)).map(({name})=>({name,hits:[]}))});
  if(other.multiple||other.errors||report.partial||report.count)
    return manual('工作表、公式或可见范围有变化，请手动检查各行金额、总计和配套文稿。');
  const [headers,...rows]=table(file.text,',');
  const {quantity:q,unit:u,amount:a,total:t,sum}=planGrid({name:file.name,headers,rows});
  if([q,u,a,t].some(k=>k<0)||new Set([q,u,a]).size!==3||t!==rows.length-1)
    return manual('无法唯一确定数量、单价和总计，请按原来的计算方式核对。');
  const values=other.values;
  if(values.length!==rows.length+1||other.fields.length!==headers.length||
    other.sourceRows.some((v,i)=>v!==i+1)||other.fields.some((v,i)=>v!==i)||headers.some((h,i)=>h!==values[0][i]))
    return manual('表头或行列位置已变，无法确认每项对应关系。');
  const changes=[],output=[headers];
  const itemColumn=headers.findIndex(h=>/^(?:项目|类别|费用项目|科目|名称|开支|费用项|支出项目)$/.test(h.trim()));
  const reserve=rows.filter(r=>/^(?:预备金|备用金|应急金|机动金)$/.test(r[itemColumn]?.trim()));
  let total=0;
  for(const [i,original] of rows.entries()){
    const row=values[i+1],next=[...original];
    if(original.some((v,k)=>k!==a&&(i===t||k!==q&&k!==u)&&v!==row[k]))
      return manual('还修改了名称、说明或其他单元格。为防止覆盖手改内容，请人工核对。');
    if(i===t){next[a]=decimal(total);output.push(next);break;}
    if(!/^\d{1,12}(?:\.\d{1,6})?$/.test(row[q])||!/^\d{1,12}(?:\.\d{1,2})?$/.test(row[u]))
      return manual('数量或单价含特殊单位、负值或空白，暂不推算。');
    const now=extended(row[q],row[u]),was=fen(original[a]);
    if(now==null||!Number.isSafeInteger(total+now))return manual('未能安全复算金额，请手动检查。');
    total+=now;next[q]=row[q];next[u]=row[u];next[a]=decimal(now);
    if(Number(original[q])!==Number(row[q])||fen(original[u])!==fen(row[u])){
      const cell=column(a)+(i+2),cached=fen(row[a]);
      const edited=[...(Number(original[q])!==Number(row[q])?[column(q)+(i+2)]:[]),...(fen(original[u])!==fen(row[u])?[column(u)+(i+2)]:[])];
      changes.push({cell,edited,was,now,delta:now-was,cached,item:original[itemColumn]?.trim(),unit:fen(original[u]),
        line:cell+'　'+row[q]+' × '+row[u]+' 元，行金额 '+money(was)+' → '+money(now)+'（'+signed(now-was)+'）'+(cached!==now?'，文件显示值还没同步':'')});
    }else if(fen(row[a])!==now&&row[a]!=='（公式未计算）'){
      return manual('还有其他行金额与数量、单价不一致，请手动核对。');
    }
    output.push(next);
  }
  if(!changes.length)return manual('没有明确的数量或单价变化，未另算总额。');
  const rules=require('./money-rules.cjs').rules(job),delta=total-sum;
  const cap=rules.unknown.some(r=>r.name==='总额')?null:rules.total;
  const many=job.product.files.filter(x=>/\.(xlsx|csv|tsv|json)$/i.test(x.name)).length>1;
  const warnings=[];
  const main=many?'仅复算这一张表。请自行核对其他表与项目总额。':cap&&total>cap.value?'超过'+(cap.hard?'上限':'目标')+' '+money(total-cap.value)+'，请核对。':'';
  if(main)warnings.push(main);
  if(!many&&rules.parts.length){
    require('./amounts.cjs').checkParts(rules,[{name:file.name,headers,rows:output.slice(1)}],
      [{name:file.name,totalRow:t,col:a}],(_title,ok,detail)=>{if(!ok)warnings.push(detail);},line=>warnings.push(line));
  }
  const warning=warnings.join('　');
  const documents=locations(job,sum,changes,many?undefined:cap?.value,reserve.length===1?fen(reserve[0][a]):null);
  const text=csv(output),result={sum,total,delta,warning,documents,
    totalLine:'本表合计 '+money(sum)+' → '+money(total)+'（'+signed(delta)+'）'+(fen(values[t+1][a])!==total?'，文件显示值还没同步':''),
    cells:changes.slice(0,16).map(c=>c.edited.join('、')+' → '+c.cell),totalCell:column(a)+(t+2),
    lines:changes.slice(0,16).map(c=>c.line),count:changes.length};
  if(text.length>48000)return {...result,why:'副本超出可安全另存的范围，请手动修改。'};
  result.digest=other.sha256;
  // Only reconstruct from the trusted source and validated numeric inputs.
  // Keep the actual export data inside the main process.
  Object.defineProperty(result,'source',{value:text});
  return result;
}
function compare(job,file,before,after,count){
  const report=formulas(before,after);
  let impact;
  try{impact=analyze(job,file,after,report,count);}
  catch{impact={why:'无法确认原表的计算规则。请人工核对各行金额、总计与配套文稿。',documents:[]};}
  return {formulas:report,impact};
}
function save(name,impact,stamp,parent){
  if(!impact?.source||!stamp||stamp!==impact.digest)throw Error('文件已变化，请重新查看修改后再另存。');
  const destination=localParent(parent);
  const base=path.basename(name,'.xlsx').slice(0,45);
  const filename=base+'-复算草稿-'+randomUUID().slice(0,8)+'.xlsx';
  const full=path.join(destination,filename);
  const bytes=spreadsheet(name,impact.source);
  const sheet=read(bytes);
  if(sheet.errors||!sheet.signatures.size)throw Error('无法验证重建的表格，请手动核对。');
  if(destination!==localParent(parent)||path.dirname(full)!==destination)throw Error('保存位置已变化。');
  fs.writeFileSync(full,bytes,{flag:'wx',mode:0o600,flush:true});
  if(!fs.readFileSync(full).equals(bytes))throw Error('副本未能读回，请检查保存位置。');
  return {filename,total:impact.total};
}
module.exports={read,formulas,compare,save};
