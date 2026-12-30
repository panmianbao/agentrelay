'use strict';
const unique=items=>[...new Set(items)];
// RFC-style quoted fields, escaped quotes and CRLF, including line breaks inside cells.
function table(text,sep){
  const rows=[];let row=[],value='',quoted=false,closed=false;
  text=text.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n');
  for(let i=0;i<=text.length;i++){
    const c=text[i]??'\n';
    if(quoted){
      if(c==='"'){
        if(text[i+1]==='"'){value+='"';i++;}else{quoted=false;closed=true;}
      }else value+=c;
    }else if(c===sep||c==='\n'){
      row.push(value.trim());value='';closed=false;
      if(c==='\n'){if(row.length>1||row[0])rows.push(row);row=[];}
    }else if(closed&&c.trim())throw Error('引号后有多余字符');
    else if(c==='"'&&!value)quoted=true;
    else value+=c;
  }
  if(quoted||!rows.length||rows[0].some(x=>!x)||unique(rows[0]).length!==rows[0].length||
    rows.some(r=>r.length!==rows[0].length))throw Error('表头重复、列数不齐或引号未闭合');
  return rows;
}

module.exports={table};
