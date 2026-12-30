'use strict';
function projectPrivacy({request,btn,modal,source,epoch,toast,sync,guard,removed}){
  const cleanable=j=>['done','ended','cancelled'].includes(j.stage);
  const summaryLink=()=>source().summaryCount?btn('summaries','保留的历史摘要 · '+source().summaryCount,'archive','link'):'';
  const control=j=>cleanable(j)?'<div class="retention"><small>归档只收起项目，原文仍保存在本机。</small>'+
    btn('privacy','清除本机副本','','link',j.id)+'</div>':'';
  const action=key=>['privacy','erase','summaries','discardSummary','deleteSummary'].includes(key);
  const label={done:'已完成',cancelled:'已取消',ended:'已结束'};
  function list(rows){
    modal('保留的历史摘要','<p>仅含日期、状态与统计，无法还原正文。清除后，已有备份不受影响。</p>'+
      (rows.length?rows.map(x=>'<div class="retention"><div><b>'+esc(x.day)+' · '+esc(label[x.stage])+'</b>'+
        '<small>已发 '+x.turns+' 轮 · '+x.files+' 份成果'+
        (x.spent?' · 估算 '+ProjectCosts.exact(x.spent):'')+(x.held?' · 曾预留 '+ProjectCosts.exact(x.held):'')+
        (x.missing?' · '+x.missing+' 轮无法核算':'')+'</small></div>'+
        btn('discardSummary','移除','','link',x.key)+'</div>').join(''):'<p>没有保留的摘要。</p>'),
      button('dismiss','关闭'));
  }
  async function act(j,key,value){
    const mark=epoch(),valid=()=>epoch()===mark;
    if(key==='summaries'){
      const rows=await request('historySummaries');
      if(valid())list(rows);return;
    }
    if(key==='discardSummary')return modal('移除这条摘要？','<p>本工作区将不再显示这条统计，已有备份不变。</p>',
      button('dismiss','取消')+btn('deleteSummary','确认移除','','slim',value));
    if(key==='deleteSummary'){
      const rows=await request('removeSummary',{key:value,confirm:true});
      await sync();if(valid())list(rows);return;
    }
    if(!j||j.compact||!cleanable(j))throw Error('请先打开已完成、已结束或已取消的项目。');
    guard(j);
    const {id,updated}=j;
    if(key==='privacy'){
      if(value!==id)throw Error('请选择当前项目。');
      const r=await request('previewRemoval',{id,updated});
      if(!valid())return;
      modal('核对清除范围','<div class="remove-project"><strong>'+esc(j.title)+'</strong>'+
        '<p>从此工作区清除需求、回答、附件片段、置顶约定、验收原稿及关联任务和回放记录。项目将从查找、恢复入口及以后的新备份中移除。</p>'+
        '<div class="removal-counts">'+r.materials+' 份资料 · '+r.pins+' 条约定 · '+r.files+' 份原稿 · '+r.tasks+' 个任务 · '+r.events+' 条共享记录</div>'+
        '<p>原始文件、导出文件、已有备份、旧档案、其他项目和模板仍保留。发给 AI 的内容和外部会话无法在这里删除。已产生的费用不会退回。</p>'+
        (r.children?'<p class="caution">另有 '+r.children+' 个后续版本，已复制的内容会保留，无法再对照此版。</p>':'')+
        '<label class="keep-summary"><input type="checkbox" id="keep-summary">仅保留日期、状态、轮数、文件数和费用统计</label>'+
        '<label for="erase-phrase">此操作无法撤销。输入“清除”继续</label><input id="erase-phrase" maxlength="2" autocomplete="off"></div>',
        button('dismiss','返回')+btn('erase','确认清除','','slim danger',JSON.stringify([id,updated,r.nonce])));return;
    }
    const [target,time,nonce]=JSON.parse(value);
    if(target!==id||time!==updated)throw Error('项目已变化，请重新核对。');
    if($('erase-phrase')?.value!=='清除')throw Error('请先输入“清除”两个字。');
    const keep=$('keep-summary').checked;
    const result=await request('removeProject',{id,updated,nonce,keep,confirm:true});
    if(!valid()||!result?.removed)return;
    $('modal').close();
    // Clear the editor state for this project before the next refresh.
    removed(id);
    await sync();
    if(valid())toast('已清除此工作区的项目记录。'+(keep?'统计摘要已保留。':'')+'导出文件和旧备份不变。');
  }
  return {summaryLink,control,action,act};
}
