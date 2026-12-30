'use strict';
// Display only. All authorization and comparisons use integer millionths in the main process.
const ProjectCosts=(()=>{
  const valid=x=>Number.isSafeInteger(x)&&x>=0;
  const exact=n=>valid(n)?'¥'+(n/1000000).toFixed(6).replace(/(\.\d\d[0-9]*?)0+$/,'$1'):'未知';
  function compact(n,round='nearest'){
    if(!valid(n))return '未知';
    if(!n)return '¥0.00';
    if(n<10000)return '不足 1 分';
    if(n%10000===0)return exact(n);
    const fen=(round==='up'?Math.ceil:round==='down'?Math.floor:Math.round)(n/10000);
    return (round==='up'?'最多 ':round==='down'?'至少 ':'约 ')+'¥'+(fen/100).toFixed(2);
  }
  function reserve(n){
    const amount=compact(n,'up');
    return amount.startsWith('最多 ')?'最多需预留 '+amount.slice(3):'需预留 '+amount;
  }
  function affected(opts,channels){
    const has=id=>opts?.members?.includes(id),names=[];
    if(has('qwenwork')&&opts.feeFen!=null)names.push('千问办公');
    if(has('dsh')&&(opts.feeFen!=null||opts.harnessFen!=null)&&channels?.dsh?.mode==='chat')
      names.push('DeepSeek Harness（聊天接班）');
    if(has('dsh')&&(opts.feeFen===0||opts.harnessFen===0)&&channels?.dsh?.mode==='native')
      names.push('DeepSeek Harness（Flash / Pro）');
    return names;
  }
  function declined(job){
    return job.recent?.findLast(t=>t.localStop&&!t.sentAt&&valid(t.requiredFee)&&t.requiredFee>0);
  }
  function blocked(job){
    const t=declined(job),f=job.usage?.fees;
    if(!t||!f||!['paused','failed','waiting'].includes(job.stage)||
      (t.allocation?.revision||0)!==(job.tuningRevision||0))return null;
    const key=(f.harnessLeft??Infinity)<(f.left??Infinity)?'harnessLeft':'left';
    return f[key]!=null&&f[key]<t.requiredFee?{key,left:f[key],need:t.requiredFee,model:t.allocation?.model==='deepseek-v4-pro'?'Pro':'Flash'}:null;
  }
  function message(job){
    const b=blocked(job);
    if(!b||!job.message?.includes('本轮未发送'))return job.message;
    return b.model+' 本轮未发送，没有新增扣费。'+reserve(b.need)+'，'+
      (b.key==='left'?'项目':'Harness 单独额度')+'可用 '+compact(b.left,'down')+'。可调整上限或缩小任务。';
  }
  function summary(job){
    const f=job.usage?.fees;
    if(!f)return null;
    const recent=job.recent||[],b=blocked(job),tags=[],details=[];
    if(f.held){
      const pending=recent.some(t=>t.state==='running'&&valid(t.fee?.reserve)&&t.fee.used==null);
      tags.push(pending?'已预留，等待用量回执':'缺少用量回执，仍保留预留');
    }
    if(f.count&&f.spent>0)tags.push('已估算 '+compact(f.spent));
    if(f.held)tags.push('预留 '+compact(f.held,'up'));
    if(f.left!=null)tags.push('项目可用 '+compact(f.left,'down'));
    if(f.harnessLeft!=null)tags.push('Harness 可用 '+compact(f.harnessLeft,'down'));
    if(f.missing)tags.push(f.missing+' 轮无法核算');
    const included=new Set(recent.filter(t=>t.fee?.kind==='included'&&!t.localStop&&(t.sentAt||t.state==='completed')).map(t=>t.driver));
    if(included.has('codex'))tags.push('Codex 使用套餐额度');
    if(included.has('opencode'))tags.push('OpenCode 免费模型');
    if(included.has('ollama')||included.has('lmstudio'))tags.push('使用本地模型');
    if(!tags.length&&!b)return null;
    if(b)details.push('本轮未发出，需预留 '+exact(b.need)+'。');
    if(f.limit!=null)details.push('项目上限 '+exact(f.limit)+'，可用 '+exact(f.left)+'。');
    if(f.harness!=null)details.push('Harness 单独上限 '+exact(f.harness)+'，可用 '+exact(f.harnessLeft)+'。先到的上限生效。');
    if(f.spent>0)details.push('根据已返回的用量估算 '+exact(f.spent)+'。');
    if(f.held)details.push('已预留 '+exact(f.held)+'，暂占额度，不能据此判断实际扣费。');
    if(f.missing)details.push('有些工具或旧记录没有可核算的用量或单价，未计入估算。无法核算不等于免费。');
    if(included.has('codex'))details.push('套餐额度按账号规则消耗，订阅费不计入项目。');
    details.push('本页只统计本项目自动调用。预留向上、可用向下显示到分，拦截使用完整金额。扣费以平台账单为准。');
    return {tags,details};
  }
  return {compact,exact,reserve,affected,blocked,message,summary};
})();
if(typeof module!=='undefined')module.exports=ProjectCosts;
