'use strict';
const {randomUUID}=require('node:crypto');
const {drivers}=require('./tuning.cjs');
const {contract}=require('./acceptance.cjs');
// Templates are generic instructions. No project object, consent, file handle,
// provider session, monetary limit or model setting is ever serialized here.
const defaults=[
  {id:'activity',name:'活动方案',task:'制作可执行的活动方案与可调整的明细预算。方案的 Word 与 PDF 应同稿。',
    inputs:'活动人数、经费和具体要求',sample:'例如，周五为 18 人办读书会，预算 800 元。需要场地、茶歇和两轮互动。',
    checks:'按人数核对分组、时间和交通。逐项复算数量乘单价与总额，方案金额与表格一致。区分预估价和已确认信息。',
    roles:'分别处理流程和预算，由负责人整合后复核。',names:'活动方案.docx，活动预算.xlsx，活动方案.pdf',columns:'项目，数量，单价（元），金额（元）'},
  {id:'roster',name:'名单核算',task:'仅核对本次提供的名单，按要求生成分组统计表，列明合计。',
    inputs:'名单来源和分组方法',sample:'例如，按所选文件的部门分组，统计人数。只用编号识别重复项。',
    checks:'核对人数总计、重复和缺失记录。仅有部分行时明确范围，不外推全员，不输出个人联系方式。',
    roles:'先整理分类，再独立核对人数及差异。',names:'名单核算.xlsx',columns:'组别，人数，备注'},
  {id:'minutes',name:'会议纪要',task:'整理会议结论、行动项和待确认的问题。缺失信息写待确认。',
    inputs:'会议主题和记录或附件说明',sample:'例如，周会决定周五交初稿，小林负责文案，封面负责人待定。',
    checks:'核对决定、负责人和截止时间。不把个人提议写成确定的决定。',roles:'一人整理纪要，另一项分工核对任务清单。',
    names:'会议纪要.docx，行动清单.xlsx',columns:'事项，负责人，截止时间'}
];
function text(v,max,required=false){
  if(typeof v!=='string'||v.length>max||required&&!v.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))
    throw Error('请填写模板名称、通用要求、待填信息和检查项，并检查内容长度。');
  return v.trim();
}
function definition(item){
  const name=text(item.name,36,true),task=text(item.task,1600,true),inputs=text(item.inputs,120,true);
  const sample=text(item.sample??'',400),checks=text(item.checks,900,true),roles=text(item.roles??'',400);
  const names=text(item.names??'',1400),columns=text(item.columns??'',500),numbers=text(item.numbers??'',700);
  if([name,inputs,names,columns].some(v=>/[\r\n]/.test(v)))throw Error('名称、待填提示、文件名及列名请用单行。');
  const mode=item.mode==='direct'?'direct':'team';
  const result={name,task,inputs,sample,checks,roles,names,columns,numbers,mode};
  contract({brief:task,requirements:{names,columns,numbers}});
  if(item.team){
    const {leader,reviewer,members,strictTeam}=item.team;
    if(!Array.isArray(members)||!members.length||members.some(m=>!drivers.includes(m))||new Set(members).size!==members.length||
      !members.includes(leader)||!members.includes(reviewer)||mode==='direct'&&members.length!==1||strictTeam&&members.length<2)
      throw Error('请先确认负责人、成员与复核人，或不保存成员偏好。');
    result.team={leader,reviewer,members:[...members],strictTeam:!!strictTeam};
  }
  return result;
}
const builtins=defaults.map(t=>({...definition(t),id:t.id,builtIn:true,revision:1}));
function saved(prefs){
  const values=prefs?.templates??[];
  if(!Array.isArray(values)||values.length>30)throw Error('本机模板记录有误，请核对工作区。');
  const known=new Set();
  return values.map(v=>{
    if(!/^[a-f0-9-]{36}$/.test(v?.id)||known.has(v.id)||!Number.isSafeInteger(v.revision)||v.revision<1)
      throw Error('本机模板无法读取，请核对工作区。');
    known.add(v.id);
    return {...definition(v),id:v.id,revision:v.revision};
  });
}
function fill(t,value){
  const info=text(value,6500);
  if(!info)throw Error('请补充本次任务所需的信息。');
  // Keep the personal example out of the prompt, even if someone saved one.
  const brief=[info,t.task,'检查要求　'+t.checks,t.roles&&'分工建议　'+t.roles].filter(Boolean).join('\n');
  const requirements={names:t.names,columns:t.columns,numbers:t.numbers};
  if(brief.length>10000)throw Error('请精简这次补充的文字。');
  return {brief,requirements,mode:t.mode};
}
const actions=['taskTemplates','saveTemplate','deleteTemplate','fillTemplate'];
function act(ctx,action,fields){
  const list=saved(ctx.prefs);
  const view=()=>[...builtins,...list];
  if(action==='taskTemplates')return view();
  const base=view().find(t=>t.id===fields.template);
  if((fields.template||action!=='saveTemplate')&&(!base||base.revision!==fields.revision))
    throw Error('模板已变化，请重新打开后再试。');
  if(action==='fillTemplate')return fill(base,fields.info);
  if(base?.builtIn)throw Error('内置模板可以另存，不能覆盖或删除。');
  if(fields.confirm!==true)throw Error('请先核对模板内容。');
  const index=list.findIndex(x=>x.id===fields.template);
  let id;
  if(action==='deleteTemplate')list.splice(index,1);
  else{
    const value=definition(fields.entry);
    if(view().some(t=>t.id!==base?.id&&t.name.toLowerCase()===value.name.toLowerCase()))throw Error('已有同名模板，请换一个名称或更新已有模板。');
    if(!base&&list.length>=30)throw Error('本工作区最多保存 30 份自建模板。');
    id=base?.id||randomUUID();
    list[base?index:list.length]={...value,id,revision:(base?.revision||0)+1};
  }
  ctx.preferences({...ctx.prefs,templates:list});
  return {items:view(),id};
}
module.exports={actions,act,saved};
