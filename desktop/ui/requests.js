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
  // Only parse the user's instructions. Text in attached files or a model answer
  // is never a spending instruction or a new deliverable.
  // A number limits calls only if both the subject and unit agree. Strip
  // the matched span before the legacy currency parser sees a bare number.
  const digits='零一二三四五六七八九';
  function roundNumber(raw){
    const s=raw.replace(/两/g,'二');
    if(/^\d{1,3}$/.test(s))return Number(s);
    if(!/^(?:一百(?:零?[一二三四五六七八九]|[一二]?十[一二三四五六七八九]?)?|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])$/.test(s))return NaN;
    const rest=s.replace(/^一百零?/,'');
    const [a,b]=rest.split('十');
    return (s.startsWith('一百')?100:0)+(b===undefined?(a?digits.indexOf(a):0):(a?digits.indexOf(a):1)*10+(b?digits.indexOf(b):0));
  }
  function roundTerms(input=''){
    const limits=[];
    let unknown=false;
    const scope='(?:AI|模型|调用AI|调用模型|项目|接口|API|Harness|DeepSeek|Codex|OpenCode|千问)';
    const action='(?:调用|工作|运行|执行|请求|对话|处理|使用|协作|消耗|进行|用|跑|做)';
    const bound='(?:最多|至多|上限|限制在|控制在|限于|限用|限|不得超过|不能超过|不要超过|不超过|不多于|不高于|只允许|只能|≤|<=)';
    const number='[+-]?[0-9零一二两三四五六七八九十百几.到至~～-]+';
    const subject=scope+'(?:的|本次|总共|合计|总|共)?'+action+'?(?:的)?(?:轮数|次数|轮次)?';
    const prefix='(?:'+subject+bound+'(?:为|是|设为|设置为|[:=])?'+action+'?|'+bound+action+'?'+scope+'(?:工作|调用)?|'+subject+'(?='+number+'(?:轮|次)(?:以内|之内|以下)))';
    const re=new RegExp('('+prefix+')('+number+')(轮|次)?(?:以内|之内|以下)?','gi');
    const text=String(input).normalize('NFKC').replace(/[^\S\n]/g,'').replace(re,(full,head,n,unit,pos,all)=>{
      const tail=all.slice(pos+full.length,pos+full.length+14);
      const labelled=/次数|轮数|轮次/.test(head);
      if(!unit&&!labelled)return full;
      if(/^(?:的)?(?:小?游戏|比赛|活动|抽奖|互动|面试|投票|竞赛|培训|问答游戏|演练|团建|分组)/.test(tail))return ' ';
      if(!unit&&/^(?:元|块|¥|人民币)/.test(tail))return full;
      const count=roundNumber(n);
      if(!Number.isInteger(count)||count<1||count>120)unknown=true;
      else limits.push(count);
      return /^项目/.test(head)?' ':'AI';
    });
    return {limits,unknown,text:text.replace(/AI(?:且|并且|并|同时|,)(?=费用|花费|成本|扣费|开销)/gi,'AI')};
  }
  function rounds(input){
    const {limits,unknown}=roundTerms(input);
    return {max:limits.length?Math.min(...limits):null,unknown};
  }
  const roundWarning='AI 轮数上限请用 1 到 120 的整数，例如“AI 最多 8 轮”。尚未发送。';
  function spending(input=''){
    const parts=roundTerms(input).text.replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1').split(/[。!?！？；;\n,]+/);
    let max=null,unknown=false;
    for(const raw of parts){
      const s=raw.replace(/\s/g,'');
      const scope=/(?:AI|模型|调用|推理|接口|API|余额|积分|token|Harness|DeepSeek|Codex|OpenCode|千问)/i;
      const no=/(?:不要|别|不允许|不得|禁止|不能|不准|无需|不想|避免|不)(?:使用|用|调用|产生|额外|再|任何|花费|消耗|扣除|走|启用|让|AI|模型|接口|付费的){0,9}(?:扣费|扣款|收费|花钱|额外费用|扣钱|付费|扣余额|扣积分|消耗余额|使用余额|用余额)|(?:仅|只|限)(?:用|允许|使用|选择|能用|可用|能使用)?免费(?:的)?(?:AI|模型|额度|工具|接口)|(?:AI|模型|调用)(?:必须|只用|只要|完全|需要|用)?免费/i;
      if(/(?:只用|仅用|用)?0元(?:AI|模型|接口)|(?:AI|模型|调用)(?:费|费用|预算)?(?:不得|不能|不许|不可|不要)?(?:超出|超过|高于)?0元/i.test(s)||no.test(s)&&(scope.test(s)||!/团建|活动|交通|公园|场地|门票|餐费|旅游|出行|住宿|游戏/.test(s))||/(?:别扣费|不要扣费|不扣费|不用付费模型|不使用付费模型)|^(?:免费|不花钱|只用免费|只要免费|免费模型|只用免费版)$/.test(s)){max=0;continue;}
      if(!scope.test(s))continue;
      const m=/(?:AI|模型|调用|推理|API|接口|token|Harness|DeepSeek|Codex|OpenCode|千问)(?:的|总|额外|本次|使用|调用|项目|合计|费用|费|用量|花费|成本|预算|金额|开销|最多|限额|上限|不超过|不能超过|控制在|不得超过|不能超过|限于|最多花|最多用|最多扣|是|为|设置|设|[:=≤]|人民币|¥){1,18}(\d+(?:\.\d+)?|零)(?![\d.万千wW])(?:元|块|人民币)?/i.exec(s);
      if(m&&/^(?:美(?:元|金|分)|英镑|欧元|港(?:元|币)|日(?:元|币)|韩元|新台币|台币|澳元|加元|分(?:钱)?|角(?:钱)?|毛(?:钱)?|(?:USD|GBP|EUR|JPY|HKD|TWD|CAD|AUD|KRW)\b|[$€£])/i.test(s.slice(m.index+m[0].length))){
        unknown=true;continue;
      }
      if(m&&/^(?:个?(?:字|行|项|条|人|组|份|token|小时|分钟|文件|表格|任务)|轮|次|页|天|秒)/i.test(s.slice(m.index+m[0].length)))continue;
      if(m&&/预算|费|成本|上限|最多|限额|控制在|不超过|不能超过|不得超过|花费|开销|金额|≤/.test(m[0])){
        if(m[1]==='零'||Number(m[1])===0)max=0;
        else if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(m[1]))unknown=true;
        else max=Math.min(max??Infinity,Math.round(Number(m[1])*100));
      }else if(/(?:AI|模型|调用|接口)(?:调用|总|的)?(?:费用|费|预算|成本)?(?:上限|最多|不超过|不得超过|限额|≤)/i.test(s))unknown=true;
    }
    return {max,unknown:unknown&&max!==0};
  }
  function feeGuard(input,feeFen){
    const rule=spending(input);
    if(rule.unknown)return {message:'没有读懂文字里的 AI 费用上限。请用数字和人民币元明确金额并核对设置，尚未发送。'};
    if(rule.max!=null&&(feeFen==null||feeFen>rule.max))return {...rule,message:'需求限制 AI 费用最多 '+rule.max/100+' 元，当前设置'+(feeFen==null?'未设上限':'为 '+feeFen/100+' 元')+'。请先核对，尚未发送。'};
    return null;
  }
  // Ranges are inclusive. Equal names or equal cell contents are not identities.
  function groupKey(f){
    const s=f.selection;
    return JSON.stringify([f.hash,f.name,s?.sheetIndex,s?.sheet,s?.total,[...(s?.columns||[])].sort((a,b)=>a-b),
      [...(f.allow||[])].sort(),[...(f.slots||[])].sort(),f.kind]);
  }
  function overlaps(items=[]){
    const groups=new Map();
    items.forEach((f,index)=>{
      if(!f.selection?.columns||!f.hash||f.revoked)return;
      const key=groupKey(f);
      if(!groups.has(key))groups.set(key,{key,index,name:f.name,sheet:f.selection.sheet,rows:new Set(),twice:new Set(),count:0});
      const g=groups.get(key);
      for(let n=f.selection.first;n<=f.selection.last;n++){
        if(g.rows.has(n))g.twice.add(n);
        g.rows.add(n);g.count++;
      }
    });
    return [...groups.values()].filter(g=>g.twice.size).map(g=>({...g,covered:g.rows.size,duplicates:g.twice.size,
      caption:g.name+(g.sheet?' · '+g.sheet:'')+' 覆盖 '+g.rows.size+' 行，其中 '+g.twice.size+' 行重复选择'}));
  }
  function mentionedAsInput(text,pos,token,sourceNames=[]){
    const before=text.slice(Math.max(0,pos-100),pos).split(/[。！？，,；;\n]/).at(-1);
    const after=text.slice(pos+token.length,pos+token.length+75).split(/[。！？，,；;\n]/)[0];
    const prior=before+token;
    const explicit=/(?:交付|另存为|写成|保存为|输出|导出|命名为|生成|提交|更新后另存|提供|必须给我|制作|转成|转为|改成)(?![^，。；]*上传)[^，。；]{0,25}$/;
    if(explicit.test(before)&&!/(?:别|不|无需)(?:再)?(?:交付|导出|输出|生成|提供)/.test(before))return false;
    if(/(?:上传了?|附上了|见附件|作为输入|提供的|给你的|给出的|我发的|参考|根据|读取|导入|按照|原有|收到的|发给你的|以附件|分析|查看|读一下|来自|所附)[^。；\n]{0,65}/.test(prior))return true;
    if(/^\s*(?:[」》”"]?\s*)(?:里|中|里面|内|是这次|里是|用来|列出的是|为来源|作为(?:原始)?(?:输入|资料|来源|参考)|仅供|已上传|是(?:原始|来源|输入)|是我给的)/.test(after))return true;
    if(/(?:只(?:需(?:要)?|写|要|给我|交付)|仅(?:需|写|要))\s*(?:写|给我|一份|一段|一条|简短|一则|一个|群|的)*(?:正文|通知|文字|文案|回复|摘要)/.test(text)&&!want.test(before))return true;
    return sourceNames.some(n=>n&&prior.toLowerCase().endsWith(n.toLowerCase()))&&!want.test(before);
  }
  function wanted(text,pos,token,sourceNames=[]){
    if(mentionedAsInput(text,pos,token,sourceNames))return false;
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
        if(key!=='ppt'&&!/^\.(?:docm?|xlsm?)$/i.test(token))return token;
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
  // Store only the original file types and the selected alternatives. Deleted
  // draft text and attachment paths must not be kept or sent to providers.
  function substitutions(keys=[]){
    if(!Array.isArray(keys)||keys.length>3||keys.some(key=>!['word','excel','ppt'].includes(key)))throw Error('请重新确认替代格式。');
    return unique(keys).map(key=>{
      const [,desc,suffix]=categories[key];
      const original={word:'旧版 Word（.doc 或 .docm）',excel:'旧版 Excel（.xls 或 .xlsm）',ppt:'可编辑演示文稿（PPT/PPTX）'}[key];
      return {key,original,desc,suffix,text:'原要求为'+original+'，已选择改用'+desc+'（.'+suffix+'），不生成原格式。'};
    });
  }
  function outputs(text='',sourceNames=[]){
    const names=[],types=[],counts={};
    const pattern=/(?:^|[^a-zA-Z\d_.:/\\-])([a-zA-Z\d_][a-zA-Z\d_./-]{0,99}\.(?:md|txt|tsv|csv|xlsx|docx|pdf|json|html|css|js|cjs|mjs|jsx|ts|tsx|py|java|go|rs|sql|xml|vue|yaml|yml|toml|c|cpp|h|cs))(?=$|[^a-zA-Z0-9_])/gi;
    for(const m of text.matchAll(pattern)){
      const prefix=text.slice(0,m.index+1).split(/[。！？\n；，,]/).at(-1);
      if(/(?:输入|参考|读取|例子|例如|比如|忽略|不要|不需要|无需|改掉|原文件|根据|基于|分析|导入|使用)[^，。]{0,24}$/.test(prefix)&&
        !/(?:输出|导出|写为|写|另存为|生成|交付|文件名)[^，。]{0,12}$/.test(prefix))continue;
      if(!mentionedAsInput(text,m.index+m[0].length-m[1].length,m[1],sourceNames))names.push(m[1]);
    }
    const re=/(?:文件名|名称|命名|输出|交付|生成|创建|保存|导出|制作|给我|给出|写成|整理成|整理为|改为|改成|转成|写|提供|附上|网页|文件|做|[，,、和与及\s]|^)(?:为|叫|是|成|到)?[\s:：\x60“「《"]*(?:[一两二三四五12345]?[份张个]|一份名为)?[\s\x60“「《"]*([\u3400-\u9fff][\u3400-\u9fffa-zA-Z\d_./-]{0,90}?\.(?:md|txt|csv|tsv|xlsx|docx|pdf|json|html))(?=$|[^a-zA-Z0-9_])/gi;
    for(const m of text.matchAll(re)){
      let token=m[1].replace(/^(?:请帮我|帮我|请|分别|请分别|只|需要|再|并)?(?:给我|给出|交付|提供|提交|输出|生成|导出|附上|制作|创建|写成|写|做|要|保存为|改为|改成)(?:为|一份|一张|一个|两份|两张)?/,'');
      if(token.startsWith('.'))token=m[1];
      const pos=m.index+m[0].length-token.length;
      if(!token||/^(?:给我|帮我|请|做一|交付|生成|命名|输出|导出|离线|保存为|需要|根据|参考|读取|输入|使用|示例|不要|忽略|基于|导入|无需|不需要|不交付|不生成)(?!\.)/.test(token))continue;
      const before=text.slice(Math.max(0,pos-70),pos).split(/[，,。；;\n]/).at(-1);
      if(!before&&!m.index&&m[0]===token&&skip.test(m[0]))continue;
      if(mentionedAsInput(text,pos,token,sourceNames)||skip.test(before)&&!wanted(text,pos,token,sourceNames))continue;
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
    for(const m of text.matchAll(tokens)){
      const token=m[0],key=ext[token.replace(/^\./,'').toLowerCase()];
      const type=({word:'docx',excel:'xlsx',pdf:'pdf'})[key];
      if(!type||/^\.(?:docm?|xlsm?)$/i.test(token)||!wanted(text,m.index,token))continue;
      types.push(type);
      const n=quantity(text.slice(Math.max(0,m.index-18),m.index));
      if(n>1)counts[type]=Math.max(n,counts[type]||1);
    }
    if(/(?:更新|修改|编辑|补全|补齐|填好)[^，。；\n]{0,30}(?:表格|这张表|名单|Excel|xlsx)[^。；\n]{0,24}(?:另存|重新交付|交回|导出|保存一份)/i.test(text)&&!types.some(t=>t==='xlsx'||t==='csv'))
      types.push(sourceNames.some(n=>/\.csv$/i.test(n))?'csv':'xlsx');
    // Explicit requests for a standalone document must not disappear when a
    // neighbouring format changes. References to an input document do not count.
    if(/(?:给我|做|制作|写|交付|提供|需要|生成|输出|附上|再给|做成)\s*(?:一份|个|一个|一篇)?(?:独立的?|可编辑的?)?文档(?=$|[。；，\s、和与及加或+])/m.test(output)&&
       !/(?:纯文本文档|文档格式|文档说明|文档模板|文档内容|文档里|\.md\b|\.txt\b|PDF\s*文档)/i.test(output))types.push('docx');
    return {names:unique(names),types:unique(types),counts};
  }
  function adjusted(auto,ignored=[]){
    if(!Array.isArray(ignored)||ignored.length>48||ignored.some(x=>typeof x!=='string'||x.length>130))throw Error('交付设置有变化，请重新确认。');
    const names=auto.names.filter(n=>!ignored.includes('name:'+n));
    const types=auto.types.filter(n=>!ignored.includes('type:'+n));
    return {names,types,counts:Object.fromEntries(Object.entries(auto.counts||{}).filter(([t])=>types.includes(t)))};
  }
  function inferred(text,manual='',sources=[]){
    const auto=outputs(text,sources),fixed=list(manual);
    return [...(fixed.length?[]:auto.names.map(n=>({key:'name:'+n,label:n}))),
      ...auto.types.filter(t=>!fixed.some(n=>n.toLowerCase().endsWith('.'+t))||auto.counts[t]>1).map(t=>({key:'type:'+t,label:t.toUpperCase()+(auto.counts[t]?' × '+auto.counts[t]:'')}))];
  }
  function moneyModes(text){
    const kinds=[];
    if(/一总多明细|汇总表.{0,16}(?:明细|分表)|明细表.{0,16}汇总表|一张总表.{0,12}明细/.test(text))kinds.push('summary');
    if(/互为备选|二选一|多选一|择一|任选其一|各方案单独|分别控制|方案[互为各是]{1,3}备选/.test(text))kinds.push('alternative');
    if(/(?:共同|一起|全部|合并|汇总|加总|相加后?)(?:计入|纳入|算入|计作|计算|核算|按|受|计为)(?:同一|本次|一个|活动|团建|项目|整体|总)?(?:总)?(?:预算|金额|费用|上限)|(?:两|多|各|所有)张?表(?:金额|费用|的金额|的费用)?相加/.test(text)&&
        !/不(?:要|用|应|必|能)?(?:共同|一起|合并|相加)|不能相加|不计入/.test(text))kinds.push('joint');
    return kinds;
  }
  function askBudget(text,names=[],sources=[],ignored=[]){
    const data=names.filter(n=>/\.(xlsx|csv|tsv|json)$/i.test(n));
    const expense=/预算|金额|经费|报价|报销|花费|餐费|车费|费用|开支|餐饮|吃喝|餐食|伙食|交通|住宿|场地费|材料费|成本|支出/;
    const named=data.filter(n=>expense.test(n.replace(/^.*\//,'')));
    if(!expense.test(text)&&!named.length||moneyModes(text).length===1)return false;
    if(named.length>=2)return true;
    if(/(?:两|多|[2-9二三四五六七八九十])(?:份|张|套|个)(?:独立的?)?(?:预算|报价|金额|费用|开支|成本|支出)表|分别(?:出|做|列出|提供|制作|生成)(?:一张|一份)?(?:报价|预算|金额|费用)表/.test(text))return true;
    const auto=adjusted(outputs(text,sources),ignored);
    const count=['xlsx','csv','tsv','json'].reduce((n,k)=>n+(auto.types.includes(k)?(auto.counts[k]||1):0),0);
    return count>1&&/预算|经费|报价|费用|支出|成本/.test(text)&&!/(?:名单|报名|花名册|人员表|座位|分组表)/.test(text);
  }
  return {office,substitutions,outputs,list,adjusted,inferred,rounds,roundWarning,spending,feeGuard,overlaps,groupKey,moneyModes,askBudget};
})();
if(typeof module!=='undefined')module.exports=DeliveryIntent;
