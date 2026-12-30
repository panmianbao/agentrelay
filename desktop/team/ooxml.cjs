'use strict';
// Minimal package layer for text-only Office Open XML. Never extracts archives
// or follows an external relationship. Only admitted parts are decompressed.
const {crc32,deflateRawSync,inflateRawSync}=require('node:zlib');
const xmlHeader='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const word='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const column=n=>{let s='';for(n++;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
function zip(parts){
  // Fixed timestamps keep the verified bytes stable across copies and restores.
  const records=[],index=[];let offset=0;
  for(const [key,val] of Object.entries(parts)){
    const name=Buffer.from(key),data=Buffer.from(val),chunk=deflateRawSync(data,{level:6});
    const head=Buffer.alloc(30),dir=Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50);head.writeUInt16LE(20,4);head.writeUInt16LE(0x800,6);
    head.writeUInt16LE(8,8);head.writeUInt16LE(33,12);head.writeUInt32LE(crc32(data),14);
    head.writeUInt32LE(chunk.length,18);head.writeUInt32LE(data.length,22);head.writeUInt16LE(name.length,26);
    dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(20,4);head.copy(dir,6,4,30);dir.writeUInt32LE(offset,42);
    records.push(head,name,chunk);index.push(dir,name);offset+=head.length+name.length+chunk.length;
  }
  const end=Buffer.alloc(22),directory=Buffer.concat(index);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(index.length/2,8);end.writeUInt16LE(index.length/2,10);
  end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...records,directory,end]);
}
function relationships(items){
  return xmlHeader+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    items.map(([kind,dest],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+kind+'" Target="'+esc(dest)+'"/>').join('')+'</Relationships>';
}
function officeZip(root,overrides,parts){
  const types=xmlHeader+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+
    Object.entries(overrides).map(([name,type])=>'<Override PartName="/'+esc(name)+'" ContentType="application/vnd.openxmlformats-officedocument.'+type+'+xml"/>').join('')+'</Types>';
  return zip({'[Content_Types].xml':types,'_rels/.rels':relationships([['officeDocument',root]]),...parts});
}
function bad(){throw Error('文件损坏、加密或不是受支持的普通办公文件。请在 WPS 或 Office 中另存一份后重试。');}
function archive(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<22||bytes.length>8*1024*1024)bad();
  const u16=i=>bytes.readUInt16LE(i),u32=i=>bytes.readUInt32LE(i);
  let end=bytes.length-22;
  while(end>=0&&bytes.length-end<=65557&&!(u32(end)===0x06054b50&&end+22+u16(end+20)===bytes.length))end--;
  if(end<0||bytes.length-end>65557||u32(end+4)!==0||u16(end+8)!==u16(end+10))bad();
  const count=u16(end+10),start=u32(end+16),files=new Map(),seen=new Set();
  if(count>512||start+u32(end+12)!==end)bad();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let p=start,total=0;
  for(let n=0;n<count;n++){
    if(p+46>end||u32(p)!==0x02014b50)bad();
    const len=u16(p+28),next=p+46+len+u16(p+30)+u16(p+32);
    if(!len||len>512||next>end)bad();
    const raw=bytes.subarray(p+46,p+46+len),name=decoder.decode(raw);
    const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),size=u32(p+20),expanded=u32(p+24),local=u32(p+42);
    if((flags&0x2041)||![0,8].includes(method)||seen.has(name.toLowerCase())||/[\x00-\x1f\\:]|(?:^|\/)\.\.?(?:\/|$)|^\//.test(name))bad();
    if(local+30>start||u32(local)!==0x04034b50||u16(local+8)!==method||u16(local+6)!==flags||
      u16(local+26)!==len||!raw.equals(bytes.subarray(local+30,local+30+len)))bad();
    const a=local+30+len+u16(local+28);
    if(a+size>start||expanded>8*1024*1024||(total+=expanded)>24*1024*1024)bad();
    if(/vbaProject|xl\/macrosheets|activeX/i.test(name))throw Error('无法读取含宏或活动控件的文件。请另存为不含宏的普通文件。');
    seen.add(name.toLowerCase());files.set(name,{a,size,expanded,method,crc});p=next;
  }
  if(p!==end||!files.has('[Content_Types].xml'))bad();
  return {has:key=>files.has(key),read(key){
    const entry=files.get(key);
    if(!entry)bad();
    const {a,size,expanded,method,crc}=entry;
    const source=bytes.subarray(a,a+size);
    let part;
    try{part=method?inflateRawSync(source,{maxOutputLength:expanded||1}):source;}catch{bad();}
    if(part.length!==expanded||crc32(part)!==crc)bad();
    let input;try{input=decoder.decode(part);}catch{bad();}
    if(/<!DOCTYPE|<!ENTITY|\0/i.test(input))bad();
    return input;
  }};
}
function scan(source,{open,text,close}){
  // Keep the CLI demo independent of desktop-only dependencies.
  const parser=require('sax').parser(true,{strictEntities:true,position:false});
  const stack=[];let tags=0;
  parser.onerror=bad;parser.ondoctype=bad;
  parser.onopentag=tag=>{
    if(stack.length>60||++tags>300000)bad();
    const name=tag.name.split(':').pop();
    open?.(name,tag.attributes,stack);stack.push(name);
  };
  parser.ontext=parser.oncdata=s=>text?.(s,stack);
  parser.onclosetag=()=>{const name=stack.pop();close?.(name,stack);};
  parser.write(source).close();
}
module.exports={xmlHeader,esc,rel,main,word,column,officeZip,relationships,archive,scan,bad};
