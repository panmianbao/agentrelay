'use strict';
// Reject an empty promise without requiring a minimum word count. A short
// notification may be finished. A blank form or teaser may be the request.
const waiting=/(?:内容|正文|文稿|资料|页面|本页|本章|细节|功能|游戏|文档|材料)?(?:尚在|仍在|正在|还在|即将|暂未|尚未)?(?:准备中|更新中|开发中|制作中|整理中|待(?:补全|完善|补充|撰写|添加|编写|填写|填充|上线|开发|定)|尚未完成|暂未完成|未完待续|暂无内容|暂未开放|敬请期待|稍后(?:更新|补充|提供|上线)|后续(?:补充|完善|更新)|此处(?:填写|插入)|仅为占位|占位符?|coming\s+soon|\b(?:todo|tbd|tba)\b)/i;
function template(request,ext){
  const instruction=request.split(/[，,。；;、\n]|(?:以及|和|与|另)(?=一|另|[a-zA-Z]|做|给|写|空白|预告|生成|提供|交|需要)/).findLast(t=>/空白模板|占位页|占位稿|预告页|空白表|留空模板|待填写的模板|空白表单|只(?:显示|写|放|包含).{0,12}(?:敬请期待|准备中)/.test(t));
  if(!instruction||/(?:不要|不用|不必|请勿|不能|禁止|别|参考|取代|替换|去掉|取消)/.test(instruction))return false;
  // A requested empty sign-up sheet is not permission to leave a second
  // file empty. Match the format within the instruction, not the project.
  const hints={docx:/Word|docx|文档/i,pptx:/PPT|PowerPoint|演示文稿|幻灯片/i,
    html:/HTML|网页|预告页|占位页/i,pdf:/PDF/i,txt:/TXT|纯文本/i,md:/Markdown/i,xlsx:/Excel|xlsx|空白表/i};
  const named=Object.keys(hints).filter(k=>hints[k].test(instruction));
  return named.length===0||named.includes(ext);
}
function inspect(source,request,check,note){
  const {name,body,ext}=source;
  if(!['docx','pptx','html','pdf','txt','md'].includes(ext)||template(request,ext))return;
  const prose=body.normalize('NFKC').replace(/^#{1,6}\s+.*$/gm,'')
    .replace(/[*_#>]+/g,'').replace(/[\u200b-\u200f\ufeff]/g,'').trim();
  const sentences=prose.split(/[\n。！？!?；;]+/).map(x=>x.trim()).filter(Boolean);
  const gaps=sentences.filter(x=>waiting.test(x));
  if(!gaps.length)return;
  // Ignore a title before the notice, never headlines in a long page.
  const complete=sentences.filter(s=>!waiting.test(s)&&!/^[-:| \t]+$/.test(s));
  const htmlIntro=ext==='html'&&complete.length<=1&&complete[0]?.length<=24;
  const onlyPlaceholder=(!complete.length||htmlIntro)&&gaps.every(line=>line.length<64)&&
    !gaps.some(line=>/(?:[0-9一二三四五六七八九十]+[:点月日时]|请到|欢迎参加|集合|报名截止)/.test(line));
  if(onlyPlaceholder){
    check(name+' 的实际内容',false,name+' 只有占位说明，请补交实际内容。'+
      (ext==='html'&&/游戏|贪吃蛇/.test(request)?'需要可操作的游戏，不能只写“敬请期待”。':'请补齐正文后再提交。'));
  }else note(name+' 有部分文字可能待补充，请核实是否已写完。');
}
module.exports={inspect};
