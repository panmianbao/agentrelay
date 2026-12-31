'use strict';
// A deck is always composed from plain copy. File paths, markup, images and
// PowerPoint packages supplied by a model are never imported or executed.
const {parts}=require('./manuscript.cjs');
const W=960,H=540,M=54,span=W-M*2;
const noData='请为 .pptx 提供完整内容。首行写 # 封面标题，之后每一页用 ## 页标题，下一行写正文或表格。不能只交提纲。';
function reject(message=noData){throw Error(message);}
function units(s){
  let n=0;
  for(const c of s){
    if(/[\u0300-\u036f\u200d\ufe0f]/u.test(c))continue;
    n+=/[iIl1 .,:;!|'()]/.test(c)?.39:/[mwMW@%&#]/.test(c)?1.01:/[ -~]/.test(c)?.71:1.06;
  }
  return n;
}
// Conservative line estimates leave room for CJK fallback and punctuation.
// Split long paragraphs on sentence boundaries rather than slicing UTF-16.
function lineCount(s,width,size){
  const cap=width/size;
  let lines=1,row=0;
  for(const m of s.matchAll(/[a-zA-Z0-9_\-.,]+|./gu)){
    let u=units(m[0]);
    if(row&&row+u>cap){lines++;row=0;}
    if(u>cap){const n=Math.ceil(u/cap)-1;lines+=n;u-=n*cap;}
    row+=u;
  }
  return lines;
}
function chunks(value){
  if(units(value)<135)return [value];
  const result=[];
  let pending='';
  for(const m of value.matchAll(/[^。；！？!?]+[。；！？!?]?|./gu)){
    const v=m[0];
    if(pending&&units(pending+v)>130){result.push(pending);pending='';}
    if(units(v)>145){
      if(pending){result.push(pending);pending='';}
      let segment='';
      for(const [token] of v.matchAll(/[¥￥$]?\d+(?:[,.:\/-]\d+)*(?:元|人|日|%|天|晚)?|[A-Za-z]+|./gu)){
        if(units(token)>124)reject('PPT 中有过长且无法换行的词，请简化或分段。');
        if(units(segment+token)>124&&!/[\p{M}\ufe0f\u200d，。；、]/u.test(token)){result.push(segment);segment='';}
        segment+=token;
      }
      pending=segment;
    }else pending+=v;
  }
  if(pending)result.push(pending);
  return result.map(x=>x.trim()).filter(Boolean);
}
function parse(text){
  const s=text.trim().replace(/\r\n?/g,'\n');
  if(!/^# [^\s#]/.test(s)||!/^## [^\s#]/m.test(s)||
    /^(?:\s*(?:\x60{3}|~~~|@同稿|UEsDB|data:image|<\??(?:html|svg|script|iframe|xml|body|img|object|!DOCTYPE)\b))|!\[.*?\]\(/im.test(s))reject();
  // Reject malformed tables here, before the general document parser could
  // flatten a ragged grid to text and lose its editable cells.
  const lines=s.split('\n');
  for(let i=0;i<lines.length;i++){
    if(!/^\s*\|/.test(lines[i]))continue;
    if(!/^\s*\|?\s*:?-{2,}/.test(lines[i+1]||''))reject('PPT 表格请使用 Markdown 表头、分隔行和等列数据行。');
    let columns=0;
    for(;i<lines.length&&/^\s*\|/.test(lines[i]);i++){
      const cells=lines[i].trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/);
      if(columns&&columns!==cells.length)reject('PPT 表格列数不一致，请按表头补齐。');
      columns=cells.length;
    }
    i--;
  }
  const slides=[];
  for(const b of parts('演示文稿.pptx',s)){
    if(b.type==='title'||b.type==='h2'){
      if(!b.value||units(b.value)>42)reject('PPT 页标题过长，请用较短的标题，把说明放到下一行。');
      slides.push({title:b.value,body:[]});continue;
    }
    if(b.type==='table'&&(b.rows.length<2||b.rows[0].length>7||b.rows[0].some(x=>!x)))
      reject('PPT 的表格应包含 2 到 7 列、有内容的表头和至少一行数据。');
    if(!slides.length||b.type!=='table'&&(!b.value||/^(?:待补充|此处插入.*|略|TODO|TBD|[.。…]+)$/i.test(b.value)))reject();
    slides.at(-1).body.push(b);
  }
  if(slides.length<2||slides.slice(1).some(p=>!p.body.some(x=>x.type!=='h3')))reject();
  return slides;
}
const number=/^[¥￥$]?\s*[+\-]?[\d,.]+(?:%|元|人|天|晚|个|份|间|次)?$/;
function grid(rows){
  const font=17;
  const widths=rows[0].map((v,i)=>{
    const values=rows.map(r=>units(r[i]));
    const numeric=rows.slice(1).every(r=>!r[i]||number.test(r[i]));
    const widest=Math.max(...values);
    const least=Math.min(10,Math.max(3,values[0],numeric?widest:0));
    return {numeric,least:least*font+20,weight:(numeric?2.5:5)+Math.min(30,Math.max(0,widest-least))};
  });
  const min=widths.reduce((n,w)=>n+w.least,0);
  const extra=widths.reduce((n,w)=>n+w.weight,0);
  const fit=widths.map(w=>min>span?span*w.least/min:w.least+(span-min)*(extra?w.weight/extra:1/widths.length));
  const heights=rows.map(r=>Math.max(...r.map((v,i)=>lineCount(v,fit[i]-19,font)))*25+12);
  if(heights[0]>90||heights.some(h=>h>195))reject('PPT 表格单元格过长，请简化内容或将长说明另起一段。');
  return {type:'table',font,widths:fit,numeric:widths.map(w=>w.numeric),rows,heights};
}
// Keep the same type size. Tighter padding is enough for some single-page
// tables. Otherwise minimize the tallest segment without adding more pages.
function paginate(table,available,limit){
  const a=table.heights;
  const total=a.reduce((n,h)=>n+h,0);
  if(total<=available)return [a.length];
  if(total-a.length*6<=available){
    table.heights=a.map(h=>h-6);
    return [a.length];
  }
  function split(cap){
    const result=[];
    let used=a[0],start=1;
    for(let i=1;i<a.length;i++){
      if(used+a[i]>Math.min(cap,result.length?limit:available)){
        if(i===start)return null;
        result.push(i);start=i;used=a[0];
      }
      if(used+a[i]>cap)return null;
      used+=a[i];
    }
    return [...result,a.length];
  }
  let best=split(limit);
  if(!best)reject('PPT 表格的行太高，请缩短文字。');
  if(best.length>80)reject('PPT 排版后超过 80 页，请精简或拆成多份。');
  let lo=a[0],hi=limit;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2),group=split(mid);
    if(group&&group.length<=best.length){hi=mid;best=group;}
    else lo=mid+1;
  }
  return best;
}
function paragraph(type,value,hasTable){
  const strong=type==='h3';
  const v=value.replace(/^–\s+/,'');
  const label=!strong&&/^([^｜|：:]{1,9})\s*[｜|：:]\s*(.{2,})$/u.exec(v);
  // A colon inside a time, ratio or URL belongs to the text. An earlier
  // real heading (“集合：下午约15:00”) may still be styled independently.
  const colon=label&&/[:：]/.test(v[label[1].length]);
  const literal=colon&&(/[0-9０-９]\s*$/.test(label[1])&&/^[0-9０-９]/.test(label[2])||/^\/\//.test(label[2]));
  const paired=label&&!literal&&!/^\d+$/.test(label[1])&&units(label[1])<=6.8;
  const font=strong?21:hasTable?17.5:20;
  const copy=paired?label[2]:v;
  const lines=lineCount(copy,span-(paired?162:0),font);
  return {type:'text',value:copy,label:paired?label[1].trim():'',font,strong,h:Math.ceil(lines*font*1.48+7)};
}
function layout(text){
  const [first,...sections]=parse(text);
  const pages=[];
  const push=page=>{
    if(pages.length>=80)reject('PPT 排版后超过 80 页，请精简或拆成多份。');
    pages.push(page);
  };
  const intro=first.body;
  const cover= {cover:true,title:first.title,blocks:[]};
  const measure=units(first.title);
  const font=measure>21?39:Math.max(39,Math.min(50,Math.floor((span-10)/measure)));
  cover.font=font;
  cover.titleHeight=Math.ceil(lineCount(first.title,span,font)*font*1.39+9);
  push(cover);
  if(intro.some(b=>b.type==='table')||intro.length>3||intro.reduce((n,b)=>n+lineCount(b.value,span,20.5),0)>5||cover.titleHeight>162&&intro.length>1)
    sections.unshift({title:first.title,body:intro});
  else cover.blocks=intro.map(b=>({type:'text',value:b.value.replace(/^–\s+/,''),font:20.5,h:Math.ceil(lineCount(b.value,span,20.5)*31+8)}));
  for(const {title,body} of sections){
    const hasTable=body.some(b=>b.type==='table');
    const titleFont=units(title)>24?30:32;
    const titleHeight=46*lineCount(title+'（续）',span-90,titleFont)+6;
    const top=42+titleHeight+22;
    const limit=H-41-top,gap=hasTable?10:14;
    let page,filled=0,sectionPage=0;
    function next(){
      page={title,top,font:titleFont,titleHeight,blocks:[],continuation:++sectionPage};
      push(page);filled=0;
    }
    next();
    function space(){return limit-filled-(page.blocks.length?gap:0);}
    function place(block){
      if(block.h>space()&&page.blocks.length)next();
      if(block.h>space())reject('PPT 内容过密，请把长段落拆成几页。');
      filled+=block.h+(page.blocks.length?gap:0);
      page.blocks.push(block);
    }
    for(const b of body){
      if(b.type!=='table'){
        for(const value of chunks(b.value)){
          const p=paragraph(b.type,value,hasTable);
          if(p.strong&&space()<p.h+72&&page.blocks.length)next();
          place(p);
        }
        continue;
      }
      const table=grid(b.rows);
      if(page.blocks.length&&space()<table.heights[0]+table.heights[1])next();
      const groups=paginate(table,space(),limit);
      let cursor=1;
      for(const end of groups){
        const rows=[table.rows[0],...table.rows.slice(cursor,end)];
        const heights=[table.heights[0],...table.heights.slice(cursor,end)];
        place({...table,rows,heights,h:heights.reduce((v,h)=>v+h,0)});
        cursor=end;
        if(cursor<b.rows.length)next();
      }
    }
  }
  for(const page of pages){
    const n=page.blocks.length;
    const occupied=page.blocks.reduce((v,b)=>v+b.h,0);
    if(page.cover){
      const start=Math.floor((H-(occupied+page.titleHeight+(n?26:0)+Math.max(0,n-1)*9))/2);
      if(start<24)reject('请缩短 PPT 封面说明，详细内容另起一页。');
      page.titleY=start;
      let y=start+page.titleHeight+26;
      for(const b of page.blocks){b.y=y;y+=b.h+9;}
    }else{
      page.titleY=36;
      const room=H-41-page.top-occupied;
      const gap=Math.min(33,Math.floor(room/Math.max(1,n-1)));
      let y=page.top+Math.min(40,Math.floor((room-gap*(n-1))*.3));
      for(const b of page.blocks){b.y=y;y+=b.h+gap;}
    }
  }
  return pages;
}
module.exports={W,H,M,span,layout};
