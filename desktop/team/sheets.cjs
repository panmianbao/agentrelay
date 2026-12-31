'use strict';
const {archive,scan,bad,column}=require('./ooxml.cjs');
const {createHash}=require('node:crypto');
const {amountFormula}=require('./workbook.cjs');
const signature=(kind,group,range,expression)=>createHash('sha256').update(JSON.stringify([kind,group,range,expression])).digest('hex');

// WPS and Excel can save identical row formulas as one shared master plus
// empty followers. Recognize only our exact, relative quantity × price rule.
// A missing cell, duplicate master, different column or unexpected expression
// leaves the entire group unnormalized. Never evaluate a workbook expression.
function recordGroup(groups,cell,letter,row){
  const id=cell.group;
  if(!/^(?:0|[1-9]\d{0,9})$/.test(id))return;
  if(groups.has(id)){
    const group=groups.get(id);
    if(!group||letter!==group.letter||row!==group.seen+1||row>group.end||cell.expression||cell.range)
      groups.set(id,null);
    else group.seen=row;
    return;
  }
  groups.set(id,null);
  const range=/^([A-Z]{1,3})([1-9]\d{0,4}):\1([1-9]\d{0,4})$/.exec(cell.range);
  if(!range||letter!==range[1]||row!==Number(range[2])||row<2||Number(range[3])<=row)return;
  const args=/^IF\(COUNT\(([A-Z]{1,3})\d+,([A-Z]{1,3})\d+\)/.exec(cell.expression);
  if(!args||new Set([letter,args[1],args[2]]).size!==3||
    cell.expression!==amountFormula(args[1]+row,args[2]+row))return;
  groups.set(id,{letter,start:row,seen:row,end:Number(range[3]),qty:args[1],unit:args[2]});
}
function normalizeGroups(groups,signatures){
  for(const group of groups.values()){
    if(!group||group.seen!==group.end)continue;
    for(let i=group.start;i<=group.end;i++){
      const sig=signatures.get(group.letter+i);
      sig.hash=signature('normal','','',amountFormula(group.qty+i,group.unit+i));
      sig.range='';
    }
  }
}
const hidden=v=>v!=null&&!/^(?:0|false|off)$/i.test(v);
const error=t=>{throw Error(t);};
function workbook(bytes){
  const book=archive(bytes),targets=new Map(),sheets=[],names=new Set();
  let hiddenSheets=0;
  scan(book.read('xl/_rels/workbook.xml.rels'),{open(n,a){
    if(n!=='Relationship'||a.TargetMode==='External'||!/\/worksheet$/.test(a.Type))return;
    const key=String(a.Target).replace(/^\/xl\//,'').replace(/^\.\//,'');
    if(!/^worksheets\/[\w.-]+\.xml$/i.test(key)||targets.has(a.Id)||!book.has('xl/'+key))bad();
    targets.set(a.Id,'xl/'+key);
  }});
  scan(book.read('xl/workbook.xml'),{open(n,a,stack){
    if(n!=='sheet'||stack.at(-1)!=='sheets')return;
    if(a.state&&a.state!=='visible'){hiddenSheets++;return;}
    const target=targets.get(a['r:id']||Object.entries(a).find(([k])=>k.endsWith(':id'))?.[1]);
    if(!target){hiddenSheets++;return;}
    if(typeof a.name!=='string'||!a.name.trim()||a.name.length>96||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(a.name)||names.has(a.name))bad();
    names.add(a.name);sheets.push({name:a.name,target});
  }});
  if(!sheets.length)error('没有可选的可见工作表。请另存为含普通单元格的 .xlsx 文件。');
  if(sheets.length>80)error('工作表超过 80 张，请将需要的工作表单独另存。');
  const shared=[];
  if(book.has('xl/sharedStrings.xml')){
    let value='';
    scan(book.read('xl/sharedStrings.xml'),{
      open(n){if(n==='si')value='';},
      text(s,stack){if(stack.at(-1)==='t'&&stack.includes('si')&&!stack.includes('rPh'))value+=s;},
      close(n){if(n==='si'){if(value.length>32767||shared.length>=100000)bad();shared.push(value);}}
    });
  }
  return {sheets:sheets.map(x=>x.name),hiddenSheets,
    select(index,view=false){
      if(!Number.isInteger(index)||!sheets[index])error('请重新选择可见的工作表。');
      return {...readSheet(book.read(sheets[index].target),shared,view),sheet:sheets[index].name,sheetIndex:index};
    }};
}
function readSheet(xml,shared,view){
  const hiddenCols=new Set(),rows=[],sourceRows=[],used=new Set();
  let row,cell,rowId=0,col=-1,skip=false,hiddenRows=0,formulas=0,cells=0,expanded=0,dates=false;
  const masks=[],signatures=new Map(),groups=new Map();
  let incomplete=false,errors=false;
  scan(xml,{
    open(n,a,stack){
      if(n==='sheetFormatPr'&&hidden(a.zeroHeight))error('该表默认隐藏行。请只将需要的可见区域复制为普通工作表后再导入。');
      if(n==='col'&&(hidden(a.hidden)||a.width!=null&&Number(a.width)===0)){
        const min=Number(a.min),max=Number(a.max);
        if(!Number.isInteger(min)||!Number.isInteger(max)||min<1||min>max||max>16384)bad();
        for(let k=min-1;k<Math.min(max,150);k++)hiddenCols.add(k);
      }
      if(n==='row'&&stack.at(-1)==='sheetData'){
        const next=Number(a.r||rowId+1);
        if(!Number.isInteger(next)||next<=rowId||next>1048576)bad();
        rowId=next;skip=hidden(a.hidden)||a.ht!=null&&Number(a.ht)===0;if(skip)hiddenRows++;
        row=new Map();col=-1;
      }
      if(n==='c'&&row&&stack.at(-1)==='row'){
        const ref=a.r&&/^([A-Z]{1,3})(\d+)$/.exec(a.r);
        if(a.r&&(!ref||Number(ref[2])!==rowId))bad();
        const k=ref?[...ref[1]].reduce((m,c)=>m*26+c.charCodeAt(0)-64,0)-1:col+1;
        if(k<=col||k>16383||++cells>160000)bad();
        col=k;if(skip||hiddenCols.has(k))return;
        cell={type:a.t||'n',raw:'',formula:false,style:a.s};
      }
      if(cell&&n==='f'){
        if(cell.formula||stack.at(-1)!=='c')incomplete=true;
        cell.formula=true;
        if(view){
          cell.expression='';
          cell.kind=a.t||'normal';
          cell.group=a.si||'';
          cell.range=/^\$?[A-Z]{1,3}\$?\d{1,7}(?::\$?[A-Z]{1,3}\$?\d{1,7})?$/.test(a.ref||'')?a.ref:'';
          if(a.ref&&!cell.range||!['normal','array','shared','dataTable'].includes(cell.kind))incomplete=true;
        }
      }
    },
    text(s,stack){
      if(view&&cell?.formula&&stack.at(-1)==='f'){
        if(cell.expression.length+s.length>32767)incomplete=true;
        else cell.expression+=s;
      }
      if(cell&&(stack.at(-1)==='v'||(stack.at(-1)==='t'&&stack.includes('is')&&!stack.includes('rPh'))))cell.raw+=s;
    },
    close(n){
      if(n==='c'&&cell){
        if(view&&cell.formula){
          if(!cell.expression.trim()&&!['shared','dataTable'].includes(cell.kind))incomplete=true;
          const hash=signature(cell.kind,cell.group,cell.range,cell.expression);
          if(cell.kind==='shared')recordGroup(groups,cell,column(col),rowId);
          // Never expose or evaluate formulas, hyperlinks or external references.
          // Display only an A1 range from a simple SUM, never arbitrary formula text.
          const simple=/\bSUM\(\s*(\$?[A-Z]{1,3}\$?\d{1,7}:\$?[A-Z]{1,3}\$?\d{1,7})\s*\)/i.exec(cell.expression);
          signatures.set(column(col)+rowId,{hash,range:cell.range||simple?.[1]||'',uncached:!cell.raw});
        }
        if(cell.type==='e')errors=true;
        let {type,raw,formula,style}=cell;cell=null;
        const blocked=formula||type==='e';
        if(type==='s'&&!blocked){
          if(!/^\d+$/.test(raw)||shared[Number(raw)]===undefined)bad();
          raw=shared[Number(raw)];
        }else if(type==='b')raw=raw==='1'?'TRUE':'FALSE';
        if(blocked){
          formulas++;raw=view&&type!=='e'?raw||'（公式未计算）':'（公式或错误值）';
        }
        if(!raw.trim())return;
        if(col>=150)error('有内容的单元格超出前 150 列。请只保留需要的列后重试。');
        if(type==='n'&&style&&style!=='0')dates=true;
        if(raw.length>32767||(expanded+=raw.length)>6*1024*1024)error('工作表内容太多，请减少行列再试。');
        row.set(col,{raw,blocked});used.add(col);
      }
      if(n==='row'&&row){
        if(!skip&&row.size){
          if(rows.length>=50001)error('工作表超过 50,000 条数据，请分段另存。');
          rows.push(row);sourceRows.push(rowId);
        }
        row=null;cell=null;
      }
    }
  });
  if(!rows.length)error('这张工作表没有可读内容，请换一张。');
  const fields=[...used].filter(i=>!hiddenCols.has(i)).sort((a,b)=>a-b);
  if(!fields.length||fields.length*rows.length>300000)error('这张表范围太大或没有可见列，请选择较小的普通工作表。');
  const values=rows.map(r=>{masks.push(fields.map(k=>!!r.get(k)?.blocked));return fields.map(k=>r.get(k)?.raw??'');});
  const warnings=[];
  if(hiddenRows||hiddenCols.size)warnings.push('已排除隐藏行和隐藏列。');
  if(formulas)warnings.push(view?'公式显示文件中保存的结果，未重新计算，可能已过期。':'公式和错误值不能发送。请取消对应行列，或复制并粘贴为数值后再导入。');
  if(dates&&!view)warnings.push('数字使用单元格原值。日期、带前导零的编号请先改为文本，再核对预览。');
  if(view&&!incomplete&&!errors&&!hiddenRows&&!hiddenCols.size)normalizeGroups(groups,signatures);
  if(view)return {values,sourceRows,fields,warnings,signatures,incomplete:incomplete||!!hiddenRows||!!hiddenCols.size,errors};
  const columns=values.shift().map(x=>x.trim()),mask=masks.shift();
  if(!values.length||columns.some((x,i)=>!x||x.length>128||mask[i])||new Set(columns).size!==columns.length)
    error('请用第一行非空数据作表头，每列填写唯一的普通名称，下方至少有一行数据。可换另一张工作表。');
  const headerRow=sourceRows.shift();
  return {rows:values,columns,masks,sourceRows,headerRow,letters:fields.map(column),warnings};
}
module.exports={workbook};
