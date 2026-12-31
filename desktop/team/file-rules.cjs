'use strict';
const {nameOf}=require('./product.cjs');
const data=/\.(xlsx|csv|tsv|json)$/i;
const modes=['','joint','alternative','summary'];
const cells=['name','columns','numbers','sameAs'];
function fields(input={}){
  const out={};
  const extra=require('../ui/requests.js').additions(input.formats);
  if(extra.length)out.formats=extra;
  const counts=require('../ui/requests.js').countEdits(input.fileCounts);
  if(Object.keys(counts).length)out.fileCounts=counts;
  const mode=input.tableMode??'';
  if(!modes.includes(mode))throw Error('请选择多份预算表之间的关系。');
  if(mode)out.tableMode=mode;
  if(mode==='summary'&&input.summaryName){
    out.summaryName=nameOf(input.summaryName);
    if(!data.test(out.summaryName))throw Error('请用数据文件名指定汇总表。');
  }
  const entries=input.fileRules??[];
  if(!Array.isArray(entries)||entries.length>12)throw Error('最多为 12 份文件单独指定条件。');
  if(entries.length)out.fileRules=entries.map(entry=>{
    const row={};
    for(const field of cells){
      const raw=entry?.[field]??'';
      if(typeof raw!=='string'||raw.includes('\0')||raw.length>(field==='numbers'?700:field==='columns'?500:112))
        throw Error('请检查逐份核对的文件名、列名和数字。');
      row[field]=raw.trim();
    }
    row.name=nameOf(row.name);
    if(row.columns&&!data.test(row.name))throw Error('必备列只能指定到 Excel、CSV、TSV 或 JSON 文件。');
    if(row.sameAs){
      row.sameAs=nameOf(row.sameAs);
      if(!/\.pdf$/i.test(row.name)||!/\.(docx|md|txt)$/i.test(row.sameAs))throw Error('请为 PDF 指定 Word 或文本原稿。');
    }
    return row;
  });
  if(new Set(out.fileRules?.map(r=>r.name.toLowerCase())).size!==entries.length)
    throw Error('同一份文件请放在一起设置，不能重复。');
  return out;
}
function contract(job,explicit,names,types,columns){
  const {tableMode,summaryName,fileRules}=fields(job.requirements);
  const extra={};
  if(fileRules?.length){
    extra.fileRules=fileRules.map(({name,sameAs,columns,numbers})=>{
      const rules=explicit({columns,numbers});
      return {name,...(sameAs?{sameAs}:{}),columns:rules.columns,numbers:rules.numbers};
    });
    for(const {name,sameAs} of fileRules){
      if(!names.includes(name))names.push(name);
      if(sameAs&&!names.includes(sameAs))names.push(sameAs);
    }
  }
  if(summaryName&&!names.includes(summaryName))names.push(summaryName);
  if(names.length>12)throw Error('请将指定交付和逐份核对的文件合并到 12 个以内。');
  if(columns.length){
    const named=names.filter(n=>data.test(n));
    const forms=[...new Set([...types.filter(t=>data.test('.'+t)),...named.map(f=>f.split('.').at(-1).toLowerCase())])];
    // A single explicitly requested type is a stronger scope than any
    // additional table an AI might happen to produce.
    if(forms.length===1)extra.columnScope=named.length===1?{name:named[0]}:{type:forms[0]};
  }
  if(tableMode)extra.tableMode=tableMode;
  if(summaryName)extra.summaryName=summaryName;
  return extra;
}
function relation(job){
  const {tableMode,summaryName}=fields(job.requirements);
  if(tableMode)return {mode:tableMode,summaryName};
  const answers=require('./money-rules.cjs').entries(job);
  for(const {text} of answers.reverse()){
    if(!text)continue;
    const kinds=require('../ui/requests.js').moneyModes(text);
    if(kinds.length)return {mode:kinds.length===1?kinds[0]:''};
  }
  return {mode:''};
}
module.exports={fields,contract,relation};
