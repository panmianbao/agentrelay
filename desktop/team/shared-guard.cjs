'use strict';
// Last check before a team tool can persist a message. Keep this separate
// from attachment permissions: a generated summary is also a shared write.
// Limit matching to explicit identifier columns; a count, a group name or
// a price on its own is not evidence that a roster has been copied.
const {table}=require('./table.cjs');
const normalize=t=>String(t??'').normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g,'').toLowerCase();
const identifiers=/^(?:员工|人员|报名|成员|学员|参赛者|参与者|人员唯一)?(?:编号|工号|学号|员工号|id|手机号|电话号码)$/i;
function protectShared(job){
  const guarded=new Set();
  for(const f of job.sources||[]){
    if(!f.text||f.revoked||!['csv','xlsx'].includes(f.kind)||
        !(job.members||[]).some(id=>!f.allow?.includes(id)))continue;
    const [labels,...rows]=table(f.text,',');
    labels?.forEach((name,i)=>{
      if(!identifiers.test(normalize(name).trim()))return;
      for(const row of rows){
        const code=normalize(row[i]).trim();
        if(/^(?=.{3,48}$)(?=.*[0-9])(?=.*[a-z])[a-z0-9_-]+$|^\d{6,24}$/.test(code))guarded.add(code);
      }
    });
  }
  return (name,fields={})=>{
    if(!guarded.size||!fields||!['append_task_memory','deliver_result','review_delivery','submit_plan','submit_product','write_product','ask_owner'].includes(name))return;
    const shared=name==='write_product'?fields.name:name==='submit_product'?[fields.summary,fields.verification]:fields;
    // Scan original values. JSON escaping would glue the n in \n to the
    // first ID of the next row and could silently skip a whole column.
    const todo=[shared],seen=new Set();
    while(todo.length){
      const value=todo.pop();
      if(value&&typeof value==='object'){
        if(seen.has(value))continue;
        seen.add(value);
        for(const part of Object.values(value))todo.push(part);
        continue;
      }
      const text=normalize(value);
      if(text.match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/g)?.some(token=>guarded.has(token)||token.split(/[-_]/).some(part=>guarded.has(part))))
        throw Error('共享记录中含有受限名单的编号。请仅写分组人数与核对结论，按要求将逐人信息保留在最终文件中，再提交。');
    }
  };
}
module.exports={protectShared};
