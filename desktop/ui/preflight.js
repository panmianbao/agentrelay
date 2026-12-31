'use strict';
// Runs in the composer and again at the actual start/queue boundary. Only
// direct user text is considered. No provider, attachment or disk access.
const ProjectChecklist=(()=>{
  const n='[一二两三四五六七八九十百零〇0-9]{1,5}';
  const list=(s,source)=>[...s.matchAll(new RegExp(source,'g'))];
  const normal=s=>String(s||'').normalize('NFKC').replace(/[ \t]/g,'');
  function number(s){
    if(!s)return;
    if(/^\d+$/.test(s))return Number(s);
    const digits='零一二三四五六七八九';
    const v=Array.from(s.replace(/两/g,'二').replace(/〇/g,'零'),c=>digits.indexOf(c));
    if(v.every(x=>x>=0))return Number(v.join(''));
    if(/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(s))return (v.length===1||v[0]===-1?1:v[0])*10+Math.max(0,v.at(-1));
  }
  function facts(parts){
    let people,days,nights;
    for(const value of parts){
      const t=normal(value);
      const party=list(t,'(?<![第人均每间\\d.])('+n+')(?:个)?(?:人(?!间|均|民币|次|房|座|一间|一组|一桌|每间)|位(?:成人|游客|同伴|朋友|同行))');
      const explicit=party.filter(m=>!/(?:每|各|每间|每天|按房间|房住|一间住|每间住|每组住|可住|人均|至少|至多|能容纳|活动限|上限|套餐|可供|每组|男女各)$/.test(t.slice(0,m.index)));
      const addition=new RegExp('(?:新增|再来|增加|再加|多了|加入|又来|再带)('+n+')(?:个)?(?:位|人|朋友)|(?:朋友)?('+n+')(?:个|位|人)(?:朋友)?(?:也|要|会)?(?:加入|参加|同行|过来)').exec(t);
      const final=explicit.findLast(m=>/(?:共计?|合计|总共|全队|现在|最终|一起|改为|改成|按|变为|变成|总人数为?)$/.test(t.slice(0,m.index)));
      const group=new RegExp('('+n+')大('+n+')小').exec(t);
      const labelled=new RegExp('(?:总人数|同行人数|出游人数|人数)(?:共计|为|是|共|:|=)?('+n+')(?=人|位|个|[,。;、\\n]|$)').exec(t);
      const total=number((final||labelled||explicit[0])?.[1]);
      const plus=number(addition?.[1]||addition?.[2]);
      if(plus&&people&&!final&&(!total||total===plus))people+=plus;
      else if(total)people=total;
      else if(group)people=number(group[1])+number(group[2])||people;
      else if(/独自|独行|单人游|自己一个人/.test(t))people=1;
      else if(/双人(?:游|同游|出行|旅行|自由行|[一二三四五六七八九十0-9]+[天日])/.test(t))people=2;
      const duration=list(t,'(?<![第每再加减.\\d])('+n+')(?:个)?(?:天|日游)(?!前|后|内)(?:[，,、和]?('+n+')(?:晚|夜))?').at(-1);
      const length=new RegExp('(?:旅途天数|行程天数|天数)(?:为|是|:|=)?('+n+')(?![晚日元0-9])').exec(t);
      if(length&&number(length[1])){days=number(length[1]);nights=undefined;}
      if(duration&&number(duration[1])){days=number(duration[1]);nights=number(duration[2]);}
      const stay=list(t,'(?:住|住宿|共住|连住|共计)('+n+')(?:晚|夜)').at(-1);
      if(stay)nights=number(stay[1]);
    }
    return {people,days,nights};
  }
  function travel(text){
    if(/(?:小游戏|贪吃蛇|游戏(?:开发|代码)|通知|群公告|宣传文案|广告语|(?:写|制作|实现).{0,10}(?:程序|小程序|网站|应用|app|脚本)|测试用例|翻译|改错|润色|校对|总结已有)/i.test(text)&&
      !/(?:另外|另做|并做|也要).{0,9}(?:旅游|旅行)攻略/.test(text))return false;
    if(/攻略/.test(text)&&/(?:从.{1,10}(?:到|去|往|出发)|[一二两三四五六七八九十\d]+(?:日游|天[一二两三四五六七八九十\d]+[夜晚])|亲子游|自驾游|自由行|酒店住宿|往返车票)/.test(text))return true;
    return /[一二两三四五六七八九十\d]+日游(?:攻略|计划|安排)|旅行攻略|旅游攻略|出行攻略|游玩攻略|旅(?:游|行)计划|出游计划|(?:旅游|旅行|自驾|出行|游玩|自由行)(?:安排|行程|方案)|(?:旅行|旅游|自驾游|自由行|去.{1,10}玩).{0,26}(?:攻略|行程|每天|住宿|安排)|(?:去|到).{1,8}(?:日游|游玩|旅行|旅游).{0,10}计划/.test(text);
  }
  const estimateOption='只做估算，缺少的信息按合理假设安排，请注明暂用条件和出发前需要核实的事项。';
  const sheetOption='另附一份可改价的 Excel 预算表，逐项列出数量、单价和金额，末行合计。';
  function inspect(brief,criteria={},ignored=[]){
    const text=normal(brief),trip=travel(text);
    const chosen=[...(criteria.types||[]),...(criteria.names||[]).map(f=>f.split('.').at(-1).toLowerCase())];
    const skipSheet=chosen.some(k=>['csv','tsv','xlsx'].includes(k))||ignored.some(k=>k==='type:xlsx'||/\.xlsx$/i.test(k))||
      /(?:只要|只需|只交|仅做|仅需|只做)(?!估算|预算|估价).{0,10}(?:正文|文字|文档|Word|PPT|PDF|路线)|(?:不要|不用|无需|不做|不需要|不必|取消|不含|不考虑|别|去掉|免去).{0,14}(?:预算|价格|费用|花费|金额|表格|单独的?表|明细表|Excel|xlsx)|(?:费用|预算|表格|Excel|明细表)(?:不用|不要|不需要|无需)|(?:表格|费用|明细).{0,6}(?:正文里?|文中|文档内|不单独)/i.test(text);
    const moneyFields=(text.match(/交通|车票|机票|住宿|餐饮|餐费|门票|场地|物料|奖品|人工费|运费|税费|材料费/g)||[]);
    const itemized=/(?:预算|经费|费用|报价|成本|报销|支出)(?:的)?(?:明细|清单|分项|拆分|逐项|构成)|(?:列出|拆分|分项|逐项|分别).{0,9}(?:费用|报价|金额|预算)/.test(text)||
      new Set(moneyFields).size>1&&/预[算计]|费用|金额|开销|元|支出/.test(text);
    const recommendation=!skipSheet&&!/(?:通知|公告|小游戏|贪吃蛇|翻译|核对已有|不做预算|只写一段|只给一句|发布消息)/.test(text)&&
      (itemized||trip&&(/预算|花费|费用|开销/.test(text)||chosen.some(k=>['docx','pptx','pdf'].includes(k))));
    const questions=[],assumptions=[];
    if(!trip)return {trip:false,questions,assumptions,recommendation};
    const estimate=/(?:只做|仅作|仅做|仅需|只需|先做|可以|允许|先按|直接|大致)(?:价格|费用|大概|合理)?(?:估算|估计|估价|预估)|(?:估算|估价|预估)(?:即可|就行|为主|为准)|自行假设|按合理假设|不用追问|无需追问|自行安排|以(?:所附)?资料为准/.test(text)&&
      !/(?:禁止|不许|不能|不要|不允许)(?:自行|只做|先按)?(?:估算|假设)/.test(text);
    const known=facts([text]);
    function ask(id,label,example,fallback){
      if(!estimate)questions.push({id,label,example,fallback});
      assumptions.push(fallback);
    }
    const place=/[\p{Script=Han}]{2,7}[一二两三四五六七八九十\d]+日游/u.test(text.replace(/帮我|给我|一份|旅行/g,''))||/(?:目的地|去往|去|飞往|游览|前往|到达|抵达|到|在)(?:为|是|:)?[\p{L}]{2,12}(?:玩|住|游|逛|待|旅行|度假|出发|看|吃|拍|走|[，,。；;\n]|$)/u.test(text)||
      /(?:[\p{Script=Han}]{2,9}(?:市|县|省|区|岛|镇|山|湖|湾|古城|草原|公园|乐园)|[\p{Script=Han}]{2,7})(?:[一二两三四五六七八九十\d]+(?:天|日游))?(?:旅行|旅游|游玩|自驾游|自由行|亲子游|出行|日游)(?:攻略|行程|计划|安排|方案)/u.test(text.replace(/从.{1,10}出发|[帮请给为]我|制作|整理|规划|准备|设计|安排|想要|需要|[写做来给]|一份|一套|一篇|一个|几天|全家|亲子|周末|短途|国内|假期|[\d一二两三四五六七八九十]+个?人|详细的?|完整的?|的/g,''));
    if(!place||/(?:目的地|去哪)(?:未定|待定|还没定|没想好)/.test(text)&&!/(?:目的地|改去)[:为][^\s，,。；;]+/.test(text))ask('place','想去哪里','如 上海','目的地暂不指定，只给通用路线');
    if(!known.days&&!/\d{1,2}[.月/-]\d{1,2}日?(?:至|到|[-~—])(?:\d{1,2}[.月/-])?\d{1,2}日?|周[一二三四五六日末]到周[一二三四五六日]|当天往返/.test(text))ask('days','玩几天','如 5 天','暂按 3 天 2 晚');
    if(!known.people&&!/我和(?:我)?(?:朋友|老公|老婆|对象|爱人|伴侣|女朋友|男朋友)两人|情侣两人|双人游/.test(text))ask('people','几个人同行','如 4 人','暂按 2 人同行');
    const local=/(?:不含|不算|不计|不考虑|无需|不需要|不包括).{0,8}(?:大交通|往返|车票|机票|城际)|当地出发|只安排当地|本地游|抵达后开始|只算当地|仅市内/.test(text);
    const origin=/(?:出发[城市地点]{1,2}|起点|始发地)(?:为|是|:)?[\p{L}]{2,12}|[\p{L}]{2,8}出发|从[\p{L}]{1,10}(?:到|飞|去|往)/u.test(text);
    const expense=!/(?:不用|不要|不做|不考虑|无需|不含|不需要).{0,5}(?:预算|开销|费用)|只要路线|只做路线/.test(text);
    const transport=/交通|往返|机票|车票|高铁|航班|城际|自驾/.test(text);
    if(!local&&!origin&&(transport||expense))ask('origin','从哪里出发','如 北京，可填“只算当地”','只算当地，不含城际往返');
    const amount=/(?:预算|费用|花费|开销|经费|人均)(?!表).{0,9}(?:\d|[零一二两三四五六七八九十百千万]+(?:元|万|千|百))|[0-9万千百]+元(?:以内|以下|左右|预算)|预算(?:不设限|不限|待定|未定|自定)|不设(?:上限|预算)/.test(text.replace(/(?:AI|模型|接口)(?:的)?(?:费用|预算|花费|开销)[^，,。；;\n]*/ig,''));
    if(expense&&!amount)ask('budget','全队预算是多少','如 10000 元，可填“不限”','按经济型估算，不设旅行预算上限');
    if(!/\d{4}(?:年|[.\/-])\d{1,2}/.test(text))assumptions.push('不指定年份，不推断节假日开放时间');
    assumptions.push('价格仅供估算，出发前核实');
    return {trip:true,questions,assumptions,recommendation,estimate,known};
  }
  function answer(id,value){
    const v=value.normalize('NFKC').trim();
    if(!v)return '';
    if(id==='budget')return /^(?:不限|无|待定|不设限)$/.test(v)?'旅行预算不限':'全队旅行总预算'+v+(/[\d万千百]$/.test(v)?'元':'');
    if(id==='origin')return /只算当地|不含往返|市内|当地出发/.test(v)?'只算当地，不含城际往返':'出发地为'+v;
    if(id==='place')return '目的地为'+v;
    if(id==='days')return '行程'+v+(/[\d一二三四五六七八九十两]$/.test(v)?'天':'');
    return '全队'+v+(/[\d一二三四五六七八九十两]$/.test(v)?'人':'');
  }
  return {inspect,answer,estimateOption,sheetOption,travel,facts,number};
})();
if(typeof module!=='undefined')module.exports=ProjectChecklist;
