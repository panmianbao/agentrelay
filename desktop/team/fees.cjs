'use strict';
// Integer millionths of CNY throughout. The desktop reserves at each model's
// published peak rates (all input treated as uncached) before dispatch.
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
const {flash,pro,validTokens}=require('./tuning.cjs');
const rates={flash:{id:'flash-20261228',input:2,output:8},pro:{id:'pro-20261228',input:9,output:27}};
const price=rates.flash;
const forFen=10000;
const valid=n=>Number.isSafeInteger(n)&&n>=0;
function cap(fen){
  if(fen===null||valid(fen)&&fen<=99999999)return fen;
  throw Error('AI 费用上限请填写 0 到 999999.99 元，最多两位小数。');
}
const yuan=n=>(n/1000000).toFixed(6).replace(/(\.\d\d[0-9]*?)0+$/,'$1');
const cost=(input,output,rate)=>input*rate.input+output*rate.output;
const inputBound=prompt=>Buffer.byteLength(JSON.stringify(prompt),'utf8')+8192;
// Illustration for the local form. Real dispatch always uses the exact
// serialized prompt bound, never this example or rounded display strings.
function example({brief='',direct=false,lead=false,tuning}={}){
  const role=direct?'merge':lead?'plan':'worker';
  const job={mode:direct?'direct':'team',brief:String(brief).slice(0,10000),tuning:require('./tuning.cjs').normalize(tuning)};
  const a=require('./limits.cjs').allocation({role,job,driver:'dsh',mode:'native'});
  const model=a.model===pro?'pro':'flash',bytes=4096;
  const reserve=cost(inputBound('x'.repeat(bytes-2)),a.maxTokens,rates[model]);
  return {role,maxTokens:a.maxTokens,model,bytes,reserve};
}
function totals(job){
  let spent=0,held=0,missing=0,count=0,over=false;
  for(const t of job.turns){
    const f=t.fee;
    if(f?.kind==='flash'||f?.kind==='pro'){
      count++;
      if(f.used==null)held+=f.reserve;
      else spent+=f.used;
      if(f.used>f.reserve)over=true;
    }else if((!f||f.kind==='unknown')&&!t.localStop&&t.state!=='running')missing++;
  }
  const limit=job.feeFen==null?null:job.feeFen*forFen;
  const harness=job.harnessFen==null?null:job.harnessFen*forFen;
  return {spent,held,missing,count,limit,over,left:limit===null?null:Math.max(0,limit-spent-held),
    harness,harnessLeft:harness===null?null:Math.max(0,harness-spent-held)};
}
function checkFees(j){
  if(Object.hasOwn(j,'feeFen'))cap(j.feeFen);
  if(Object.hasOwn(j,'harnessFen'))cap(j.harnessFen);
  for(const t of j.turns){
    if(!t||typeof t!=='object')throw Error('storage');
    const f=t.fee;
    if(f===undefined)continue; // Projects from older versions have no meter.
    if(!f||!['flash','pro','included','unknown'].includes(f.kind))throw Error('storage');
    if(!Object.hasOwn(rates,f.kind))continue;
    const rate=rates[f.kind];
    if(t.driver!=='dsh'||f.rate!==rate.id||!valid(f.reserve)||!valid(f.maxInput)||!validTokens('dsh',f.maxOutput)||
      (t.allocation?.model??flash)!==(f.kind==='pro'?pro:flash)||f.maxInput<8192||f.maxInput>1e6||
      f.reserve!==cost(f.maxInput,f.maxOutput,rate))throw Error('storage');
    if(f.used!==undefined&&(!valid(f.used)||!valid(f.input)||!valid(f.output)||f.used===0||
      f.used!==cost(f.input,f.output,rate)||f.input>1e7||f.output>1e7))throw Error('storage');
  }
}
const stop=message=>Object.assign(Error('budget'),{pause:message});
function editFee(job,fen){
  cap(fen);
  const {spent,held}=totals(job);
  if(fen!==null&&fen*forFen<spent+held)throw Error('上限不能低于已估算和预留的合计金额 '+yuan(spent+held)+' 元。');
  return fen;
}
// ChatGPT is never treated as a zero-price API key. When capped, require
// an individual account with subscription quota and no extra credits.
function checkAccount(snapshot){
  const s=snapshot,windows=[s?.primary,s?.secondary].filter(Boolean);
  if(!['free','go','plus','pro','prolite','promax'].includes(s?.planType)||
     s.credits?.hasCredits!==false||s.credits?.unlimited!==false||s.rateLimitReachedType||s.spendControlReached||
     !windows.length||windows.some(w=>!Number.isFinite(w.usedPercent)||w.usedPercent<0||w.usedPercent>=100))
    throw stop('无法确认 Codex 只会使用套餐内额度。已在发送前暂停，项目金额上限保持不变。请检查套餐余量和额外积分，或改用可计费的连接。');
}
// Check raw user instructions independently of the renderer. A phrase may
// restrict an existing allowance, never grant one. Check again at dispatch
// because a reply or a revision can arrive after queueing.
function feeConflict(job,answers=[]){
  const text=[require('./carry.cjs').request(job),...(job.changes||[]).map(c=>c.text),...(job.replies||[]).map(r=>r.answer),...answers].filter(s=>typeof s==='string').join('\n');
  return require('../ui/requests.js').feeGuard(text,job.feeFen);
}
function meter(job,turn,{mode,save,guard}){
  const conflict=feeConflict(job);
  if(conflict)throw stop(conflict.message);
  const capped=job.feeFen!=null||turn.driver==='dsh'&&job.harnessFen!=null;
  const native=turn.driver==='dsh'&&mode==='native';
  const unknown=turn.driver==='qwenwork'||turn.driver==='dsh'&&!native;
  const model=turn.allocation?.model??flash;
  if(native&&![flash,pro].includes(model))throw stop('无法核算所选模型的费用，已暂停。');
  const kind=model===pro?'pro':'flash',rate=rates[kind];
  if(totals(job).over)throw stop('上次返回的用量超出本机预留范围。已停止新请求，请先核对服务商账单和计价设置。');
  if(capped&&unknown)throw stop('此连接无法在发送前确定最高费用。已暂停，未发送这轮请求。请使用原生 Harness、套餐内 Codex、免费 OpenCode 或本地模型。');
  if(!native)turn.fee={kind:unknown||turn.driver==='codex'&&!capped?'unknown':'included'};
  function reserve(prompt){
    guard();
    if(!native||turn.fee)throw Error('storage');
    const maxInput=inputBound(prompt),maxOutput=turn.allocation.maxTokens;
    if(!validTokens('dsh',maxOutput)||maxInput>1e6)throw Error('dsh-input');
    const reserve=cost(maxInput,maxOutput,rate);
    const fees=totals(job);
    const separate=(fees.harnessLeft??Infinity)<(fees.left??Infinity);
    const left=separate?fees.harnessLeft:fees.left;
    if(left!==null&&reserve>left){
      turn.requiredFee=reserve;
      throw stop((kind==='pro'?'Pro':'Flash')+' 本轮未发送，没有新增扣费。最多需预留 '+yuan(reserve)+' 元，'+(separate?'Harness 单独额度':'项目')+'还可用 '+yuan(left)+' 元。可调整上限或缩小任务后再继续。');
    }
    turn.fee={kind,rate:rate.id,maxInput,maxOutput,reserve};
    // One synchronous read/check/write. A parallel turn sees this hold even
    // before the SDK starts. On failure to persist, no prompt can leave.
    save();
  }
  function receipt(data){
    guard();
    const f=turn.fee;
    if(!data||f?.kind!==kind||f.used!==undefined)return;
    const counts=[data.inputTokens,data.cacheReadTokens??0,data.cacheWriteTokens??0,data.outputTokens];
    if(!counts.every(n=>valid(n)&&n<=1e7))return;
    const input=counts[0]+counts[1]+counts[2],output=counts[3];
    if(!input||!output||input>1e7||data.totalTokens!==input+output)return;
    Object.assign(f,{input,output,used:cost(input,output,rate)});
    save();
    if(f.used>f.reserve)throw stop('用量回执超出本机预留，已停止后续请求，请核对账单。');
  }
  return {capped,reserve:native?reserve:undefined,receipt:native?receipt:undefined};
}
module.exports={price,rates,example,cap,editFee,checkFees,checkAccount,totals,meter,inputBound,yuan,feeConflict};
