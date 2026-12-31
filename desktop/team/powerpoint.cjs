'use strict';
// Small PresentationML writer for the application's own, offline layout.
// All titles, body paragraphs and cells stay native and individually editable.
const {xmlHeader,esc,rel,relationships,officeZip,archive,scan}=require('./ooxml.cjs');
const {W,H,M,span,layout}=require('./slide-layout.cjs');
const ns='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+rel+'" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const root='ppt/presentation.xml',type='presentationml.';
const ink='123A40',text='19393E',paper='FAFBF8',accent='067264',soft='DCF1E8',muted='557375',light='ABF1DA';
const emu=pt=>Math.round(pt*12700);
const solid=c=>'<a:solidFill><a:srgbClr val="'+c+'"/></a:solidFill>';
const fonts='<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/>';
const scheme={dk1:'152E32',lt1:'FFFFFF',dk2:ink,lt2:paper,accent1:accent,accent2:'B36132',accent3:'3970AD',accent4:'C3A344',accent5:'577A70',accent6:'815986',hlink:'0563C1',folHlink:'765890'};
const colorMap='bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" '+Object.keys(scheme).slice(4).map(k=>k+'="'+k+'"').join(' ');
const ph='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const theme=xmlHeader+'<a:theme '+ns+' name="AgentRelay"><a:themeElements><a:clrScheme name="松青">'+
  Object.entries(scheme).map(([k,v])=>'<a:'+k+'><a:srgbClr val="'+v+'"/></a:'+k+'>').join('')+
  '</a:clrScheme><a:fontScheme name="雅黑"><a:majorFont>'+fonts+'</a:majorFont><a:minorFont>'+fonts+'</a:minorFont></a:fontScheme>'+
  '<a:fmtScheme name="简洁"><a:fillStyleLst>'+ph.repeat(3)+'</a:fillStyleLst><a:lnStyleLst>'+
  [6350,12700,19050].map(w=>'<a:ln w="'+w+'">'+ph+'<a:prstDash val="solid"/></a:ln>').join('')+
  '</a:lnStyleLst><a:effectStyleLst>'+'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)+
  '</a:effectStyleLst><a:bgFillStyleLst>'+ph.repeat(3)+'</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
const tree='<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'+
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const map='<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const master=xmlHeader+'<p:sldMaster '+ns+'><p:cSld>'+tree+'</p:spTree></p:cSld><p:clrMap '+colorMap+'/>'+
  '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'+
  '<p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>';
const blank=xmlHeader+'<p:sldLayout '+ns+' type="blank" preserve="1"><p:cSld name="空白">'+tree+'</p:spTree></p:cSld>'+map+'</p:sldLayout>';
const transform=(x,y,w,h,tag='a:xfrm')=>'<'+tag+'><a:off x="'+emu(x)+'" y="'+emu(y)+'"/><a:ext cx="'+emu(w)+'" cy="'+emu(h)+'"/></'+tag+'>';
const props=(id,name)=>'<p:cNvPr id="'+id+'" name="'+esc(name)+'"/>';
function para(value,size,color,bold=false,align='l'){
  const sz=Math.round(size*100);
  return '<a:p><a:pPr marL="0" marR="0" indent="0" algn="'+align+'" latinLnBrk="1" hangingPunct="0">'+
    '<a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>'+
    '<a:r><a:rPr lang="zh-CN" altLang="en-US" sz="'+sz+'" b="'+(bold?1:0)+'" dirty="0">'+solid(color)+fonts+
    '</a:rPr><a:t>'+esc(value)+'</a:t></a:r><a:endParaRPr lang="zh-CN" sz="'+sz+'"/></a:p>';
}
function box(id,name,x,y,w,h,value,size,color,bold=false,align='l'){
  return '<p:sp><p:nvSpPr>'+props(id,name)+'<p:cNvSpPr txBox="1"/><p:nvPr>'+(name==='标题'?'<p:ph type="title"/>':'')+
    '</p:nvPr></p:nvSpPr><p:spPr>'+transform(x,y,w,h)+'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>'+
    '<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" rtlCol="0"><a:noAutofit/></a:bodyPr>'+
    '<a:lstStyle/>'+para(value,size,color,bold,align)+'</p:txBody></p:sp>';
}
const noBorders=['L','R','T','B'].map(side=>'<a:ln'+side+' w="0"><a:noFill/></a:ln'+side+'>').join('');
function grid(id,b){
  const columns=b.widths.map(emu);
  columns[columns.length-1]+=emu(span)-columns.reduce((a,c)=>a+c,0);
  const out=b.rows.map((row,i)=>{
    const total=/^(?:全队|费用|预算|总)?(?:合计|总计|汇总)/.test(row[0]);
    const fill=i===0?ink:total?soft:i%2?'EDF3F0':'FFFFFF';
    return '<a:tr h="'+emu(b.heights[i])+'">'+row.map((s,c)=>
      '<a:tc><a:txBody><a:bodyPr wrap="square"/><a:lstStyle/>'+
      para(s,b.font,!i?'FFFFFF':total?ink:text,!i||total,b.numeric[c]?'r':'l')+
      '</a:txBody><a:tcPr marL="101600" marR="101600" marT="25400" marB="25400" anchor="ctr">'+noBorders+
      solid(fill)+'</a:tcPr></a:tc>').join('')+'</a:tr>';
  }).join('');
  return '<p:graphicFrame><p:nvGraphicFramePr>'+props(id,'表格 '+(id-1))+'<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'+
    transform(M,b.y,span,b.h,'p:xfrm')+'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">'+
    '<a:tbl><a:tblPr firstRow="1" bandRow="0"/><a:tblGrid>'+columns.map(w=>'<a:gridCol w="'+w+'"/>').join('')+
    '</a:tblGrid>'+out+'</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
}
const pageNo=(i,n)=>String(i).padStart(2,'0')+' / '+String(n).padStart(2,'0');
function slide(page,num,count){
  const {cover,title,titleY,titleHeight,font,blocks}=page;
  let id=2;
  const titleText=title+(page.continuation>1?'（续）':'');
  let data=box(id++,'标题',M,titleY,span-(cover?0:80),titleHeight,titleText,font,cover?'FFFFFF':ink,true);
  for(const [n,b] of blocks.entries()){
    if(b.type==='table'){data+=grid(id++,b);continue;}
    if(b.label)data+=box(id++,'小标题 '+(n+1),M,b.y,149,b.h,b.label,b.font,accent,true);
    const inset=b.label?162:0;
    data+=box(id++,'正文 '+(n+1),M+inset,b.y,span-inset,b.h,b.value,b.font,cover?light:b.strong?accent:text,!!b.strong);
  }
  if(!cover)data+=box(id++,'页码',W-M-72,47,72,25,pageNo(num,count),13,muted,false,'r');
  return xmlHeader+'<p:sld '+ns+'><p:cSld><p:bg><p:bgPr>'+solid(cover?ink:paper)+'<a:effectLst/></p:bgPr></p:bg>'+
    tree+data+'</p:spTree></p:cSld>'+map+'</p:sld>';
}
function presentation(text){
  const pages=layout(text);
  const files={
    [root]:xmlHeader+'<p:presentation '+ns+'><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>'+
      pages.map((_,i)=>'<p:sldId id="'+(256+i)+'" r:id="rId'+(2+i)+'"/>').join('')+
      '</p:sldIdLst><p:sldSz cx="'+emu(W)+'" cy="'+emu(H)+'" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels':relationships([['slideMaster','slideMasters/slideMaster1.xml'],...pages.map((_,i)=>['slide','slides/slide'+(i+1)+'.xml'])]),
    'ppt/theme/theme1.xml':theme,
    'ppt/slideMasters/slideMaster1.xml':master,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels':relationships([['slideLayout','../slideLayouts/slideLayout1.xml'],['theme','../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml':blank,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels':relationships([['slideMaster','../slideMasters/slideMaster1.xml']])
  };
  const kinds={[root]:type+'presentation.main','ppt/theme/theme1.xml':'theme',
    'ppt/slideMasters/slideMaster1.xml':type+'slideMaster','ppt/slideLayouts/slideLayout1.xml':type+'slideLayout'};
  pages.forEach((page,i)=>{
    const key='slide'+(i+1)+'.xml';
    files['ppt/slides/'+key]=slide(page,i+1,pages.length);
    kinds['ppt/slides/'+key]=type+'slide';
    files['ppt/slides/_rels/'+key+'.rels']=relationships([['slideLayout','../slideLayouts/slideLayout1.xml']]);
  });
  return officeZip(root,kinds,files);
}
function fail(){throw Error('无法核实 PPTX 的页面或文字。请重新生成可编辑的演示文稿。');}
// Read only the main part and page relationships under ppt/slides/. Macros,
// links, media, embedded objects and arbitrary paths are never opened.
function readSlides(bytes,{generated=false}={}){
  const zip=archive(bytes),order=[],targets=new Map();
  if(!zip.read('[Content_Types].xml').includes('presentationml.presentation.main+xml'))fail();
  scan(zip.read(root),{open(name,a,parent){
    if(name==='sldId'&&parent.at(-1)==='sldIdLst')order.push(a['r:id']);
  }});
  if(!order.length||order.length>100||new Set(order).size!==order.length)fail();
  scan(zip.read('ppt/_rels/presentation.xml.rels'),{open(name,a){
    if(name!=='Relationship'||a.Type!==rel+'/slide')return;
    const dest=a.Target?.replace(/^\/ppt\//,'');
    if(a.TargetMode==='External'||!/^slides\/slide\d+\.xml$/.test(dest)||targets.has(a.Id))fail();
    targets.set(a.Id,'ppt/'+dest);
  }});
  if(new Set(order.map(id=>targets.get(id))).size!==order.length)fail();
  if(generated){
    for(const part of ['_rels/.rels','ppt/slideMasters/slideMaster1.xml','ppt/slideMasters/_rels/slideMaster1.xml.rels',
      'ppt/slideLayouts/slideLayout1.xml','ppt/slideLayouts/_rels/slideLayout1.xml.rels','ppt/theme/theme1.xml']){
      scan(zip.read(part),{open(k,a){if(a.TargetMode==='External')fail();}});
    }
  }
  let count=0;
  return order.map((id,i)=>{
    const target=targets.get(id);
    if(!target)fail();
    if(generated&&(target!=='ppt/slides/slide'+(i+1)+'.xml'||!zip.read('ppt/slides/_rels/slide'+(i+1)+'.xml.rels').includes('slideLayout1.xml')))fail();
    const paragraphs=[];
    let line='',rootTag=false,frames=0,tables=0;
    scan(zip.read(target),{
      open(k,a,stack){
        if(!stack.length)rootTag=k==='sld';
        if(k==='sp')frames++;
        if(k==='tbl')tables++;
        if(k==='p')line='';
        if(k==='br')line+='\n';
        if(generated&&['oleObj','blip','pic','hlinkClick','videoFile','externalData'].includes(k))fail();
      },
      text(s,stack){
        if(stack.at(-1)==='t'&&stack.includes('txBody')&&stack.includes('spTree')){
          if((count+=s.length)>220000)fail();
          line+=s;
        }
      },
      close(k){if(k==='p'&&line.trim())paragraphs.push(line.trim());}
    });
    if(!rootTag||generated&&(!paragraphs.length||!frames))fail();
    return {paragraphs,frames,tables};
  });
}
function verify(bytes,text){
  const pages=layout(text),actual=readSlides(bytes,{generated:true});
  if(pages.length!==actual.length)fail();
  for(const [i,p] of pages.entries()){
    const expected=[p.title+(p.continuation>1?'（续）':'')];
    for(const b of p.blocks){
      if(b.type==='table')expected.push(...b.rows.flat().filter(Boolean));
      else{if(b.label)expected.push(b.label);expected.push(b.value);}
    }
    if(!p.cover)expected.push(pageNo(i+1,pages.length));
    if(actual[i].tables!==p.blocks.filter(b=>b.type==='table').length||
      JSON.stringify(actual[i].paragraphs)!==JSON.stringify(expected.map(v=>v.trim())))fail();
  }
  return pages.length;
}
module.exports={layout,presentation,readSlides,verify};
