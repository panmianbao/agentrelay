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
// Headings and empty numbered sections do not constitute the requested
// document. A one-line notification, an outline or a blank form can be valid.
function emptyOutline(body,request,name){
  if(/(?:只(?:写|做|交|要|需|给)|仅(?:要|交|需|列|给)|提供|交付|生成|写|做|需要|制作|给我|整理)[^，。；;!?\n]{0,16}(?:提纲|大纲|目录|标题|空表|空白|模板|框架)(?!以外)/.test(request)&&
     !/(?:不要|不只|不能|不交|不能只|请勿|不接受|无需|禁止|不需要).{0,10}(?:提纲|大纲|目录|标题|空白|模板|框架)|补齐正文|需要正文|填入内容|写出全文/.test(request))return false;
  const lines=body.normalize('NFKC').split(/\r?\n/).map(s=>s.trim().replace(/\*\*/g,'')).filter(Boolean);
  const numbered=/^(?:第[一二三四五六七八九十\d]+[章节部分条]|[一二三四五六七八九十\d]+[、.．]|[(（][一二三四五六七八九十\d]+[)）])\s*[\p{Letter} ]{1,14}[:：]?$/u;
  const heading=/^#{1,6}\s+\S/;
  const title=s=>heading.test(s)||s===name.split('/').pop().replace(/\.[^.]+$/,'')||
    /^[\p{Letter}0-9 ]{1,30}(?:方案|计划书|计划|策划书|攻略|策划案|活动通知|工作报告|说明书|行程|报告|总结|文稿|提纲|大纲)[:：]?$/u.test(s);
  if(!lines.length)return true;
  if(lines.length===1)return title(lines[0])&&!/请于|时间|地点|见面|集合|[\d一二三四五六日天]+[月日点时]|周[一二三四五六日天]/.test(lines[0]);
  if(!title(lines[0])&&!numbered.test(lines[0]))return false;
  const headings=lines.slice(1);
  return headings.every(s=>heading.test(s)||numbered.test(s))&&
    !headings.some(s=>/(?:[。，；！!？?]|集合|点见|请于|[0-9]+[:点月日时])/.test(s));
}
// Static signals only. Never load a script, instantiate a VM or open the page.
function interaction(text,files){
  const markup=text.replace(/<!--[\s\S]*?-->/g,'');
  const code=[];
  for(const tag of markup.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){
    if(/\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|importmap|text\/(?:plain|template))/i.test(tag[1]))continue;
    const src=/\bsrc\s*=\s*["']?([^'"\s>]+)/i.exec(tag[1])?.[1];
    if(src){
      if(/^https?:\/\//i.test(src))return 'remote';
      const file=files.find(f=>f.name===src.replace(/^\.\//,'')&&/\.[cm]?js$/i.test(f.name));
      if(file)code.push(file.text);
    }else code.push(tag[2]);
  }
  const html=markup.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/ig,'');
  if(/\bon(?:click|keydown|keyup|keypress|pointerdown|touchstart|mousedown|input|change|submit)\s*=\s*["']?\s*[\w$.]+\s*(?:\+\+|--|\(|[+\-*/]?=)/i.test(html))return 'inline';
  if(/<input\b[^>]*\btype\s*=\s*["']?(?:radio|checkbox)/i.test(html)&&/:checked\b/.test(html)||
      /<a\b[^>]*href\s*=\s*["']?#[\w-]+/i.test(html)&&/:target\b/.test(html))return 'declarative';
  const js=code.join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n\r]*/g,' ');
  if(/(?:\baddEventListener\s*\(\s*[^,\n]+,|\bon(?:click|key(?:down|up|press)|pointer\w+|mouse\w+|touch\w+|input|change|submit)\s*=|\b(?:getGamepads|requestAnimationFrame|setInterval|setTimeout)\s*\(|\b(?:keyPressed|mousePressed|touchStarted|draw|setup)\s*\(|\bnew\s+(?:Phaser\.Game|Game)\s*\()/i.test(js))
    return 'script';
  return '';
}
function gameplay(files,request,check,note){
  if(!/贪吃蛇|网页(?:版)?(?:小|互动)?游戏|小游戏|游戏.{0,15}(?:游玩|运行|可玩|能玩|操作|计分|键盘|方向键|互动)|(?:能玩|可玩|直接玩|互动|制作|编写|做|写).{0,10}游戏/.test(request))return;
  if(template(request,'html')||/(?:仅|只|无需|不必|不用|不需要|不要)(?:要|做|给|展示|交付|包含|写|做成|制作|实现|提供|支持|可|可运行的|能)?(?:游戏)?(?:玩法介绍|玩法说明|介绍|展示|静态|原型|界面|海报|截图|交互|操作|游戏逻辑|游玩|能玩|可玩|运行)|(?:游戏|贪吃蛇)(?:的)?(?:介绍|宣传|教程|说明书?|攻略|报名|规则说明)(?:页|网站|网页|文档)/.test(request))return;
  const pages=files.filter(f=>/\.html$/i.test(f.name));
  if(!pages.length)return;
  const signals=pages.map(f=>interaction(f.text,files));
  if(signals.some(k=>k&&k!=='remote'))return;
  if(signals.includes('remote')){
    note('游戏依赖外部脚本，操作逻辑尚未核对。请确认来源后在隔离环境试玩。');
    return;
  }
  check('游戏交互内容',false,'游戏网页缺少可识别的操作逻辑。只有说明、按钮或空画布还不能玩，请补充实际控制和游戏逻辑。程序未运行代码。');
}
function inspect(source,request,check,note){
  const {name,body,ext}=source;
  if(!['docx','pptx','html','pdf','txt','md'].includes(ext)||template(request,ext))return;
  if(['docx','md','pdf','txt'].includes(ext)&&emptyOutline(body,request,name)){
    check(name+' 的正文',false,name+' 只有标题或空提纲，缺少实际正文。请补充内容后再提交。');
    return;
  }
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
module.exports={inspect,gameplay};
