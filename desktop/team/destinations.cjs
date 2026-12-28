'use strict';
// A chosen location belongs to the OS profile. Never open or write to a
// user-supplied path from project JSON, a restored workspace or the renderer.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {checkFolder,folderFor}=require('./product.cjs');

function localParent(dir){
  if(typeof dir!=='string'||!path.isAbsolute(dir)||(process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(dir)))
    throw Error('请选择本机磁盘上的文件夹。');
  const resolved=path.resolve(dir);
  for(let p=resolved;p!==path.dirname(p);p=path.dirname(p))checkFolder(p);
  return resolved;
}
function destinations(profile,workspace){
  const hash=text=>createHash('sha256').update(text).digest('hex');
  const base=path.join(profile,'destinations');
  const key=job=>hash(JSON.stringify([process.platform==='win32'?workspace.toLowerCase():workspace,
    job.id,job.created,job.copyId]));
  const cache=new Map();
  function lookup(job){
    if(!job.copyId)return;
    const id=key(job);
    if(!cache.has(id)){
      let parent;
      try{
        checkFolder(base);
        const src=path.join(base,id+'.json');
        const info=fs.lstatSync(src);
        if(info.isFile()&&info.size<32768){
          const meta=JSON.parse(fs.readFileSync(src,'utf8'));
          if(path.isAbsolute(meta.parent)&&meta.folder===folderFor(meta.parent,job))parent=meta.parent;
        }
      }catch{}
      cache.set(id,parent);
    }
    return cache.get(id);
  }
  return {
    remember(job,parent){
      const id=key(job);
      fs.mkdirSync(base,{recursive:true,mode:0o700});
      checkFolder(base);
      fs.writeFileSync(path.join(base,id+'.json'),JSON.stringify({parent,folder:folderFor(parent,job)}),
        {mode:0o600,flag:'wx',flush:true});
      cache.set(id,parent);
    },
    folder(job,def){try{return folderFor(lookup(job)||def,job);}catch{return '';}},
    resolve(job,def){const parent=lookup(job);return parent?localParent(parent):def;}
  };
}
module.exports={destinations,localParent};
