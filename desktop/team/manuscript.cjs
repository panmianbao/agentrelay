'use strict';
// Model input is text, never executable markup or Office binary data.
// Both renderers use these same sections. Links and images stay inert.
const {esc,xmlHeader,word,rel,relationships,officeZip,archive,scan}=require('./ooxml.cjs');
const strip=s=>s.replace(/\*\*([^*\n]+)\*\*/g,'$1').replace(/\x60([^\x60\n]+)\x60/g,'$1').replace(/\\\|/g,'|').trim();
function parts(name,text){
  const result=[],lines=text.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n').split('\n');
  const cells=line=>line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(strip);
  let title=false;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();if(!line||/^[-*_]{3,}$/.test(line))continue;
    const match=/^(#{1,5})\s+(.+)/.exec(line);
    if(match){
      const level=match[1].length;
      const type=level===1&&!result.length?'title':level<=2?'h2':'h3';
      if(type==='title')title=true;
      result.push({type,value:strip(match[2])});continue;
    }
    if(line.includes('|')&&lines[i+1]?.includes('|')&&cells(lines[i+1]).every(s=>/^:?-{2,}:?$/.test(s))){
      const rows=[cells(line)];i++;
      while(lines[i+1]?.includes('|'))rows.push(cells(lines[++i]));
      if(rows[0].length<=12&&rows[0].length>=2&&rows.every(r=>r.length===rows[0].length)){
        result.push({type:'table',rows});continue;
      }
      for(const r of rows)result.push({type:'p',value:r.join('　')});
      continue;
    }
    const list=/^(?:[-*+]\s+|\d+[.)、]\s*)/.test(line),lead=/^\*\*([^*]+?)\*\*\s*(.*)/.exec(line);
    result.push({type:list?'item':'p',value:strip(line.replace(/^[-*+]\s+/,'– ')),...(lead?{lead:strip(lead[1])}:{})});
  }
  if(!title)result.unshift({type:'title',value:name.split('/').at(-1).replace(/\.[^.]+$/,'')});
  return result;
}
const numeric=s=>/^(?:[¥￥]?\s*-?\d[\d,.]*(?:%|元|人|个|份|瓶|分钟)?|[—–-])$/.test(s);
function columnSizes(rows,available){
  const raw=rows[0].map((header,k)=>{
    const longest=Math.max(...rows.map(r=>Array.from(r[k]).reduce((a,c)=>a+(c.charCodeAt(0)>255?1:0.6),0)));
    const cap=rows.length>1&&rows.slice(1).every(r=>!r[k]||numeric(r[k]))?10:34;
    return Math.max(5,Math.min(cap,Math.ceil(longest)+2));
  });
  const sum=raw.reduce((a,b)=>a+b,0);
  const widths=raw.map(n=>Math.floor(n*available/sum));
  widths[widths.length-1]+=available-widths.reduce((a,b)=>a+b,0);
  return widths;
}
// Keep short sign-in sheets and scorecards together. Let longer tables
// repeat their header on the next page, including when edited in Word.
const compactRows=rows=>rows.length<=12&&rows.flat().join('').length<420&&rows.every(row=>row.every(cell=>cell.length<100));
function tableBlock(rows){
  const together=compactRows(rows),wide=rows[0].length>8;
  const widths=columnSizes(rows,9360);
  const grid='<w:tblGrid>'+widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join('')+'</w:tblGrid>';
  const edges=['top','left','bottom','right','insideH','insideV'].map(n=>'<w:'+n+' w:val="single" w:sz="4" w:color="D9D9D9"/>').join('');
  const cells=rows.map((row,i)=>{
    const header=i===0,short=row.every(v=>v.length<200),keep=header||(together&&i+1<rows.length);
    return '<w:tr><w:trPr>'+(short?'<w:cantSplit/>':'')+(header?'<w:tblHeader/>':'')+'</w:trPr>'+
      row.map((s,k)=>{
        const right=header?/单价|人数|数量|价格|金额|得分|合计/.test(s):numeric(s);
        const fill=header?'E2EDEB':i%2?'FFFFFF':'F6F8F8';
        return '<w:tc><w:tcPr><w:tcW w:w="'+widths[k]+'" w:type="dxa"/><w:shd w:val="clear" w:fill="'+fill+'"/><w:vAlign w:val="center"/></w:tcPr>'+
          '<w:p><w:pPr>'+(keep?'<w:keepNext/>':'')+'<w:spacing w:after="0" w:before="0" w:line="262" w:lineRule="auto"/><w:jc w:val="'+(right?'right':'left')+'"/></w:pPr>'+
          '<w:r><w:rPr>'+(header||row[0]==='合计'?'<w:b/>':'')+'<w:sz w:val="'+(wide?19:21)+'"/></w:rPr><w:t xml:space="preserve">'+esc(s)+'</w:t></w:r></w:p></w:tc>';
      }).join('')+'</w:tr>';
  }).join('');
  return '<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>'+edges+
    '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar>'+['top','left','bottom','right'].map(x=>'<w:'+x+' w:w="75" w:type="dxa"/>').join('')+
    '</w:tblCellMar></w:tblPr>'+grid+cells+'</w:tbl>';
}
const styleMap={title:'Title',h2:'Heading1',h3:'Heading2',p:'Normal',item:'ListParagraph'};
const font='<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/>';
const styles=xmlHeader+'<w:styles xmlns:w="'+word+'">'+
  [['Normal','Normal',24],['Title','Title',36],['Heading1','heading 1',30,0],['Heading2','heading 2',26,1],['ListParagraph','List Paragraph',24]].map(([id,name,sz,outline])=>{
    const basic=id==='Normal',heading=sz>24;
    return '<w:style w:type="paragraph" w:styleId="'+id+'"'+(basic?' w:default="1"':'')+'><w:name w:val="'+name+'"/>'+
      (basic?'':'<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>')+'<w:qFormat/><w:pPr>'+
      (heading?'<w:keepNext/><w:keepLines/>':'')+'<w:widowControl/><w:spacing w:before="'+(outline!=null?240:0)+'" w:after="120" w:line="264" w:lineRule="auto"/>'+
      (id==='ListParagraph'?'<w:ind w:left="330" w:hanging="280"/>':'')+(outline!=null?'<w:outlineLvl w:val="'+outline+'"/>':'')+'</w:pPr>'+
      '<w:rPr>'+font+(heading?'<w:b/>':'')+'<w:color w:val="000000"/><w:sz w:val="'+sz+'"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:style>';
  }).join('')+'</w:styles>';
function documentFile(name,text){
  const run=(s,bold=false)=>'<w:r>'+(bold?'<w:rPr><w:b/></w:rPr>':'')+'<w:t xml:space="preserve">'+esc(s)+'</w:t></w:r>';
  const body=parts(name,text).map(({type,value,rows,lead})=>{
    if(type==='table')return tableBlock(rows);
    return '<w:p><w:pPr><w:pStyle w:val="'+styleMap[type]+'"/></w:pPr>'+
      (lead&&value.startsWith(lead)?run(lead,true)+run(value.slice(lead.length)):run(value))+'</w:p>';
  }).join('');
  const xml=xmlHeader+'<w:document xmlns:w="'+word+'" xmlns:r="'+rel+'"><w:body>'+body+
    '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/>'+
    '<w:pgMar w:top="1440" w:right="1273" w:bottom="1440" w:left="1273" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const footer=xmlHeader+'<w:ftr xmlns:w="'+word+'"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:fldSimple w:instr="PAGE">'+run('1')+'</w:fldSimple></w:p></w:ftr>';
  return officeZip('word/document.xml',{
    'word/document.xml':'wordprocessingml.document.main','word/styles.xml':'wordprocessingml.styles','word/footer1.xml':'wordprocessingml.footer'
  },{'word/document.xml':xml,'word/styles.xml':styles,'word/footer1.xml':footer,
    'word/_rels/document.xml.rels':relationships([['styles','styles.xml'],['footer','footer1.xml']])});
}

function page(name,text){
  const blocks=parts(name,text);
  const content=blocks.map(({type,value,rows,lead})=>{
    if(type==='table'){
      const widths=columnSizes(rows,1000).map(n=>'<col style="width:'+n/10+'%">').join('');
      const lines=rows.map((row,i)=>'<tr>'+row.map(v=>i?'<td'+(numeric(v)?' class="num"':'')+'>'+esc(v)+'</td>':'<th>'+esc(v)+'</th>').join('')+'</tr>');
      return '<table class="'+(compactRows(rows)?'short':'long')+(rows[0].length>8?' wide':'')+'"><colgroup>'+widths+'</colgroup><thead>'+lines[0]+'</thead><tbody>'+lines.slice(1).join('')+'</tbody></table>';
    }
    const tag=({title:'h1',h2:'h2',h3:'h3',item:'p',p:'p'})[type];
    const s=lead&&value.startsWith(lead)?'<b>'+esc(lead)+'</b>'+esc(value.slice(lead.length)):esc(value);
    return '<'+tag+(type==='item'?' class="item"':'')+'>'+s+'</'+tag+'>';
  }).join('');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'"><title>'+esc(blocks[0].value)+'</title><style>'+
    '@page{size:A4;margin:19mm 18mm 21mm;@bottom-center{content:counter(page);font:9pt Arial;color:#47615a}}'+
    '*{box-sizing:border-box}body{margin:0;color:#233537;font:11pt/1.64 "Microsoft YaHei","Noto Sans CJK SC",sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}'+
    'h1,h2,h3{line-height:1.38;break-after:avoid;break-inside:avoid;color:#113f3d}h1{margin:0 0 14pt;font-size:20pt}h2{font-size:15pt;margin:16pt 0 7pt}h3{font-size:12pt;margin:12pt 0 5pt}'+
    'p{margin:0 0 6pt;white-space:pre-wrap;orphans:2;widows:2}.item{padding-left:1.6em;text-indent:-1.4em}'+
    'table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:10pt;line-height:1.48;margin:7pt 0 10pt}table.wide{font-size:9.5pt}table.wide :is(th,td){padding:5pt 3pt}table.short{break-inside:avoid}p:has(+ table){break-after:avoid}thead{display:table-header-group;break-after:avoid}'+
    'td,th{padding:5pt 6pt;border:0.6pt solid #cbd8d8;vertical-align:top;white-space:pre-wrap}th{background:#e2edeb;text-align:left}tr{break-inside:avoid}tr:nth-child(even){background:#f5f8f7}.num{text-align:right}'+
    '</style></head><body>'+content+'</body></html>';
}
function readDocument(bytes){
  let s='',line='';
  scan(archive(bytes).read('word/document.xml'),{
    open(n){if(n==='br')line+='\n';if(n==='tab')line+='\t';},
    text(v,stack){if(stack.at(-1)==='t'&&!stack.includes('del'))line+=v;},
    close(n,stack){
      if(n==='p'){s+=line+(stack.includes('tc')?' ':'\n');line='';}
      if(n==='tc')s=s.replace(/ $/,'')+'\t';
      if(n==='tr')s=s.replace(/\t$/,'')+'\n';
      if(s.length+line.length>150000)throw Error('预览过长，请用本机办公软件打开。');
    }
  });
  return s.trim();
}
module.exports={documentFile,readDocument,page,parts};
