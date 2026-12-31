'use strict';
// Parse inert HTML. No DOM, script execution, resource loading or file reads.
const {parse}=require('parse5');
const ignored=new Set(['template','noscript','style','script','head','svg']);
function evidence(text){
  const root=parse(text),resources=[],grids=[],scripts=[];
  let table,row,cell,inBody=false;
  const body=[],stack=[root];
  while(stack.length){
    const n=stack.pop(),tag=n.tagName;
    if(tag==='body')inBody=true;
    if(tag==='script'||tag==='link'){
      const attrs=Object.fromEntries(n.attrs.map(a=>[a.name,a.value]));
      if(tag==='script'){
        const type=(attrs.type||'').trim().toLowerCase().split(';')[0];
        if(!type||/^(?:(?:text|application)\/(?:java|ecma)script|module)$/.test(type)){
          if(attrs.src!=null)resources.push({path:attrs.src,kind:'脚本',module:type==='module'});
          else scripts.push({source:n.childNodes.map(c=>c.value||'').join(''),module:type==='module'});
        }
      }else if(/(?:^|\s)stylesheet(?:\s|$)/i.test(attrs.rel||'')&&attrs.href!=null)
        resources.push({path:attrs.href,kind:'样式表'});
    }
    if(ignored.has(tag))continue;
    if(inBody){
      if(tag==='table'){table=[];grids.push(table);row=null;cell=null;}
      if(tag==='tr'&&table){row=[];table.push(row);cell=null;}
      if((tag==='th'||tag==='td')&&row){cell=[];row.push(cell);}
      if(tag==='table'||tag==='tr'||tag==='p'||tag==='div'||tag==='br'||tag==='li'||/^h[1-6]$/.test(tag||''))body.push('\n');
      if(tag==='td'||tag==='th')body.push(' | ');
      if(n.nodeName==='#text'){
        body.push(n.value);
        // Pop the active cell at its closing tag, so text outside a table
        // cannot become part of the last amount.
        if(cell)cell.push(n.value);
      }
      if(n.end==='cell'){cell=null;continue;}
      if(n.end==='row'){row=null;continue;}
      if(n.end==='grid'){table=null;continue;}
      if(tag==='td'||tag==='th')stack.push({end:'cell'});
      if(tag==='tr')stack.push({end:'row'});
      if(tag==='table')stack.push({end:'grid'});
    }
    const children=n.childNodes||[];
    for(let i=children.length-1;i>=0;i--)stack.push(children[i]);
  }
  return {body:body.join('').trim(),scripts,resources,tables:grids.filter(t=>t.length>1).map(t=>{
    const [headers,...rows]=t.map(r=>r.map(c=>c.join('').trim()));
    return {headers,rows};
  })};
}
module.exports={evidence};
