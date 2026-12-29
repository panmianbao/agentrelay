'use strict';
// Shared by the composer and the local acceptance rules. Never start a call,
// change a request or read a file when interpreting the text.
const DeliveryIntent=(()=>{
  const categories={
    word:['Word','可打印网页','html','文档'],excel:['Excel','CSV 表格','csv','表格'],
    pdf:['PDF','可打印网页','html','打印稿'],ppt:['PPT','可打印网页','html','演示稿']
  };
  const ext={doc:'word',docx:'word',docm:'word',xls:'excel',xlsx:'excel',xlsm:'excel',
    ppt:'ppt',pptx:'ppt',pptm:'ppt',pdf:'pdf',word:'word',excel:'excel',powerpoint:'ppt'};
  const tokens=/(?<![a-z0-9])(?:word|excel|pptx?|powerpoint|pdf|docx?|xlsx?)\b|\.(?:doc[xm]?|xls[xm]?|ppt[xm]?|pdf)\b/ig;
  const want=/(?:交付|制作|另存为|写成|保存为|改成|导出|生成|整理为|写一|转成|转为|输出|附上|提供|需要|给我|给出|做成|做一|发我|打印|想要|要一|文件名|必交|创建)/;
  const skip=/(?:不必|不需要|不要求|不想要|不应|不用|无需|不要|(?<!分)别|不生成|不交付|不输出|禁止|不导出|不提供|不做|不含|不支持|参考|读取|读入|从|根据|基于|使用|已有|现有|导入|输入|模板|附件|例子|例如|原文件|分析|查看|解析|打开|示例|例如|提取|讲解|介绍|学习|教程|如何|怎么|兼容|研究|比较)/;
  const list=s=>s.split(/[\n，,、；;]+/).map(x=>x.trim()).filter(Boolean);
  const unique=l=>[...new Set(l)];
  function quantity(text){
    const unit=/(?:^|[^\d])([1-9]|1[0-2]|[一二两三四五六七八九十])\s*[份张个]\s*(?:新的?|独立的?)?\s*$/.exec(text)?.[1];
    return !unit?1:unit==='两'?2:Number(unit)||'零一二三四五六七八九十'.indexOf(unit);
  }
  function wanted(text,pos,token){
    const before=text.slice(Math.max(0,pos-100),pos).split(/[。！？，,；;\n]/).at(-1);
    const after=text.slice(pos+token.length,pos+token.length+32).split(/[。！？，,；;\n]/)[0];
    // A mention can describe an input or a format that is explicitly excluded.
    const tail=before.split(/(?:但是|但|而是|改为|再|之后|然后|只要|只需|只交付)/).at(-1);
    if(skip.test(tail)){
      const last=Array.from(tail.matchAll(new RegExp(skip,'g'))).at(-1);
      if(/^(?:不|无需|别|禁止)/.test(last[0])||!want.test(tail.slice(last.index+last[0].length)))return false;
    }
    if(/^\s*(?:(?:可以|可|能|也能|支持)\s*(?:直接)?(?:打开|读取?|导入|查看|编辑)(?:的|格式)|(?:文件|文档|报告|表格|演示文稿|工作簿|提纲|表)?\s*(?:作为参考|为参考|为例|作为模板|为模板|用作参考|仅作参考|转换?为|转换?成|另存为|导出为))/.test(after))return false;
    if(/^\s*(?:无需|不必|不要|不用|不需要|不要求|仅作|作为|转为|转成|模板中|中(?:的|读取|提取)|里(?:的|读取|提取)|文件里|(?:文件)?(?:怎么|如何)|操作方法|使用方法|格式教程|教程|公式|函数|技巧|可打开的|能打开的|兼容的|打开的|另存为)/.test(after))return false;
    if(/(?:把|将|用)\s*[^，。]*$/.test(tail)&&/(?:改为|转为|转成|转换|变成|导出为|写成|整理成)/.test(after))return false;
    if(/(?:用|以)\s*$/.test(tail)&&/^\s*(?:制作|做|输出|生成|撰写|写一|给出|给我|提交)/.test(after))return true;
    if(/(?:填写|解释|告诉我|教我|总结|提取|分析|核对|审阅|阅读|检查|读一下|解读|比较|怎么|为何|如何|能否|支持|打开|导入|来自|用)\s*(?:这[份个张]|一个|一份|我的)?\s*$/.test(tail)&&!want.test(tail))return false;
    return token.startsWith('.')||want.test(tail)||/(?:方案|文件|文档|报告|表格|预算|版本|演示|格式|清单|幻灯片|手册|课件|通知|稿|简报|计划书|明细|表|结果)/.test(after)||
      /(?:份|个|张|和|或|及|同时|要|来|需|有|加上|\+|、|再|与)\s*$/.test(before)||!tail.trim()||!after.trim();
  }
  function office(brief='',names=''){
    const required=list(names);
    const groups=new Set(),explicit=new Set(),named=new Map(),counts=new Map();
    function replace(source,mandatory){
      return source.replace(tokens,(token,pos)=>{
        const key=ext[token.replace(/^\./,'').toLowerCase()];
        if(!key||!mandatory&&!wanted(source,pos,token))return token;
        const [label,desc,suffix]=categories[key];
        groups.add(key);
        if(mandatory)explicit.add(key);
        const count=quantity(source.slice(Math.max(0,pos-18),pos));
        counts.set(key,Math.max(counts.get(key)||1,count));
        if(token[0]==='.'){
          const left=source.slice(0,pos).split(/[\n，,。；;、\s“「《"=：:]/).at(-1)
            .split(/(?:一份|一张|一个|提交|输出|导出|交付|生成|给我|保存为|命名为|以及|和|与|再做|提供)/).at(-1);
          if(left)named.set(key,unique([...(named.get(key)||[]),left+'.'+suffix]));
          return '.'+suffix;
        }
        return desc;
      });
    }
    let nextNames=replace(names,true);
    const nextBrief=replace(brief,false);
    const choices=Array.from(groups,key=>{
      const [label,desc,suffix,stem]=categories[key];
      return {label,desc,suffix,stem,key};
    });
    if(choices.length){
      const converted=required.length?list(nextNames):outputs(brief).names;
      for(const {key,suffix,stem} of choices){
        if(explicit.has(key))continue;
        const files=named.get(key)||[];
        if(!files.length&&required.some(v=>v.toLowerCase().endsWith('.'+suffix)))continue;
        for(let n=files.length;n<counts.get(key);n++)files.push(stem+(n?n+1:'')+'.'+suffix);
        for(const file of files)if(!converted.includes(file))converted.push(file);
      }
      nextNames=unique(converted).join('，');
    }
    return {choices,nextBrief,nextNames};
  }
  function outputs(text=''){
    const names=[],types=[],counts={};
    const pattern=/(?:^|[^a-zA-Z\d_.:/\\-])([a-zA-Z\d_][a-zA-Z\d_./-]{0,99}\.(?:md|txt|tsv|csv|json|html|css|js|cjs|mjs|jsx|ts|tsx|py|java|go|rs|sql|xml|vue|yaml|yml|toml|c|cpp|h|cs))(?=$|[^a-zA-Z0-9_])/gi;
    for(const m of text.matchAll(pattern)){
      const prefix=text.slice(0,m.index+1).split(/[。！？\n；，,]/).at(-1);
      if(/(?:输入|参考|读取|例子|例如|比如|忽略|不要|不需要|无需|改掉|原文件|根据|基于|分析|导入|使用)[^，。]{0,24}$/.test(prefix)&&
        !/(?:输出|导出|写为|写|另存为|生成|交付|文件名)[^，。]{0,12}$/.test(prefix))continue;
      names.push(m[1]);
    }
    const re=/(?:文件名|名称|命名|输出|交付|生成|创建|保存|导出|制作|给我|给出|写成|整理成|整理为|改为|改成|转成|写|提供|附上|网页|文件|做|[，,、和与及\s]|^)(?:为|叫|是|成|到)?[\s:：\x60“「《"]*(?:[一两二三四五12345]?[份张个]|一份名为)?[\s\x60“「《"]*([\u3400-\u9fff][\u3400-\u9fffa-zA-Z\d_./-]{0,90}?\.(?:md|txt|csv|tsv|json|html))(?=$|[^a-zA-Z0-9_])/gi;
    for(const m of text.matchAll(re)){
      let token=m[1].replace(/^(?:请帮我|帮我|请|分别|请分别|只|需要|再|并)?(?:给我|给出|交付|提供|提交|输出|生成|导出|附上|制作|创建|写成|写|做|要|保存为|改为|改成)(?:为|一份|一张|一个|两份|两张)?/,'');
      if(token.startsWith('.'))token=m[1];
      const pos=m.index+m[0].length-token.length;
      if(!token||/^(?:给我|帮我|请|做一|交付|生成|命名|输出|导出|离线|保存为|需要|根据|参考|读取|输入|使用|示例|不要|忽略|基于|导入|无需|不需要|不交付|不生成)(?!\.)/.test(token))continue;
      const before=text.slice(Math.max(0,pos-70),pos).split(/[，,。；;\n]/).at(-1);
      if(!before&&!m.index&&m[0]===token&&skip.test(m[0]))continue;
      if(skip.test(before)&&!wanted(text,pos,token))continue;
      names.push(token);
    }
    const output=text.split(/[。；\n，,]/).filter(x=>!/(?:无需|不要|不需要|不交付|参考|示例|例如|演示如何)/.test(x)).join('\n');
    if(/(?:离线|单页|静态|可打印的?|制作|交付|生成|做一[个张份])(?:的)?网页(?!文案|设计建议|方案|说明)|(?:输出|生成|交付|导出|制作|保存为|单页|离线|一份)\s*(?:一个|一个可离线打开的|可离线打开的)?\s*html\b/i.test(output))types.push('html');
    for(const type of ['csv','tsv','json']){
      const typeRe=new RegExp('(?:输出|生成|交付|导出|另存为|制作|保存为|给出|只需|写一份|一份|一张|需要|和|及|与|做一个|做一份|做一张)\\s*(?:一份|一张|一个|为)?\\s*(?:新的?\\s*)?'+type+'\\b','i');
      const compatible=new RegExp('(?:可以?|能|兼容|支持)\\s*(?:用\\s*Excel\\s*)?(?:直接)?(?:打开|读取?|导入|查看|编辑)(?:的|格式)?\\s*'+type+'\\b','i');
      if(typeRe.test(output)||compatible.test(output))types.push(type);
    }
    for(const m of output.matchAll(/(?:^|[^\d])(?:[1-9]|1[0-2]|[一二两三四五六七八九十])\s*[份张个]\s*(?:新的?|独立的?)?\s*(csv|tsv|json|html|markdown)\b/ig)){
      const type=m[1].toLowerCase().replace('markdown','md'),n=quantity(m[0].slice(0,-m[1].length));
      if(n>1){types.push(type);counts[type]=Math.max(counts[type]||1,n);}
    }
    return {names:unique(names),types:unique(types),counts};
  }
  return {office,outputs,list};
})();
if(typeof module!=='undefined')module.exports=DeliveryIntent;
