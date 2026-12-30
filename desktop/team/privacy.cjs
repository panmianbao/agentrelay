'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {totals}=require('./fees.cjs');
const ended=new Set(['cancelled','ended','done']);
const expired='项目内容或共享记录已变化。请重新核对清除范围。';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const assert=(condition,msg=expired)=>{if(!condition)throw Error(msg);};
const taskScope='SELECT task_id FROM team_tasks WHERE project_id=?';
const inScope="(CASE WHEN type='memory.added' THEN json_extract(payload,'$.task_id') WHEN type GLOB 'task.*' THEN json_extract(payload,'$.id') END) IN ("+taskScope+")";
function digests(prefs){
  const list=prefs.digests||[];
  assert(Array.isArray(list)&&list.length<=500,'保留的摘要格式异常，请先核对工作区。');
  return list.map(({key,day,stage,turns,files,spent,held,missing})=>{
    assert(/^[a-f0-9-]{36}$/.test(key)&&/^\d{4}-\d\d-\d\d$/.test(day)&&ended.has(stage)&&
      [turns,files,spent,held,missing].every(n=>Number.isSafeInteger(n)&&n>=0));
    return {key,day,stage,turns,files,spent,held,missing};
  });
}
function keep(j){
  const {spent,held,missing}=totals(j);
  const local=new Date(j.updated);
  const day=new Date(local.valueOf()-local.getTimezoneOffset()*60000).toISOString().slice(0,10);
  return {key:randomUUID(),day,stage:j.stage,turns:j.turns.filter(t=>t.sentAt||t.state==='completed').length,
    files:j.product?.files?.length||0,spent,held,missing};
}
// Only the desktop can purge. A scoped challenge expires on any mutation
// to this project or its linked tasks. The Hub never accepts a purge command.
function storage(db,versions,matching){
  let pending;
  function inspect(ctx,j){
    const row=db.prepare('SELECT revision,record FROM project_records WHERE id=?').get(j.id);
    assert(row&&row.revision===versions.get(j.id)&&matching(db,j));
    const saved=JSON.parse(row.record);
    assert(saved.stage===j.stage&&saved.updated===j.updated&&saved.id===j.id);
    const tasks=db.prepare('SELECT m.task_id,m.slot,m.generation,t.created_at,t.updated_at,t.status FROM team_tasks m JOIN tasks t ON t.id=m.task_id WHERE m.project_id=? ORDER BY m.slot,m.generation').all(j.id);
    assert(tasks.every(t=>[j.root,...j.steps][t.slot]&&/^task-[a-z0-9-]{1,60}$/.test(t.task_id))&&
      tasks.length===db.prepare('SELECT COUNT(*) n FROM team_tasks WHERE project_id=?').get(j.id).n);
    assert(!db.prepare('SELECT 1 FROM claims WHERE task_id IN ('+taskScope+') LIMIT 1').get(j.id),'关联任务仍占用文件。请先解除占用。');
    const events=db.prepare('SELECT COUNT(*) n,MAX(id) last FROM events WHERE '+inScope).get(j.id);
    const linked=[...ctx.jobs.values()].filter(k=>k.id!==j.id);
    const attached=linked.filter(k=>k.sources?.some(s=>!s.revoked&&s.origin?.project===j.id));
    assert(!attached.length,'另有 '+attached.length+' 个项目正在引用这里的置顶约定。请先撤回相关约定，再清除。');
    const children=linked.filter(k=>k.edition?.parent===j.id);
    assert(!children.some(k=>k.stage==='draft'),'还有按原要求新建的草稿。请先处理那份草稿，以免沿用的资料失去来源。');
    const scope={tasks:tasks.length,events:events.n,files:j.product?.files?.length||0,pins:j.pins?.length||0,
      materials:j.sources?.filter(s=>!s.revoked).length||0,children:children.length,turns:j.turns.filter(t=>t.sentAt||t.state==='completed').length};
    return {scope,signature:hash([j.id,row.revision,tasks,events.last,scope])};
  }
  return function(ctx,j,action,fields){
    const local=digests(ctx.prefs);
    if(action==='historySummaries')return local;
    if(action==='removeSummary'){
      const next=local.filter(x=>x.key!==fields.key);
      assert(fields.confirm===true&&next.length===local.length-1);
      ctx.preferences({...ctx.prefs,digests:next});return next;
    }
    assert(j&&j.updated===fields.updated&&ended.has(j.stage),'只能清除已完成、已结束或已取消的项目。请先停止并保留记录。');
    assert(!ctx.problem,'工作区中有待核对的记录。请先检查工作区，再清除。');
    if(action==='previewRemoval'){
      const {scope,signature}=inspect(ctx,j);
      pending={signature,nonce:randomUUID(),expires:Date.now()+180000};
      return {...scope,nonce:pending.nonce};
    }
    const challenge=pending;pending=null;
    assert(action==='removeProject'&&fields.confirm===true&&typeof fields.keep==='boolean'&&challenge&&
      fields.nonce===challenge.nonce&&Date.now()<=challenge.expires);
    assert(!fields.keep||local.length<500,'已有 500 条摘要。请先清理旧摘要或取消保留。');
    const prefs=fields.keep?{...ctx.prefs,digests:[keep(j),...local]}:null;
    const version=versions.get('preferences');
    // Use the same write lock to recheck scope and remove exactly this set.
    // No filename is consumed and no exported file can be touched.
    db.exec('BEGIN IMMEDIATE');
    try{
      assert(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' LIMIT 1").get(),'有额外的数据库触发器，无法安全清除。');
      const {signature,scope}=inspect(ctx,j);
      assert(challenge.signature===signature);
      assert(db.prepare('DELETE FROM events WHERE '+inScope).run(j.id).changes===scope.events);
      const rows=db.prepare('DELETE FROM team_tasks WHERE project_id=? RETURNING task_id').all(j.id);
      assert(rows.length===scope.tasks);
      const remove=db.prepare('DELETE FROM tasks WHERE id=?');
      for(const row of rows)assert(remove.run(row.task_id).changes===1);
      assert(db.prepare('DELETE FROM project_records WHERE id=? AND revision=?').run(j.id,versions.get(j.id)).changes===1);
      if(prefs){
        const done=version?db.prepare("UPDATE project_records SET revision=revision+1,record=? WHERE id='preferences' AND revision=?").run(JSON.stringify(prefs),version):
          db.prepare("INSERT OR IGNORE INTO project_records VALUES ('preferences',1,?)").run(JSON.stringify(prefs));
        assert(done.changes===1);
      }
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    if(prefs){versions.set('preferences',(version||0)+1);ctx.prefs=prefs;}
    versions.delete(j.id);ctx.jobs.delete(j.id);ctx.materials?.forget(j);
    return {removed:true,kept:!!prefs};
  };
}
const actions=['previewRemoval','removeProject','historySummaries','removeSummary'];
function act(team,ctx,j,action,fields){
  if(action!=='historySummaries'&&(team.active||team.starting||team.saving||team.restarting||team.line.waiting.size))
    throw Error('请先等正在运行或排队的项目结束，再清除本机记录。');
  const result=ctx.privacy(ctx,j,action,fields);
  if(action==='removeProject')team.emit('purged');
  if(action==='removeProject'||action==='removeSummary')team.emit('changed');
  return result;
}
module.exports={actions,act,storage,digests};
