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
  // Read only confirmed changes, in the order the user made them. Room
  // occupancy, subgroups and suggested alternatives never add travellers.
  function partySize(t,previous){
    const pending=/(?:也许|想再|可能|有可能|如果|假如|考虑|要不要|打算|待定|不确定|暂不|别再|不要|不再|不会|还有可能)[^,。;\n]{0,12}$/;
    const additions=list(t,'(?:新增|再来|加上|追加|增加|再加上?|多了|加入|又来|再带|多带|再有|再多)(?:了)?('+n+')(?:个)?(?:位|人(?!间|均|民币|次|房|座)|朋友|同学|伙伴|大人|儿童|孩子)|(?:朋友|同学)?('+n+')(?:个|位|人)(?:朋友|同学|伙伴)?(?:也|要|会|也要|确定)?(?:加入|参加|过来)');
    const possible=list(t,'(?<![第人均每间\\d.])('+n+')(?:个)?(?:人(?!间|均|民币|次|房|座|一间|一组|一桌|每间)|位(?:成人|游客|同伴|朋友|同行))');
    const explicit=possible.filter(m=>{
      const before=t.slice(0,m.index),after=t.slice(m.index+m[0].length);
      return !pending.test(before)&&!/^(?:可能|待定|或许|暂未确定|还没确定|未确定|一房|同住一间|住一间|一桌)/.test(after)&&
        !/(?:每|各|每间|每天|按房间|房住|一间住|每间住|每组住|可住|容纳|限住|单间住|入住上限|住满|人均|至少|至多|活动限|上限|套餐|可供|每组|男女各|分组|每桌|每间房住|一房|能住|间住|单间|房间住|只住)$/.test(before)&&
        !additions.some(a=>m.index>=a.index&&m.index<a.index+a[0].length);
    });
    const final=explicit.findLast(m=>/(?:共计?|合计|总共|全队|现在|最终|一起|改为|改成|按|变为|变成|增至|增加到|调整为|总人数)(?:为|是|有|:|=)?$/.test(t.slice(0,m.index)));
    const group=new RegExp('('+n+')大('+n+')小|('+n+')(?:位|个|名)?(?:大人|成人)(?:和|加|带|、|,|及|\\+)?('+n+')(?:位|名|个)?(?:小孩|孩子|儿童|小朋友)').exec(t);
    const labelled=list(t,'(?:总人数|同行人数|出游人数|人数)(?:共计|为|是|共|:|=)?('+n+')(?=人|位|个|[,。;、\\n]|$)').filter(m=>!pending.test(t.slice(0,m.index))).at(-1);
    const base=final||labelled||explicit.find(m=>!additions.length||m.index<additions[0].index);
    let count=number(base?.[1])||previous;
    if(!base){
      const friends=new RegExp('我(?:和|跟|带)('+n+')(?:个|位|名)?(?:朋友|同学|伙伴)').exec(t);
      if(group&&!pending.test(t.slice(0,group.index)))count=number(group[1]||group[3])+number(group[2]||group[4])||previous;
      else if(friends)count=number(friends[1])+1;
      else if(/独自|独行|单人游|自己一个人/.test(t))count=1;
      else if(/双人(?:游|同游|出行|旅行|自由行|[一二两三四五六七八九十0-9]+[天日])/.test(t))count=2;
    }
    for(const a of additions){
      if(!count||a.index<(base?.index||0)||pending.test(t.slice(0,a.index))||
          /(?:包含|包括|其中|含|已经计入|其中有|其中含有|内含|已含|算上)[^,。;\n]{0,3}$/.test(t.slice(0,a.index))||
          /^(?:可能|待定|或许|是否|吗|还没确定|还不确定|不一定|未确定)/.test(t.slice(a.index+a[0].length)))continue;
      count+=number(a[1]||a[2])||0;
    }
    return count;
  }
  function facts(parts){
    let people,days,nights;
    for(const value of parts){
      const t=normal(value);
      people=partySize(t,people);
      const duration=list(t,'(?<![第每再加减.\\d])('+n+')(?:个)?(?:天|日游)(?!前|后|内)(?:[，,、和]?('+n+')(?:晚|夜))?').at(-1);
      const length=new RegExp('(?:旅途天数|行程天数|天数)(?:为|是|:|=)?('+n+')(?![晚日元0-9])').exec(t);
      if(length&&number(length[1])){days=number(length[1]);nights=undefined;}
      if(duration&&number(duration[1])){days=number(duration[1]);nights=number(duration[2]);}
      const stay=list(t,'(?:住|住宿|共住|连住|共计)('+n+')(?:晚|夜)').at(-1);
      if(stay)nights=number(stay[1]);
    }
    return {people,days,nights};
  }
  // Bare “上海攻略” needs travel questions. Exclude tool guides and
  // other non-travel uses of 攻略 before accepting the shorthand.
  const shortPlace=text=>/(?:^|[，,。；;\n]|做份|做一个|做一份|规划|给我|来份|去|到)(?:北京|上海|天津|重庆|深圳|广州|成都|杭州|南京|厦门|苏州|武汉|西安|长沙|福州|三亚|大理|丽江|香港|澳门|[\p{Script=Han}]{2,6}(?:市|省|岛|镇|景区|古城|山|湖|乐园))(?:的|周末|打卡|美食|自由行)?攻略/u.test(text);
  function travel(text){
    if(/(?:小游戏|贪吃蛇|游戏(?:开发|代码)|通知|群公告|宣传文案|广告语|(?:写|制作|实现).{0,10}(?:程序|小程序|网站|应用|app|脚本)|测试用例|翻译|改错|润色|校对|总结已有)/i.test(text)&&
      !/(?:另外|另做|并做|也要).{0,9}(?:旅游|旅行)攻略/.test(text))return false;
    if(/(?:去|到|前往)[\p{L}]{2,9}(?:玩|逛|住|待|度假)(?:[一二两三四五六七八九十\d]+天|[，,。；;]|$)/u.test(text)&&/行程|规划|排一下|安排|路线|攻略|吃喝|住宿|日程/.test(text))return true;
    if(shortPlace(text))return true;
    if(/攻略/.test(text)&&/(?:从.{1,10}(?:到|去|往|出发)|[一二两三四五六七八九十\d]+(?:日游|天[一二两三四五六七八九十\d]+[夜晚])|亲子游|自驾游|自由行|酒店住宿|往返车票)/.test(text))return true;
    return /[一二两三四五六七八九十\d]+日游(?:攻略|计划|安排|方案|行程|路线)|旅行攻略|旅游攻略|出行攻略|游玩攻略|旅(?:游|行)计划|出游计划|(?:旅游|旅行|自驾|出行|游玩|自由行)(?:安排|行程|方案)|(?:旅行|旅游|自驾游|自由行|去.{1,10}玩).{0,26}(?:攻略|行程|每天|住宿|安排)|(?:去|到).{1,8}(?:日游|游玩|旅行|旅游).{0,10}计划/.test(text);
  }
  // A ↔ B states both places. “当地往返酒店” or “高铁往返上海” does not.
  function roundTrip(text){
    for(const match of text.matchAll(/([\p{Script=Han}]{2,18})(?:往返|来回|↔|⇄)([\p{Script=Han}]{2,18})/gu)){
      const from=match[1].split(/(?:从|出发地为|坐高铁|高铁|飞机|火车|自驾|路线为|路线是|出发地是|个人|同行|出发地|我要|我们|一行|计划)/).at(-1);
      const to=match[2].split(/(?:高铁|动车|飞机|火车|自驾|交通|车票|机票|车费|游玩|游览|旅游|旅行|全程|玩|费用|预算|攻略|行程|往返|[一二两三四五六七八九十]+[天日])/)[0];
      const valid=str=>/^[\p{Script=Han}]{2,9}$/u.test(str)&&
        !/(?:酒店|住宿|交通|车站|市区|本地|当地|目的地|出发地|未定|待定|需要|安排|预留|负责|不含|包括|包含|计划|仅算|预估|按|计算|地铁|机场|学校|景点|旅费|全程|考虑|含|动车|当天|每天|可以|想去|门票|之间|旅游|旅行|费用|预算|餐饮|回程)/.test(str);
      if(valid(from)&&valid(to)&&from!==to)return {from,to};
    }
  }
  function confirmPeople(text){
    return /(?:^|[，,。;；\n]|(?<!不|不用|无需|不要|不必|别)(?:请|记得|开始前|出发前|动手前|先向我|先跟我))(?:务必|一定要|需要|请|要|先|再|主动|向我|找我|和我|跟我|与我|让(?:我|你)){0,6}(?:确认|问清楚?|问(?:我|一下|下)?|核实|询问|再问|补问)(?:一下|清楚|下|我|具体|实际|参加|出行|同行|参与|出游|全班|总|的|本次|最终|有|共|一共){0,6}(?:人数|几(?:个)?人|多少(?:个)?人|多少位)/.test(text)||
      /(?:人数|几个人|多少人)(?:请|要|需要|务必)?先(?:问我|确认|跟我确认|核实)/.test(text);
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
    const known=facts([text]);
    const requiredPeople=confirmPeople(text)&&!known.people;
    if(!trip){
      if(requiredPeople)questions.push({id:'people',label:'一共几个人',required:true,example:'如 40 人'});
      return {trip:false,questions,assumptions,recommendation};
    }
    const estimate=/(?:只做|仅作|仅做|仅需|只需|先做|可以|允许|先按|直接|大致)(?:价格|费用|大概|合理)?(?:估算|估计|估价|预估)|(?:估算|估价|预估)(?:即可|就行|为主|为准)|自行假设|按合理假设|不用追问|无需追问|自行安排|以(?:所附)?资料为准/.test(text)&&
      !/(?:禁止|不许|不能|不要|不允许)(?:自行|只做|先按)?(?:估算|假设)/.test(text);
    const route=roundTrip(text);
    function ask(id,label,example,fallback){
      if(id==='people'&&requiredPeople){questions.push({id,label,example,required:true});return;}
      if(!estimate)questions.push({id,label,example,fallback});
      assumptions.push(fallback);
    }
    const place=!!route||shortPlace(text)||/[\p{Script=Han}]{2,7}[一二两三四五六七八九十\d]+日游/u.test(text.replace(/帮我|给我|一份|旅行/g,''))||/(?:目的地|去往|去|飞往|游览|前往|到达|抵达|到|在)(?:为|是|:)?[\p{L}]{2,12}(?:玩|住|游|逛|待|旅行|度假|出发|看|吃|拍|走|[，,。；;\n]|$)/u.test(text)||
      /(?:[\p{Script=Han}]{2,9}(?:市|县|省|区|岛|镇|山|湖|湾|古城|草原|公园|乐园)|[\p{Script=Han}]{2,7})(?:[一二两三四五六七八九十\d]+(?:天|日游))?(?:旅行|旅游|游玩|自驾游|自由行|亲子游|出行|日游)(?:攻略|行程|计划|安排|方案)/u.test(text.replace(/从.{1,10}出发|[帮请给为]我|制作|整理|规划|准备|设计|安排|想要|需要|[写做来给]|一份|一套|一篇|一个|几天|全家|亲子|周末|短途|国内|假期|[\d一二两三四五六七八九十]+个?人|详细的?|完整的?|的/g,''));
    if(!place&&!/(?:去|到)[\p{Script=Han}]{2,8}(?:玩|逛|住|待|度假|[一二两三四五六七八九十\d]+天)/u.test(text)||/(?:目的地|去哪)(?:未定|待定|还没定|没想好)/.test(text)&&!/(?:目的地|改去)[:为][^\s，,。；;]+/.test(text))ask('place','想去哪里','如 上海','目的地暂不指定，只给通用路线');
    if(!known.days&&!/\d{1,2}[.月/-]\d{1,2}日?(?:至|到|[-~—])(?:\d{1,2}[.月/-])?\d{1,2}日?|周[一二三四五六日末]到周[一二三四五六日]|当天往返/.test(text))ask('days','玩几天','如 5 天','暂按 3 天 2 晚');
    if(!known.people&&!/我和(?:我)?(?:朋友|老公|老婆|对象|爱人|伴侣|女朋友|男朋友)两人|情侣两人|双人游/.test(text))ask('people','几个人同行','如 4 人','暂按 2 人同行');
    const local=/(?:不含|不算|不计|不考虑|无需|不需要|不包括).{0,8}(?:大交通|往返|车票|机票|城际)|当地出发|只安排当地|本地游|抵达后开始|只算当地|仅市内/.test(text);
    const origin=!!route||/(?:出发[城市地点]{1,2}|起点|始发地)(?:为|是|:)?[\p{L}]{2,12}|[\p{L}]{2,8}出发|从[\p{L}]{1,10}(?:到|飞|去|往)/u.test(text);
    const expense=!/(?:不用|不要|不做|不考虑|无需|不含|不需要).{0,5}(?:预算|开销|费用)|只要路线|只做路线/.test(text);
    const transport=/交通|往返|机票|车票|高铁|航班|城际|自驾/.test(text);
    if(!local&&!origin&&(transport||expense))ask('origin','从哪里出发','如 北京，可填“只算当地”','只算当地，不含城际往返');
    const amount=/(?:预算|费用|花费|开销|经费|人均)(?!表).{0,9}(?:\d|[零一二两三四五六七八九十百千万]+(?:元|万|千|百))|[0-9万千百]+元(?:以内|以下|左右|预算)|(?:人|全家|全队|全程|大家)(?:总共|共计|合计|一共|总计)\d+(?:\.\d+)?(?:万|千)?元|预算(?:暂时|先)?(?:不设限|不限|待定|未定|不定|自定)|不设(?:上限|预算)/.test(text.replace(/(?:AI|模型|接口)(?:的)?(?:费用|预算|花费|开销)[^，,。；;\n]*/ig,''));
    if(expense&&!amount)ask('budget','全队预算是多少','如 10000 元，可填“不限”','按经济型估算，不设旅行预算上限');
    if(!/\d{4}(?:年|[.\/-])\d{1,2}/.test(text))assumptions.push('不指定年份，不推断节假日开放时间');
    assumptions.push('价格仅供估算，出发前核实');
    return {trip:true,questions,assumptions,recommendation,estimate,known,...(route?{route}:{})};
  }
  function answer(id,value){
    const v=value.normalize('NFKC').trim();
    if(!v)return '';
    if(id==='budget')return /^(?:不限|无|待定|不设限)$/.test(v)?'旅行预算不限':'全队旅行总预算'+v+(/[\d万千百]$/.test(v)?'元':'');
    if(id==='origin')return /只算当地|不含往返|市内|当地出发/.test(v)?'只算当地，不含城际往返':'出发地为'+v;
    if(id==='place')return '目的地为'+v;
    if(id==='days')return '行程'+v+(/[\d一二三四五六七八九十两]$/.test(v)?'天':'');
    const size=/^(?:共计?|总共|一共|全队)?([零一二两三四五六七八九十百\d]+)(?:个?人|位|名|个)?(?:朋友|同学|同行|游客|成人)?$/.exec(v);
    if(size)return '全队'+size[1]+'人';
    return '全队'+v+(/[\d一二三四五六七八九十两]$/.test(v)?'人':'');
  }
  return {inspect,answer,estimateOption,sheetOption,travel,facts,number};
})();
if(typeof module!=='undefined')module.exports=ProjectChecklist;
