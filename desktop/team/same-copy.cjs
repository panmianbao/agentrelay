'use strict';
// Compare authored text, before the renderer adds page numbers or page breaks.
// Preserve digits, punctuation, row order and cell boundaries.
function lines(text){
  return text.normalize('NFC').replace(/\r/g,'').split('\n').map(s=>s.trim())
    .filter(s=>s&&!/^(?:第\s*\d+\s*页(?:\s*[/共]\s*\d+\s*页?)?|---+|<!--\s*pagebreak\s*-->)$/i.test(s))
    .map(s=>s.replace(/^#{1,6}\s+/,'').replace(/\*\*|__/g,'').replace(/[ \t]+/g,' ').trim());
}
function excerpt(a,b){
  let pos=0;
  while(pos<Math.min(a.length,b.length)&&a[pos]===b[pos])pos++;
  const start=Math.max(0,pos-26);
  return [(start?'…':'')+a.slice(start,pos+56),(start?'…':'')+b.slice(start,pos+56)];
}
function verifyCopies(job,files,check,note){
  const words=files.filter(f=>/\.docx$/i.test(f.name));
  const prints=files.filter(f=>/\.pdf$/i.test(f.name));
  const source=[require('./carry.cjs').request(job),...(job.changes||[]).map(c=>c.text),...(job.replies||[]).map(r=>r.answer)].join('\n');
  const mentions=source.split(/[。；\n]/).filter(s=>/同稿|同一(?:份|版)?(?:正文|文稿|内容|稿)|一模一样|相同内容|正文一致|内容一致|内容相同|两份一致|打印稿|同版/.test(s));
  const pair=mentions.length&&!/不(?:要求|需要|用|必|是|要)(?:两份)?(?:同稿|内容一致)|独立(?:简版|版本)|无需同稿/.test(mentions.at(-1));
  for(const f of files.filter(x=>/\.(?:docx|pdf|md|txt)$/i.test(x.name))){
    const body=lines(f.text.split('\n').filter(line=>!/^#{1,6}\s+/.test(line.trim())).join('\n'));
    if(!body.length||/^#{1,6}\s+[^\n]+$/.test(f.text.trim())||body.every(v=>/^(?:稍后补充|待补充|待填写|未完待续|略|待定|占位|暂无内容|TODO|TBD)[。.…]*$/i.test(v)))
      check(f.name+' 的正文',false,f.name+' 只有标题或占位内容，请补充实际正文。');
  }
  for(const pdf of prints){
    const bound=job.requirements?.fileRules?.find(x=>x.name===pdf.name)?.sameAs;
    if(!pdf.sameAs&&!pair&&!bound)continue;
    if(bound&&pdf.sameAs&&pdf.sameAs!==bound)check(pdf.name+' 的原稿',false,pdf.name+' 引用了 '+pdf.sameAs+'，指定原稿是 '+bound+'，请重新生成。');
    const matching=words.find(d=>d.name.replace(/\.docx$/i,'')===pdf.name.replace(/\.pdf$/i,''));
    const ref=bound||pdf.sameAs?files.find(f=>f.name===(bound||pdf.sameAs)):matching||(words.length===1?words[0]:null);
    if(!ref){
      if(bound||pdf.sameAs||words.length||/Word|docx/i.test(source))check('同稿来源',false,pdf.name+' 无法确定对应的原稿，请写明 @同稿 和最终原稿文件名。');
      else note(pdf.name+' 缺少可对照的原稿，未能核查是否同稿。');
      continue;
    }
    const a=lines(ref.text),b=lines(pdf.text);
    let i=0;
    while(i<a.length&&i<b.length&&a[i]===b[i])i++;
    const [one,two]=excerpt(a[i]||'（缺少此段）',b[i]||'（缺少此段）');
    check(ref.name+' 与 '+pdf.name+' 同稿',i===a.length&&i===b.length,
      '同稿内容不一致，第 '+(i+1)+' 段，'+ref.name+' 为“'+one+'”，'+pdf.name+' 为“'+two+'”。请以最终正文重新生成 PDF，可用 @同稿 '+ref.name+'。');
  }
}
module.exports={verifyCopies,lines};
