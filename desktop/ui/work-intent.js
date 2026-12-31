'use strict';
// Local parsing is a suggestion. Only an explicit choice binds people to a job.
const WorkIntent=(()=>{
  const names={codex:'Codex',opencode:'OpenCode',dsh:'DeepSeek Harness',qwenwork:'千问办公',ollama:'Ollama',lmstudio:'LM Studio'};
  const aliases=/\b(?:open[ -]?code|codex|deep[ -]?seek(?:[ -]?harness)?|harness|dsh|qwen(?:work)?|ollama|lm[ -]?studio)\b|千问(?:办公)?/ig;
  const id=s=>{
    const flat=s.toLowerCase().replace(/[ -]/g,'');
    if(/deepseek|harness|dsh/.test(flat))return 'dsh';
    if(/千问|qwen/.test(flat))return 'qwenwork';
    return flat;
  };
  const prompt=text=>String(text||'').normalize('NFKC').replace(/[“「『"][^”」』"\n]{0,2000}[”」』"]/g,'「引文」').trim();
  const named=text=>[...new Set([...prompt(text).matchAll(aliases)].map(m=>id(m[0])))];
  const jobWords=/(?:执笔|起草|写初稿|写草稿|拟稿|撰写|草拟|写作|拟写|负责写|写通知|生成初稿|先写|代写|负责执行|执行|核算|计算|带队|牵头|当负责人|做负责人|担任负责人|任负责人|统筹|主导|规划分工|总负责|分配任务|负责人|复核|审核|检查|验收|把关|审校|审阅|校对|审稿|复查)/g;
  const role=word=>/检查|核|验收|把关|审|校对|复查/.test(word)&&word!=='核算'?'reviewer':
    /牵头|带队|负责人|统筹|主导|规划分工|总负责|分配任务/.test(word)?'leader':'worker';
  const kind=word=>/核算|计算/.test(word)?'核算':/执行/.test(word)?'执行':'起草';
  function roles(text){
    const s=prompt(text);
    const matches=[...s.matchAll(aliases)];
    if(matches.length<1||/不要让|不要用|无需使用|不用让|无需让|不能让|不要交给|不交给|别让|禁止使用/.test(s))return null;
    const assigned={};
    let ambiguous=false;
    function add(agent,word){
      const r=role(word);
      if(assigned[r]&&assigned[r]!==agent)ambiguous=true;
      assigned[r]=agent;
      if(r==='worker')assigned.work=kind(word);
    }
    const last=matches.at(-1);
    const end=s.slice(last.index+last[0].length).split(/[，,。；;\n]/)[0];
    const together=matches.length===2&&/^\s*(?:和|与|、|跟|及|\+)\s*$/.test(s.slice(matches[0].index+matches[0][0].length,last.index));
    if(together){
      const both=end.match(jobWords)||[];
      if(!end.includes('分别')||both.length!==2)return null;
      both.forEach((word,i)=>add(id(matches[i][0]),word));
    }else{
      matches.forEach((m,i)=>{
        const tail=s.slice(m.index+m[0].length,matches[i+1]?.index).split(/[,，、。;；\n]/)[0].trim();
        if(/^(?:不|无需|不用|别|不要|禁止)/.test(tail))return;
        const word=tail.match(jobWords)?.[0];
        if(word&&tail.indexOf(word)<=12)add(id(m[0]),word);
        else if(/^(?:负责|来负责|负责全局|作为领导)$/.test(tail))add(id(m[0]),'总负责');
      });
    }
    return ambiguous||!assigned.worker&&!assigned.reviewer&&!assigned.leader?null:assigned;
  }
  function advise(text,chosen){
    const raw=String(text||'').trim(),s=prompt(raw);
    const edit=/润色|翻译|译成|翻成|改写|改得|改成|更礼貌|更客气|校对这句|精简|缩写/.test(s);
    const sentence=edit?s.split(/[：:]/)[0]:s;
    const multi=named(sentence).length>1||!!roles(sentence)||/多人协作|多人分工|分别(?:起草|核算)|独立(?:检查|复核|验收)|交叉(?:验证|复核)|自动分工/.test(sentence);
    const intent=typeof module!=='undefined'?require('./requests.js'):DeliveryIntent;
    const files=(chosen||intent.items(intent.outputs(edit?sentence:raw))).reduce((n,v)=>n+v.quantity,0);
    const complex=/(?:复核|核算|汇总|算出|对账|分组|统计|复算|检查|验收|计算|审核|规划|策划|列出明细|排期|核对|制作|编制)(?![的了])|(?:生成|整理|做|出|写|拟|给出|列)(?:一份|一张|个|.{0,50}并)?(?:方案|计划书|报表|表格|明细|预算表|清单|网页|日程)|先.{1,50}再|并(?:做|写|提供|生成|核对|提交|安排)/;
    const short=/通知|提醒|短句|简短|短信|邮件|文案|摘要|诗|取名|起名|标题|口号|祝福|改一句|改下|改一下|一句|建议|小贴士|压缩|校对|拟个|简写|美化|请假条|一段话/;
    const answer=(mode,why)=>({mode,why});
    if(!raw)return answer('team','按需求推荐，可随时改选。');
    if(multi)return answer('team','需要分配角色或单独复核，建议多人协作。');
    if(files>1||/同稿|多份(?:文档|附件|文件)|多文件|多张表|多表|分别(?:导出|交付)/.test(sentence))return answer('team','涉及多份文件，建议分工后交叉检查。');
    if(!complex.test(sentence)&&raw.length<=360&&(edit||short.test(sentence)))
      return answer('direct',edit?'只改一段文字，建议直接做。':'一份简短内容，建议直接做。');
    return answer('team',complex.test(sentence)||/预算|名单|[预合计核]算|明细|表格|方案|清单|Excel|xlsx|CSV/i.test(sentence)?
      '有多步工作或数字要核对，建议协作。':'建议先分工，检查后再整合。');
  }
  const participants=a=>[...new Set([a?.leader,a?.worker,a?.reviewer].filter(Boolean))];
  function caption(a){
    return [a?.leader&&names[a.leader]+' 带队',a?.worker&&names[a.worker]+' '+a.work,a?.reviewer&&names[a.reviewer]+' 复核'].filter(Boolean).join(' · ');
  }
  function validate(a,job){
    if(!a)return;
    const fields=['leader','worker','reviewer','work'];
    const ids=participants(a);
    if(!ids.length||job.mode!=='team'||Object.keys(a).some(k=>!fields.includes(k))||
      ids.some(key=>!Object.hasOwn(names,key)||!job.members.includes(key))||
      a.leader&&a.leader!==job.leader||a.reviewer&&a.reviewer!==job.reviewer||
      (a.worker?!['执行','核算','起草'].includes(a.work):a.work!==undefined))
      throw Error('分工和已确认的角色不一致。请重新选择，或先解除点名分工。');
    return {...a};
  }
  function verifyPlan(plan,assignment){
    if(!assignment?.worker)return;
    const {worker,work}=assignment;
    const matches=plan.units.some(u=>u.owner===worker&&(work==='执行'||
      (work==='起草'?/起草|撰写|草拟|拟稿|初稿|草稿|拟写|执笔/:/核算|计算|复算|测算|算出|核对金额/).test(u.title)));
    if(!matches)throw Error('请让 '+names[worker]+' 负责'+work+'，并在该项标题中写明“'+work+'”。');
  }
  return {names,named,roles,participants,caption,advise,validate,verifyPlan};
})();
if(typeof module!=='undefined')module.exports=WorkIntent;
