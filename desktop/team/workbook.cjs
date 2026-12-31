'use strict';
const {table}=require('./table.cjs');
const {examine,fen}=require('./amounts.cjs');
const {esc,xmlHeader,rel,main,column,relationships,officeZip}=require('./ooxml.cjs');
const size=s=>Array.from(s,c=>c.codePointAt(0)>255?2:1).reduce((n,a)=>n+a,0);
const clean=s=>s.normalize('NFKC').replace(/\s/g,'');
const qty=/^(?:数量|人数|份数|人次|件数|瓶数|单数|天数|次数|个数)(?:[(/][^()]{1,8}\)?)?$/;
const price=/^(?:含税)?单价(?:[(/]?元(?:\/[^()]+)?\)?)?$/;
const decimal=s=>/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(s)&&s.replace(/\D/g,'').length<=15?Number(s):null;
// Mirror Excel ROUND, including negative half-cent cases. Keep decimal
// quantities out of binary floating point until the comparison is complete.
function extended(quantity,unit){
  const q=clean(quantity),u=fen(unit);
  if(decimal(q)==null||u==null)return null;
  const [whole,fraction='']=q.replace(/^-/,'').split('.');
  const scale=10n**BigInt(fraction.length);
  const n=BigInt(whole+fraction)*BigInt(Math.abs(u));
  const rounded=Number((n*2n+scale)/(scale*2n));
  if(!Number.isSafeInteger(rounded))return null;
  return q.startsWith('-')!==(u<0)?-rounded:rounded;
}
function planGrid(data,check=(_,ok,reason)=>{if(!ok)throw Error(reason);},{skipSum=false}={}){
  const {headers,rows,name}=data;
  check(name+' 的工作表范围',rows.length>0&&rows.length<=50000&&headers.length<=150&&headers.length*(rows.length+1)<=150000&&
    headers.every(x=>x.length<=128)&&rows.every(row=>row.every(v=>v.length<=32767)),name+' 请使用一行表头和至少一行明细，最多 150 列、15 万个单元格。');
  const budget=/预算|经费|费用明细|报销/.test(name);
  // The cross-file acceptance pass records the same sum once; direct export also checks it.
  const sheet=examine(data,skipSum?()=>{}:check,()=>{});
  if(budget&&!sheet)check(name+' 的可计算金额列',false,name+' 请使用一列人民币金额、普通明细和一行合计。多级小计或多种币种应另表列明。');
  const fields=headers.map(clean),quantity=fields.findIndex(h=>qty.test(h)),unit=fields.findIndex(h=>price.test(h));
  const info={quantity,unit,amount:sheet?.col??-1,total:sheet?.totalRow??-1,sum:sheet?.sum};
  if(!sheet)return info;
  if(budget&&sheet.totalRow===-1)
    check(name+' 的合计行',false,name+' 请在最后一行写“合计”和全部明细的金额。');
  if(sheet.totalRow>=0)check(name+' 的合计位置',sheet.totalRow===rows.length-1,name+' 请把合计放在所有明细之后。');
  if(quantity<0||unit<0)return info;
  const mismatches=[];
  for(const [i,row] of rows.entries()){
    if(i===info.total)continue;
    const value=extended(row[quantity],row[unit]);
    if(value==null||value!==fen(row[info.amount]))mismatches.push(i+2);
  }
  check(name+' 的数量、单价与金额',!mismatches.length,name+' 第 '+mismatches.slice(0,6).join('、')+' 行请用数字填写数量及单价，并核对数量乘单价与金额（保留两位小数）。');
  return info;
}
const amountFormula=(q,p)=>'IF(COUNT('+q+','+p+')=2,ROUND('+q+'*'+p+',2),"缺数量或单价")';
function formatTable(data){
  const {headers,rows}=data,info=planGrid(data);
  const {quantity,unit,amount,total}=info;
  const typed=headers.map(v=>/^(?:人数|座位数|件数|总数|数目|数量|单价|份数|个数|次数|天数|计数|金额|费用|总价|人数合计|数量合计|得分|时长|分钟)(?:[(/].*)?$/.test(clean(v)));
  return [headers,...rows].map((row,i)=>row.map((v,k)=>{
    const n=i+1,footer=i&&total===i-1;
    if(!i)return {value:v,style:1};
    const money=k===amount||k===unit,number=money?fen(v):typed[k]||k===quantity?decimal(clean(v)):null;
    if(number===null)return {value:v,style:footer?5:0};
    const value=money?number/100:number;
    let formula;
    if(k===amount){
      const letter=column(k);
      if(footer&&n>2){
        const refs=letter+'2:'+letter+(n-1);
        formula='IF(COUNT('+refs+')=ROWS('+refs+'),ROUND(SUM('+refs+'),2),"请检查明细")';
      }else if(!footer&&quantity>=0&&unit>=0){
        const q=column(quantity)+n,p=column(unit)+n;
        formula=amountFormula(q,p);
      }
    }
    return {value,formula,style:money?(footer?6:formula?4:3):2};
  }));
}
const styles=xmlHeader+'<styleSheet xmlns="'+main+'">'+
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red](#,##0.00);0.00"/></numFmts>'+
  '<fonts count="3">'+['253C39','FFFFFF','12493E'].map((c,i)=>'<font>'+(i?'<b/>':'')+'<sz val="11"/><color rgb="FF'+c+'"/><name val="Microsoft YaHei"/></font>').join('')+'</fonts>'+
  '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
  ['15584B','FFF3CF','DAF0E7'].map(c=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+c+'"/><bgColor indexed="64"/></patternFill></fill>').join('')+'</fills>'+
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'+
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
  '<cellXfs count="7">'+[[0,0,0,'left'],[1,2,0,'center'],[0,3,0,'right'],[0,3,164,'right'],[0,0,164,'right'],[2,4,0,'left'],[2,4,164,'right']].map(([font,fill,fmt,align])=>
    '<xf numFmtId="'+fmt+'" fontId="'+font+'" fillId="'+fill+'" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1" applyNumberFormat="1"><alignment horizontal="'+align+'" vertical="center" wrapText="1"/></xf>').join('')+'</cellXfs>'+
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
function spreadsheet(name,text){
  const [headers,...rows]=table(text,',');
  const values=formatTable({name,headers,rows});
  const widths=headers.map((h,k)=>Math.min(58,Math.max(16,size(h)+7,...rows.map(r=>Math.max(...r[k].split('\n').map(size))+5))));
  const body=values.map((row,r)=>{
    const lines=Math.max(1,...row.map(({value},i)=>String(value).split('\n').reduce((count,s)=>count+Math.max(1,Math.ceil(size(s)/(widths[i]-3))),0)));
    const cells=row.map(({value,formula,style},c)=>{
      const address=column(c)+(r+1);
      const tag='<c r="'+address+'" s="'+style+'"';
      if(typeof value==='number')return tag+'>'+(formula?'<f>'+esc(formula)+'</f>':'')+'<v>'+value+'</v></c>';
      // Always store imported labels as literal text, including leading "=".
      return tag+' t="inlineStr"><is><t xml:space="preserve">'+esc(value.replace(/_x(?=[0-9a-f]{4}_)/gi,'_x005F_x'))+'</t></is></c>';
    });
    return '<row r="'+(r+1)+'" ht="'+(r?Math.min(408,9+18*lines):29)+'" customHeight="1">'+cells.join('')+'</row>';
  }).join('');
  const last=column(headers.length-1),tab=/预算/.test(name)?'预算明细':'数据明细';
  const end=values.at(-1).some(v=>v.style===6)?values.length-1:values.length;
  const sheet=xmlHeader+'<worksheet xmlns="'+main+'"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:'+last+values.length+'"/>'+
    '<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>'+
    '<sheetFormatPr defaultRowHeight="21"/><cols>'+widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+
    '</cols><sheetData>'+body+'</sheetData><autoFilter ref="A1:'+last+end+'"/>'+
    '<pageMargins left="0.35" right="0.35" top="0.55" bottom="0.55" header="0.2" footer="0.2"/>'+
    '<pageSetup paperSize="9" orientation="'+(widths.reduce((a,b)=>a+b,0)>96?'landscape':'portrait')+'" fitToWidth="1" fitToHeight="0"/></worksheet>';
  return officeZip('xl/workbook.xml',{
    'xl/workbook.xml':'spreadsheetml.sheet.main','xl/styles.xml':'spreadsheetml.styles','xl/worksheets/sheet1.xml':'spreadsheetml.worksheet'
  },{
    'xl/workbook.xml':xmlHeader+'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="'+tab+'" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1"/></workbook>',
    'xl/_rels/workbook.xml.rels':relationships([['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']]),
    'xl/worksheets/sheet1.xml':sheet,'xl/styles.xml':styles
  });
}
module.exports={amountFormula,planGrid,formatTable,spreadsheet,extended};
