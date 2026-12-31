'use strict';
// One parser for the preflight list and the local checker. This is deliberately
// limited to the user's words and display names. No provider calls or file I/O.
const Deliverables=(()=>{
  const formats={ppt:'pptx',pptx:'pptx',powerpoint:'pptx',演示文稿:'pptx',幻灯片:'pptx',演示稿:'pptx',word:'docx',docx:'docx',excel:'xlsx',xlsx:'xlsx',pdf:'pdf',
    markdown:'md',html:'html',json:'json',csv:'csv',tsv:'tsv',网页:'html'};
  const unsupported={ppt:'legacySlides',pptm:'legacySlides',doc:'word',docm:'word',xls:'excel',xlsm:'excel'};
  const suffix=/\.(doc[xm]?|xls[xm]?|ppt[xm]?|pdf|md|txt|tsv|csv|json|html|css|js|cjs|mjs|jsx|ts|tsx|py|java|go|rs|sql|xml|vue|yaml|yml|toml|c|cpp|h|cs)(?![a-z0-9_])/ig;
  const terms=/(?<![a-z0-9_.])(?:word|excel|docx|xlsx|pptx?|powerpoint|pdf|html|json|csv|tsv|markdown)\b|演示文稿|幻灯片|演示稿|文档|(?:预算(?:费用)?|费用|开支|报价|成本|报销|价格|支出|经费|收支|支出费用)(?:明细|清单|汇总)?表(?:格)?|明细表(?:格)?|行程表|工作簿|电子表格|表格|(?<=调价格的|改价格的|调价的|改价的)表|网页/ig;
  const quantity=/(?:^|[^\d])([1-9]|1[0-2]|十一|十二|[一二两三四五六七八九十])\s*(?:[份张篇套]|个(?!人|孩子|房间|朋友|同事)|本(?!书店))/g;
  const input=/输入|上传|我有|用过|已发|收到|原文件|附件|提取|读入|读取|查看|参考|原有|原先的|以前的|之前的|现有|已有|分析|根据|基于|按照|导入|来自|所附|我(?:已|刚)?(?:发|提供[的了]|给你)|提供的|给出的|给你的|示例|例子|举例|例如|比如|模板中|总结|解读|比较|核对|检查|审阅|打开|解析|阅读|查阅|从(?![^，。；]{0,14}(?:出发|旅游|旅行|去往|到达|飞往|前往))|把|将|使用|兼容|讲解|介绍|研究|学习|教我|告诉我|解释|如何|怎么|支持/g;
  const instruction=/交付(?:文件|物)?|提供(?![的了])|随附|附上|附(?!件)|给我|给出|另附|另给|另交|再给|再交|额外给|最终交|最后交|只交|仅交|要有|另存(?:为)?|写(?:成|为)?|保存(?:为|到)?|修改为|改成|改为|替换为|换成|导出(?:为)?|生成|整理成|整理为|转(?:换)?[成为]|输出|提交|需要|制作|发我|打印|想要|我要|只要|只需|要一|做(?:成)?|文件名|必交(?:文件)?|指定文件|创建|命名(?:为)?|叫做|更名为/g;
  const negative=/不必|不需要|不要求|不想要|不应|不用|无需|不要|请勿|切勿|避免|勿|不再|不单独|不另外|不另|不准|不许|(?<!分)别|不(?:生成|交付|输出|导出|提供|做|含|支持)|禁止|取消|去掉|撤掉|删除|删掉|删去|移除|忽略|排除|省去|无需再/g;
  const positive=/^(?:请|我|你|再|也|另外|另外再|还有|同时|并且|并|另|单独|额外|另外再给我)?\s*(?:请|要|给|想要|交|来|生成|发|附|做|写|带上|制作|提供|需要|只需)/;
  const connected=/(?:以及|并且|另外|另附|并附|同时|和|与|及|或|加上|再(?:做|附|给|交|写)|[+＋、&])/;
  const sentence=/[，,。！!？?；;\n]/;
  const unique=items=>[...new Set(items)];
  // A closing instruction about the entire reply takes precedence over
  // example formats mentioned in a question. Leave explicit later requests alone.
  function textOnly(text){
    const end=text.replace(/[ \t]/g,'').replace(/[。！!，,；;\s]+$/,'');
    if(/(?:只要|只交|只保留|只需|仅需|仅要|只给|仅给)(?:给我|我|一段|一份)?(?:纯)?(?:正文|文字|文本)(?:说明|步骤|教程|回复|回答)?(?:即可|就好|就行|了)?$/.test(end))return true;
    if(/(?:只要|只给|仅给|仅需|只需)(?:给我|我)?(?:操作|转换|文字)?(?:步骤|教程)(?:即可|就好|就行)?$/.test(end))return true;
    // "说明不要单独做文件" only applies to the named part.
    return /(?:^|[，,；;。！!\n])(?:请|这次|暂时|先)?(?:不用|无需|不要|不需要|不必|别|请勿)(?:再)?(?:生成|制作|创建|交付?|输出|导出|给我|提供|做|发)?(?:任何|实际的?)?(?:文件|附件)(?:了|即可)?$/.test(end);
  }
  const justOne=/(?:只(?:有|含|保留|需要|生成|要|交付?|给我?|输出|允许|用|做|留)?|仅(?:有|需|要|交付?|给|输出|允许|用)?|一共|总共|合成|合并成|最终只交|限制为|最终只要)\s*[一1]\s*[个份张]?\s*(?:(?:独立|可离线(?:运行|打开)?|单文件)的?\s*){0,2}(?:HTML\b|网页|[\w.-]+\.html\b)/i;
  const last=(s,re)=>[...s.matchAll(re)].at(-1);
  function units(prefix){
    // “两个文件：行程.docx 和 预算.xlsx” describes the whole list.
    // Only count a quantity attached to this item.
    const local=prefix.split(/[:：]|(?:份|个|套)(?:成品|交付物|文件)(?:分别是|分别为|包括|为|是)?/).at(-1);
    // “第二份是网页” designates the second item, not two webpages.
    const value=last(local.replace(/第(?:十一|十二|[一二两三四五六七八九十]|\d{1,2})\s*(?:个|份|张|项|种|篇)\s*(?:是|为|用|做成)?\s*$/,''),quantity)?.[1];
    return !value?1:value==='两'?2:Number(value)||['零','一','二','三','四','五','六','七','八','九','十','十一','十二'].indexOf(value);
  }
  // Recognize the extension first. Keep quoted names opaque and prefer a
  // complete name over splitting it at an ordinary 和 (和平、我和你).
  function stemStart(left,hasPrevious){
    let stem=/[\p{L}\p{M}0-9_./-]+$/u.exec(left)?.[0]||'';
    if(!stem)return left.length;
    const offset=left.length-stem.length;
    const marker=last(stem,/(?:文件名(?:称)?(?:分别|依次)?(?:为|叫|是|包括)?|(?:分别|依次)?命名为|名为|叫做|另存为|保存为|导出为|输出为|整理成|整理为|更名为|改名为|转(?:换)?[成为]|写成|写为|改为|改成|交付(?:文件)?|输出|生成|给我|制作|提交|创建|导出|提供[了的]?|另附|附上|查看|上传[了的]?|我发的|收到的?|读取|来自|参考|根据)(?=.)/g);
    if(marker)stem=stem.slice(marker.index+marker[0].length);
    const split=last(stem,/(?:文档|表格?|网页|文件|清单|攻略|明细|Word|Excel|PDF|PPTX?|CSV|JSON|HTML)(?:以及|和|与|及|另加|并附)(?=.)|(?:以及|和|与|及)(?=[一两二三四五六七八九十1-9][份张个])/gi);
    if(split)stem=stem.slice(split.index+split[0].length);
    else if(!marker&&(
      hasPrevious&&/^[\s」』》”"'\x60]*$/.test(left.slice(0,offset))||
      /(?:文档|表格?|文件|清单|攻略|明细|网页|Word|Excel|PDF|CSV|HTML|PPTX?)\s+$/i.test(left.slice(0,offset))))
      stem=stem.replace(/^(?:以及|还有|并附上|和|与|及|再加|加上)(?=.)/,'');
    // An imperative is a prefix, never part of the user's file name.
    for(let i=0;i<5;i++){
      const rest=stem.replace(/^(?:请帮我|帮我|请分别|分别|请|再给|给出|给我|做成|只要|只交|不需要|不要求|不要|不必|不想要|取消|去掉|撤掉|删掉|移除|不单独|勿|避免|还有|别|需要|想要|我要|我有|收到了|收到|已上传|写|做|要|不用|无需|根据|基于|参考|依照|按|读取|导入|上传|原始|提供的|附件|使用|分析|把|将|输入|输出|作为|新的|交付|一份名为|[一两二三四五六七八九十1-9][份张个])(?=.)/,'');
      if(rest===stem)break;
      stem=rest;
    }
    return left.length-stem.length;
  }
  // Runtime names such as “Node.js 24” are environment instructions, not files.
  // Keep an explicitly named file (for example 请交付名为 Node.js 的文件).
  function runtimeSuffix(text,name,start,end){
    if(!/^node\.js$/i.test(name))return false;
    const before=text.slice(Math.max(0,start-90),start);
    const after=text.slice(end,end+90);
    if(/(?:名为|名叫|叫做|命名为|名称为|文件名(?:称为|为|是|叫)?|文件(?:为|是)|交付(?:文件|物)?(?:为|是|包括|含|有)?|给我|发我|生成|创建|输出|提交|写出|保存为|另存为|导出为|放到)\s*[:：]?\s*[“\"'「『《（(]?\s*$/i.test(before))return false;
    if(/[“\"「『《]\s*$/.test(before)&&/^\s*[”\"」』》]/.test(after))return false;
    if(/^\s*(?:文件|源码|脚本|代码)(?:\s|$|[，,。])/.test(after)&&/(?:交付|生成|创建|做|写|保存|输出|提交|给|要|需要|文件名)/.test(before))return false;
    return true;
  }
  function tokens(text,sources){
    const found=[],masked=text.split('');
    let edge=0;
    for(const m of text.matchAll(suffix)){
      const at=m.index,end=at+m[0].length;
      const left=text.slice(Math.max(edge,at-160),at);
      const quote={'”':'“','」':'「','』':'『','》':'《','"':'"',"'":"'",'\x60':'\x60'}[text[end]];
      const open=quote?left.lastIndexOf(quote):-1;
      const quoted=open>=0&&!/[\r\n]/.test(left.slice(open+1));
      let start=at-left.length+(quoted?open+1:stemStart(left,!!edge));
      if(!quoted){
        const known=sources.find(s=>s&&text.slice(Math.max(0,end-s.length),end).toLowerCase()===s.toLowerCase()&&
          (start>=end-s.length||/[\s，,、:：]/.test(text[end-s.length-1]||'')));
        if(known)start=end-known.length;
      }
      const name=start===at?'':text.slice(start,end);
      const invalid=(!quoted&&(/^(?:[./-]|.*\/\.)/.test(name)||/[:/\\]/.test(text[start-1]||'')&&!/[：:]\s*$/.test(text.slice(Math.max(0,start-2),start))||/^https?:/i.test(name)));
      const ext=m[1].toLowerCase();
      if(!invalid&&!runtimeSuffix(text,name,start,end))found.push({start,end,at,ext,name,mode:'suffix',kind:unsupported[ext]});
      masked.fill(' ',start,end);
      edge=end;
    }
    for(const m of masked.join('').matchAll(terms)){
      const term=m[0].toLowerCase(),type=formats[term];
      const ext=type||({文档:'docx',网页:'html'})[term]||'xlsx';
      found.push({start:m.index,end:m.index+m[0].length,at:m.index,ext,kind:type?undefined:unsupported[term],term,
        mode:term==='文档'||term==='网页'||!type&&!unsupported[term]?'plain':'format'});
    }
    // “写一份策划书和一个幻灯片” explicitly counts two outputs.
    // A request for a plan alone, a reference or a named format stays unchanged.
    for(const m of masked.join('').matchAll(/策划书(?=\s*(?:和|及|与|另加|以及|、)\s*(?:一|1)(?:个|份|套)\s*(?:可编辑的?|配套的?)?\s*(?:PPTX?\b|PowerPoint\b|幻灯片|演示文稿))/ig)){
      const phrase=text.slice(0,m.index).split(sentence).at(-1);
      if(!/(?:写|撰写|制作|做|交付|提供|生成|提交|给我|准备)\s*[一1]份[\p{Script=Han}]{0,14}$/u.test(phrase)||
         /参考|根据|按照|不要|不用|如何|怎么|只需|仅需|正文|文字|Word|PDF|Markdown|文档|PPT|大纲|格式/i.test(phrase)||
         /(?:只要|只交|仅需|只需|仅交|不需要|不要|不用|无需).{0,10}(?:正文|文字|Word|文档)|策划书.{0,6}(?:用|为|给|转|存|要|导出|格式).{0,6}(?:Word|PDF|Markdown|文本|PPT)/i.test(text))continue;
      found.push({start:m.index,end:m.index+m[0].length,at:m.index,ext:'docx',term:m[0],mode:'plain'});
    }
    return found.sort((a,b)=>a.start-b.start);
  }
  // A postposed refusal describes the whole output only when the noun
  // is complete. "PPT 第三页不要了" and "不要超过 5 页" are edits.
  function withdrawn(after){
    const s=after.replace(/[ \t」』》”"'\x60]/g,'');
    // A removal from the list affects a file. “把 PPT 里的封面删除” edits
    // its content and must never pass this complete-object test.
    if(/^(?:文件|汇报|演示稿|报名表|通知|主持稿)?(?:请|也|先|直接)?(?:从|在)?(?:本次|最终)?(?:(?:交付|附件|文件|成果|成品|提交)(?:清单|列表|项|范围|名单)|清单|列表)(?:中|里|内|上)?(?:删除|移除|剔除|去掉|删去|撤下|拿掉|删掉)(?:了|吧)?$/.test(s))return true;
    return /^(?:的?(?:主持稿|主持词|演讲稿|发言稿|讲解稿|通知|报名表|汇报稿?|演示文稿|演示稿|说明书|报告|攻略|经费表|预算表|表格|文件|文档|版本?|成品))?(?:的)?(?:这次|目前|暂时|这份|这个|我|现在|先|也|都|就|已经|可以|直接|暂且|请|这回|改成|改为){0,6}(?:不必|不需要|不用|无需|不要|不再需要|不再|不做|不想要|免了|取消|去掉|撤掉|删除|删去|删掉|省去|移除)(?:掉|再|另外|继续|单独|提供|生成|保留|交付?|输出|出|给我?|发我?|做|写|制作|提交|准备|下载|这份|了|啦|吧|即可|就行|就好){0,6}$/.test(s);
  }
  function classify(t,before,after,inherited,known){
    const output=last(before,instruction),source=last(before,input),exclude=last(before,negative);
    const suffix=after.replace(/^[」』》”"'\x60\s]*/,'');
    // A script, a design suggestion or text outline does not ask for a .pptx.
    if(t.ext==='pptx'&&t.mode!=='suffix'&&/^(?:的)?(?:大纲|提纲|文字稿|讲稿|逐字稿|文案|脚本|制作教程|排版建议|设计建议)/.test(suffix))return 'skip';
    const neg=exclude&&(!output||exclude.index>=output.index||
      /^(?:再|还|也|额外|单独|专门|另外|继续|给我|帮我|去|另|新|为我|任何|生成|做|写|提供|输出|导出|交付|制作|附上|保存|发我|\s)*$/.test(before.slice(exclude.index+exclude[0].length,output.index)));
    if(neg&&/^(?:里|中|内|里的|中的|内的|上的|中间的)|^(?:的)?(?:第?[一二三四五六七八九十\d]+[页列行段章张]|最后[一二两三四五六七八九十\d]*页|封面|封底|附录|副标题|标题|背景|目录|配色|动画|字体|插图|图片|图表|备注|图标|页脚|页眉|原来那一页)/.test(suffix))return 'skip';
    if(neg&&/^(?:文件|文档|表格)?(?:模板|教程|示例)/.test(suffix))return 'skip';
    if(/(?:不要|别|不用|无需|不必)(?:再)?(?:取消|删除|删掉|删|撤掉|去掉|移除)\s*$/u.test(before))return 'output';
    if(neg||withdrawn(suffix)||/^(?:也)?(?:不必|不需要|不要求|不用|无需|不要|取消|去掉)(?:了|重复(?:交|发|提交|提供|生成)|$)/.test(suffix))return 'exclude';
    // “制作一个介绍社团的网页” names the deliverable. “介绍如何制作网页”
    // requests an explanation. Do not let a noun undo an explicit request.
    const introType=t.ext==='html'||t.mode==='format'&&['docx','pptx','pdf'].includes(t.ext)&&
      (/[(（]\s*$/.test(before)||/的\s*$/.test(before)&&/^(?:文档|演示稿|文件|版|$)/.test(suffix));
    const intro=introType&&!known&&source?.[0]==='介绍'&&
      (output&&source.index>output.index||last(before.slice(0,source.index),quantity)&&!last(before.slice(0,source.index),input))&&
      /^(?:[\p{L}\d]{0,20}的|网页|页面?|用的)?\s*(?:[（(]\s*)?$/u.test(before.slice(source.index+2))&&
      !/(?:怎么|如何|怎样|教学|教程|教我|请讲解|示例|例如|讲讲|解释一下|只写|文案|不交付)/.test(before)&&
      !(t.ext==='html'?/^(?:的?\s*(?:设计|制作|文案|说明|教程|方案|内容|脚本|排版|操作|方法|步骤|用法|Word|PPT|PDF|文档|演示稿|幻灯片)|介绍)/i:/^(?:教程|内容|文案|操作|使用方法|设计建议|如何)/).test(suffix);
    const force=intro||output&&(!source||output.index>=source.index);
    // In “一份预算表（Excel）仅供参考” the qualifier belongs to
    // both tokens. Do not emit the first noun as an extra spreadsheet.
    if(!force&&/^(?:[（(]\s*(?:word|docx|pptx?|powerpoint|excel|xlsx|pdf)\s*(?:文档|表格|格式|文件|版)?\s*)?(?:[)）]\s*)?(?:作为|用作|当作|仅供|仅作|只作|只作为|仅作为|只供)(?:原始)?(?:参考|输入|来源|素材|模板)/i.test(suffix))return 'input';
    if(/^(?:(?:文档|模板|文件|表格|报告|稿|表|课件)?\s*(?:里|中|内|是我给|(?:只|都|仅)?是(?:例子|示例|输入|附件|参考)|仅供参考|作为(?:原始)?(?:输入|资料|来源|参考|模板)|是(?:原始|来源|输入)|仅(?:供|作)|已上传|为参考|用作参考|为例|为模板|用来|提取|转(?:换)?[成为]|另存为|导出为|改成|改为|替换为|换成|整理成|整理为)|(?:可以?|能|兼容|支持|也能)\s*(?:直接)?(?:打开|读取?|导入|查看|编辑)(?:的|格式)|教程|操作方法|使用方法|公式|函数|技巧|怎么|如何)/.test(suffix))return 'input';
    if(t.mode==='format'&&/(?:可以?|能|兼容|支持)\s*(?:直接|离线)?(?:打开|读取?|导入|查看|编辑)(?:的|格式)?\s*$/.test(before))return 'output';
    if(t.mode==='format'&&/(?:用|以)\s*(?:Microsoft\s*)?$/i.test(before)&&/^(?:制作|做|输出|生成|撰写|写|给出|给我|提交)/.test(suffix))return 'output';
    // “方案用 Word” assigns a format to a deliverable. A tool name,
    // an input file, a negation and a tutorial must not create one.
    const assigned=/(?:方案|计划|攻略|行程|通知|策划书?|计划书|演讲稿|发言稿|公文|总结|简报|汇报|答辩|路演|报告|介绍材料|幻灯|展示|投屏|讲解材料|预算|经费|费用|明细|报价|开支|成本|数据表|报表|表格|表|文档|清单|账单|名单|统计|正文|说明书|成果|成品|交付物|游戏|页面|网站|代码|文件|材料|文稿|格式|原稿)\s*(?:请|都|就|要|分别|仍|改|可|需)?(?:使?用|采用|以|选)\s*(?:的\s*)?(?:Microsoft\s*)?$/i.test(before);
    const bracketed=/[（(]\s*$/.test(before)&&/^(?:文档|表格|格式|文件|版)?\s*[)）]/.test(suffix)&&
      /(?:稿|书|表格?|单|案|划|报告|汇报|展示|答辩|总结|演示|介绍|通知|文档|材料|攻略|行程|预算|经费|费用|网页|页面?)\s*[（(]\s*$/.test(before);
    if(bracketed&&!force&&['input','exclude'].includes(inherited))return inherited;
    if(t.mode==='format'&&!known&&(!source||force||/使用$/.test(before.trim())&&!last(before.trim().slice(0,-2),input))&&
       ((assigned||bracketed)&&!/^(?:的)?(?:内容|数据|原稿|作为参考|作参考|参考|模板中|还是|吗|么|行吗|可以吗)/.test(suffix)||
        t.ext==='html'&&/^(?:格式)?(?:的)?(?:单文件|单页|一个文件)(?:版|形式|交付|提交|给我|输出|就行|即可|$)/.test(suffix)))return 'output';
    if(intro)return 'output';
    if((source&&!force)||(!force&&known))return 'input';
    if(/(?:如何|怎么|教我|讲解|介绍|研究|学习|示例|比如|例如|告诉我|解释)[^，。；]{0,42}$/.test(before)&&!/(?:再|另外|之后|然后|并)给我/.test(before))return 'input';
    // A named assignment at the end of a clause is independent.
    // “里面用表格列出明细” instead describes formatting in a document.
    if(!suffix&&!['input','exclude'].includes(inherited)&&t.mode==='plain'&&!/(?:正文|里|文中|文内|嵌入|内含|回复中)/.test(before)&&(
      t.term==='文档'&&/(?:攻略|行程|方案|通知|计划|报告|演讲稿|发言稿|策划书)\s*(?:采用|用)\s*$/.test(before)||
      t.term==='表格'&&/(?:明细|经费|费用|预算|报价|开支|花费|清单|账单)\s*(?:采用|用)\s*$/.test(before)))return 'output';
    if(/(?:填写|读一下|用|参考|分析|检查|来自|能否|是否支持|解读|使用|比较|总结|按照)\s*(?:这[份个张]|一个|一份|我的)?\s*$/.test(before)&&!force&&
      !(/(?:用|以)\s*(?:Microsoft\s*)?$/i.test(before)&&/^(?:制作|做|输出|生成|撰写|写|给出|给我|提交)/.test(suffix)))return 'input';
    if(!force&&(inherited==='input'||inherited==='exclude'))return inherited;
    if(t.mode==='suffix')return 'output';
    if(t.mode==='plain'&&t.ext==='xlsx'&&/(?:改价|调价|调价格|修改价格|改单价)(?:格)?的?\s*$/.test(before)&&!/(?:文中|文内|正文|放在)/.test(before))return 'output';
    if(t.mode==='format'){
      // A list of named deliverables can start with “包含 Word 攻略”.
      if(/(?:包含|包括)\s*$/.test(before)&&!/里|文中|内嵌|附图/.test(before)&&
         /^(?:攻略|汇报|演讲稿|行程|策划书|活动方案|计划|费用|预算|清单|明细|[、/＋+]|和|与|以及|及)/.test(suffix))return 'output';
      if(t.ext==='html'&&/网页(?:设计|文案|方案|说明)/.test(after))return 'skip';
      return force||inherited==='output'||!before.trim()||!suffix||
        /(?:份|个|张|和|与|要|需|加上|附带|兼容|打开的|能读的|生成的|可编辑的|(?:文件|成品|交付物)(?:分别)?(?:是|为|包括)|[+＋、])\s*$/.test(before)||
        /^(?:方案|文件|文档|报告|表格|预算|版本|版|演示|格式|清单|幻灯片|手册|课件|通知|稿|简报|计划书|明细|表|结果|做|生成)/.test(suffix)?'output':'skip';
    }
    if(/^(?:的?(?:格式|说明|内容|模板中|提取|操作|示例|教程|排版建议|设计建议|文案|方案|参考|怎么|如何)|放在|列在|写在|嵌入)/.test(suffix))return 'skip';
    if(/(?:在|加入|包含|插入|写入|显示|列入|附在|放入|放在|嵌入|内含|含有|附有|含|文中|里面|正文里?|文内|回复里|下方|里面用|用|以|通过|直接用)\s*(?:一张|一份|一个|简单的?|如下|下面的?)?\s*$/.test(before)&&
      !/单独|另外|另附|另给/.test(before))return 'skip';
    if(t.ext==='html')return /(?:离线|单页|单文件|可打印|静态|(?:另(?:外)?[一1]|第[二2])(?:个|份|张)\s*)(?:的)?$/.test(before)||force||inherited==='output'?'output':'skip';
    if(t.ext==='docx'){
      if(/纯文本|文本$|markdown\s*$|pdf\s*$/i.test(before))return 'skip';
      return force||inherited==='output'||last(before,quantity)||!before.trim()||/^(?:和|与|及|$)/.test(suffix)&&positive.test(before)?'output':'skip';
    }
    // Directions for a row or cell in a document are not new workbooks.
    // Explicit requests such as “另做两份预算表，…” still count.
    if(t.ext==='xlsx'&&t.mode==='plain'&&
      /^(?:的|中|里|内)?(?:末行|最后一行|合计行|总计行|表尾|末尾|首行|表头|备注(?:列|栏)?|第.{1,4}[行列]|单元格)/.test(suffix)&&
      !force&&!/(?:另附|独立|生成|单独|制作|提供|交付)/.test(before))return 'skip';
    const editable=/(?:可|能|方便|支持|可以|允许|便于|随时|自行|手动).{0,9}(?:改价|改(?:单)?价|调价|编辑|修改|调整|改动|更改|填写|改金额)|自动(?:算|计算|合计)|带公式|可调整/.test(before+suffix.slice(0,12));
    const standalone=/(?:单独|另做|另给|另交|另附|另外|独立|电子|新建|导出|下载|保存|交付)/.test(before);
    if(/^(?:在正文|放到|直接写|直接列|展示|显示|形式|呈现|列出|列明|表示|就放|放进|即可在)/.test(suffix))return 'skip';
    if(!before.trim()&&/^(?:和|与|及|、|加).{1,24}(?:都要|各一|都给我)/.test(suffix))return 'output';
    if(t.term==='行程表'&&!editable&&!standalone)return 'skip';
    if(t.term==='表格'&&!editable&&!standalone&&!(force&&last(before,quantity)))return 'skip';
    return editable||standalone||force||inherited==='output'||last(before,quantity)||t.term==='电子表格'||t.term==='工作簿'?'output':'skip';
  }
  // "两个文件，通知和讲解稿，都做成 Word" sets one quantity for
  // the whole group. Do not apply a list's total to every individual type.
  function groupSize(text,t,previous){
    if(t.name||t.mode!=='format'||t.role==='exclude'||t.role==='skip')return 1;
    const clause=text.slice(Math.max(previous?.end||0,t.start-150),t.start).split(/[。；;！!？?\n]/).at(-1);
    const match=/(?:^|[^\d])([1-9]|1[0-2]|十一|十二|[一二两三四五六七八九十])\s*([份个张篇])\s*(?:独立的?)?(?:文件|成品|附件|交付物|文稿|材料)([^。；;！!？?\n]{0,90})$/u.exec(clause);
    if(!match){
      // Only distinct document nouns followed by an explicit distributive
      // marker count as copies. "含通知和讲解稿的一份文档" stays one.
      if(/参考|阅读|原有|包括|包含|合并|汇总|已有|不需要|不要|不交|我有|上传|输入|取消|无需|不用|怎么|如何|分别是|举例/.test(clause))return 1;
      const list=clause.match(/((?:通知(?:书)?|讲解稿|演讲稿|主持稿|发言稿|说明书|活动方案|策划书|邀请函)(?:\s*(?:、|与|和|及|以及|[+＋])\s*(?:通知(?:书)?|讲解稿|演讲稿|主持稿|发言稿|说明书|活动方案|策划书|邀请函)){1,11})[，,\s]*(?:请|要|需要)?(?:分别|各自|都|均|全部|统一|各)[\s]*(?:做成|制成|保存为|写成|输出为|导出为|用|采用|使用|转成|交付|给|提供|是|为|一份|\s)*$/u);
      if(!list||list.index>0&&/不要|无需|同一|一份|附上原|只写/.test(clause.slice(0,list.index)))return 1;
      return new Set(list[1].split(/\s*(?:、|与|和|以及|及|[+＋])\s*/)).size;
    }
    const left=clause.slice(0,match.index+1),desc=match[3];
    if(!/(?:都|均|全都|全部|统一|一律|每份|各自|分别)\s*(?:请|要|需|给我|用|交|给|采用|使用|输出|导出|做成|制成|保存为|写成|转成|为|是|以|提供|格式|的|\s)*$/u.test(desc))return 1;
    if(/参考|阅读|原有|附件中|我有|输入|分析|收到|已发|合并|汇总成|整理成一|只交|不用|不做|不要|上传|素材|举例|如何|怎么/.test(left+desc))return 1;
    if(/(?:另给|再做|另一个|其中|第[一二三四五六七八九十\d])/.test(desc))return 1;
    return units(match[1]+match[2]);
  }
  function parse(text='',sources=[]){
    const files=tokens(text,sources),entries=[],drops=new Set(),dropNames=new Set();
    let previous,plainContext;
    for(const t of files){
      const gap=text.slice(Math.max(previous?.end||0,t.start-140),t.start);
      let before=gap.split(sentence).at(-1);
      const after=text.slice(t.end,t.end+75).split(sentence)[0];
      const follows=previous&&(!sentence.test(gap)&&(connected.test(gap)||/^\s*[/／]\s*$/.test(gap))||
        ['input','exclude'].includes(previous.role)&&/^[\s,，」』》”"'\x60“「《]+$/.test(gap)&&!last(before,quantity));
      const separator=/[，,。！!？?；;\n、+＋&]/.test(gap)||follows;
      let carry=follows?previous.role:undefined;
      const known=t.name&&sources.some(n=>n&&n.toLowerCase()===t.name.toLowerCase());
      // The generic noun itself may be a token ("预算表用 Excel").
      // Recover its own qualifier, including "参考" and "不要", so the
      // format isn't detached from the item or treated as a second copy.
      if(previous?.mode==='plain'&&t.mode==='format'&&!sentence.test(gap)&&
          /^\s*(?:[（(]|(?:请|仍|就|要|需|改)?(?:使用|用|采用|以|选))\s*$/i.test(gap))
      {
        before=plainContext+previous.term+gap;
        carry=previous.role;
      }
      if(t.mode==='plain')plainContext=before.slice(-140);
      // The verb in "怎么把 Word 转成 PPT" describes a question.
      // A following instruction in a new clause still creates its own output.
      const current=text.slice(Math.max(0,t.start-100),t.start).split(sentence).at(-1);
      const how=/(?:怎么|怎样|如何|教我)(?:把|从|用|将|做|制作|生成|转换|写|操作|使用|\s).{0,68}$/.test(current)&&
        !/(?:另请|另外|然后|并请|并给|再给|请直接|帮我)(?:再)?(?:生成|交付|给|做|提供|输出|写)/.test(current);
      const rest=text.slice(t.end,t.end+100).split(/[。！!？?；;\n]/)[0];
      const refs=!last(current,instruction)&&/^[^。；:：]{0,65}?(?:都|均|全)(?:仅|只)?(?:作为|作|供|是)(?:原始)?(?:参考|输入|素材|来源)/.test(rest)&&
        !/(?:另|再给|请做|只交|但|交付|生成|至于|其中|原有|已有|已提供)/.test(rest.split(/(?:都|均|全)(?:仅|只)?(?:作为|作|供|是)/)[0]);
      t.role=how||refs?'input':classify(t,before,after,carry,known);
      // “原本要 PPT，现在不要了”。Never carry a refusal across a
      // sentence break or across a different explicitly named object.
      if(!how&&!refs&&!after.trim()&&/^(?:，|,)\s*(?:但|不过|可是)?\s*(?:现在|这次|这回|目前|我|暂时)/.test(rest)&&
         withdrawn(rest.split(/[,，]/)[1]||''))t.role='exclude';
      if(previous?.role==='skip'&&previous.mode==='plain'&&t.term==='文档'&&!sentence.test(gap)&&/的/.test(before))
        t.role=classify(t,text.slice(Math.max(0,t.start-120),t.start).split(sentence).at(-1),after,carry,known);
      if(previous?.term==='文档'&&t.mode==='plain'&&t.ext==='xlsx'&&/^(?:里|中|内)/.test(before)&&!/另外|单独|另附/.test(before))t.role='skip';
      const listContext=text.slice(Math.max(0,t.start-130),t.start).split(/[。；;！!\n]/).at(-1);
      const enumerated=/(?:^|[，,。；;、])\s*(?:另(?:外)?|第)?[一二三123]\s*(?:个|份|种|项|版)\s*(?:是|为|用|做成)\s*$/.test(current);
      if(enumerated&&/(?:我有|现有|已有|已经有|参考|我上传了?|已上传|已收到|我发给你|我提供)[^。；;！!\n]{0,40}?(?:文件|版本|附件|材料|资料)/.test(listContext)&&
        !/(?:请做|再做|再交|请给|需要|交付|另外给|帮我做)[^，,。；;！!\n]{0,12}(?:版本|文件|格式)/.test(listContext))t.role='input';
      // “一个是 Word，一个是网页” describes two deliverables, not a
      // page mentioned as an example. Only accept an explicit enumeration.
      if(t.role==='skip'&&!known&&!how&&!refs&&t.ext==='html'&&
         enumerated&&
         (previous?.role==='output'||/(?:要|给|交|出|做|提供|制作|生成|需要).{0,8}(?:版本|格式|文件|交付物|通知)/.test(listContext)))t.role='output';
      const group=known||how||refs?1:groupSize(text,t,previous);
      if(group>1&&t.role==='input'&&(!last(before,input)||/讲解稿|(?:都|均|全部|统一|每份|各自|分别)\s*(?:使用|采用|用)\s*$/.test(before)))t.role='output';
      t.count=t.name?1:Math.max(units(before),group);
      // A page count does not require separate presentations.
      if(t.ext==='pptx'&&t.mode!=='suffix'&&/[一二两三四五六七八九十百\d]\s*[张页]\s*(?:的)?$/.test(before)){
        t.count=1;
        if(entries.some(item=>item.ext==='pptx'&&!item.kind)&&t.role==='output'&&!/另做|另交|再做/.test(before))continue;
      }
      // A second description of the same object ("Word 文档", "PDF 文档",
      // "CSV 预算表") must not ask for another file or change its format.
      const adjacent=previous&&!separator&&!/加\s*[一二两三四五六七八九十\d]+\s*[份个张]/.test(gap)&&!/(?:再做|另做|另附|另给|单独|另外|再给|另存|生成|导出|交付|转换?成|整理成|转为|写成|输出)/.test(gap);
      if(t.count===1&&t.name&&previous?.mode==='plain'&&adjacent&&previous.ext===t.ext)t.count=previous.count;
      if(adjacent&&previous.ext==='pptx'&&t.ext==='pptx'&&previous.role==='output'&&t.role==='output'&&!t.name&&!last(before,quantity)&&!/(?:另|再|还有|分别)/.test(gap))continue;
      if(adjacent&&t.mode==='plain'&&previous.mode!=='plain'&&t.role!=='exclude'){
        t.role=previous.role==='output'?'alias':previous.role;
        if(t.role==='alias')continue;
      }
      if(t.role==='exclude'){
        if(t.name)dropNames.add(t.name);
        if(follows&&previous.role==='output'&&/^[\s」』》”"'\x60]*(?:全|都|均)?(?:先|暂时|暂且|现在|这次|也)?(?:不需要|不用|不要|无需|取消|去掉|撤掉|删除|删掉)/.test(after)){
          for(let k=entries.length-1;k>=0;k--){
            const prior=entries[k];drops.add(prior.kind||prior.ext);entries.pop();
            if(!prior.separate)break;
          }
        }
        const replace=t.term==='表格'?['xlsx','tsv','csv']:t.term==='文档'?['docx']:[t.kind||t.ext];
        for(const key of replace){
          if(!t.name)drops.add(key);
          for(let i=entries.length-1;i>=0;i--){
            if((t.name?entries[i].name===t.name:(entries[i].kind||entries[i].ext)===key))entries.splice(i,1);
          }
        }
      }
      if(t.role==='output'){
        if(t.ext==='pptx'&&!t.name&&!t.kind&&entries.some(e=>e.ext==='pptx'&&!e.kind)&&
          !last(before,quantity)&&!/(?:再做|增加|添加|另(?:一|给|附|做|交)|还有|追加)/.test(before)&&
          /^(?:中|里|内容|每页|包含|应|须|需|要|请|用|展示|采用|分为|包括|放|控制)/.test(after.trim()))continue;
        const key=t.kind||t.ext;
        drops.delete(key);
        if(t.name)dropNames.delete(t.name);
        const alias=entries.at(-1);
        const same=alias&&(alias.kind||alias.ext)===key;
        // One object may be named explicitly after a type, or have its
        // format specified after a generic noun.
        if(same&&!alias.name&&t.name&&(!separator||/名为|文件名|叫做|名称/.test(before)))entries.pop();
        else if(adjacent&&alias&&alias===previous&&alias.mode==='plain'&&t.mode==='format'&&
          (same||alias.ext==='docx'&&['pdf','md'].includes(t.ext)||alias.ext==='xlsx'&&['csv','tsv'].includes(t.ext))){
          entries.pop();t.count=Math.max(t.count,alias.count);
        }
        t.separate=!!(follows||/另[给做交附外]|再(?:给|做|写|附)|还有|[、+＋]/.test(before)||last(before,quantity)&&separator);
        // Restating a list in a later clause does not create extra copies.
        // Preserve additions, distinct filenames and explicitly counted versions.
        const prior=entries.findLast(e=>(e.kind||e.ext)===key);
        if(prior&&t.separate&&!t.name){
          const between=text.slice(prior.end,t.start);
          const again=/(?:再|另|额外|追加|增加|补|多)(?:一|给|写|做|交|附|出|加|生成|要|提供|制作|留|来)|还有|第二份|不同版本/.test(before);
          const distinct=last(before,quantity)&&!/(?:各|每)\s*[一1]份/.test(before);
          // An instruction about the file format may follow gameplay or layout
          // details. Only a bare format restatement can share an earlier page.
          const samePage=!prior.name&&prior.ext==='html'&&t.mode==='format'&&prior.term==='网页'&&
            /^(?:请|需要|最终|最后|交付时|格式|请最终|请最后|分别|都|最终请)?\s*(?:给我|给|提交|交付|输出|提供|保存为|做成|生成|返回|用|发我|交|要)?\s*(?:[一1]\s*[个份张])?\s*(?:(?:独立|单文件|可离线(?:运行|打开)?|离线)的?\s*){0,2}$/i.test(before)&&
            /^(?:\s*(?:文件|格式|单文件|网页|版))?\s*(?:即可|就行|就好|给我|交付|下载|能打开|的文件)?\s*$/i.test(after);
          const describesOne=t.ext==='html'&&(samePage||justOne.test(before+'HTML')||
            prior.term==='网页'&&/(?:最后|最终|格式为|保存成|打包成|也就是|即|也称|输出为|保存为)(?:给我|交付|生成|给|输出)?(?:[一1][份个])?\s*$/.test(before.trim()));
          // A layout note before the delivery list is not an extra item:
          // “Excel 经费表仅列明细。通知用 Word，另交一份 Excel 经费表。”
          // Keep explicit requests for additional copies and distinct subjects.
          const heading=text.slice(prior.end,prior.end+44).match(/^\s*([\u4e00-\u9fff]{1,14}?(?:表格?|清单|明细|通知|方案|文稿|稿|报告))\s*(?:中|里|内|只列|仅列|列出|需列|须列|请列|请写|包含|包括|要写|须写|写明|表头|列名|按|分为)/)?.[1];
          const describesListItem=heading&&!prior.name&&prior.count===1&&entries.at(-1)!==prior&&
            !text.slice(Math.max(0,prior.start-60),prior.start).split(sentence).at(-1).trim()&&
            !/(?:额外|再(?:交|做|给|加)|第二|追加|增加|新的|另一|不同|副本)/.test(before+after)&&
            after.trimStart().startsWith(heading)&&sentence.test(between);
          if(describesListItem)t.separate=false;
          else if(!again&&!/^(?:另外|另|再|单独|额外)/.test(before.trim())&&(describesOne||
              !distinct&&(sentence.test(between)||entries.at(-1)!==prior&&/^(?:\s|和|、|及|与|[+＋]|以及)*$/.test(before))))t.separate=false;
        }
        entries.push(t);
      }
      previous=t;
    }
    if(/(?:更新|修改|编辑|补全|补齐|填好)[^，。；\n]{0,30}(?:表格|这张表|名单|Excel|xlsx)[^。；\n]{0,24}(?:另存|重新交付|交回|导出|保存一份)/i.test(text)&&
      !entries.some(t=>/^(?:xlsx|csv|tsv)$/.test(t.ext))&&!/不(?:用|必|要|需(?:要)?)\s*(?:另存|交回|导出|保存)/.test(text)){
      const ext=sources.some(n=>/\.csv$/i.test(n))?'csv':'xlsx';
      if(!drops.has(ext))entries.push({ext,count:1});
    }
    if(textOnly(text))entries.length=0;
    return {entries,drops,dropNames};
  }
  function summarize(entries){
    const names=[],types=[],counts={},sizes=new Map(),named=new Map();
    for(const t of entries){
      if(t.kind)continue;
      const type=t.ext;
      if(t.name){
        if(names.includes(t.name))continue;
        names.push(t.name);
        named.set(type,(named.get(type)||0)+1);
        if(!['docx','xlsx','pptx','pdf'].includes(type))continue;
      }
      types.push(type);
      const n=sizes.get(type)||0;
      sizes.set(type,t.separate&&n&&(t.count>1||n===1||!t.name)?n+t.count:Math.max(n,t.count));
    }
    for(const [type,size] of sizes){
      const n=Math.max(size,named.get(type)||0);
      if(n>1)counts[type]=n;
    }
    return {names,types:unique(types),counts};
  }
  function outputs(text,sources){return summarize(parse(text,sources).entries);}
  return {parse,outputs,summarize,unsupported,textOnly,justOne,withdrawn};
})();
if(typeof module!=='undefined')module.exports=Deliverables;
