'use strict';
function createTaskTemplates({modal,epoch,catalog,remember,initial,apply,toast}){
  const request=(op,args)=>window.relay.team(op,args);
  const btn=(key,title,value='',style='link')=>button('team-template-'+key,title,'',style,value);
  function roles(t,mode){
    if(!t)return '按本次选择';
    const lead=TeamGuide.name(t.leader);
    if(t.members.length===1)return lead+(mode==='direct'?' 直接处理':' 分轮处理与复核');
    const others=t.members.filter(id=>id!==t.leader&&id!==t.reviewer);
    return lead+(t.leader===t.reviewer?' 负责并复核':' 负责 · '+TeamGuide.name(t.reviewer)+' 复核')+
      (others.length?' · '+others.map(TeamGuide.name).join('、')+' 参与':'')+(t.strictTeam?' · 全员参与':'');
  }
  let list=[],draft,pending=false,seed;
  const item=id=>list.find(x=>x.id===id);
  const notice='只复用通用要求、交付规则和分工偏好。资料、模型、金额上限及付费同意需重新确认。';
  function library(){
    const show=t=>'<div class="recipe"><div><b>'+esc(t.name)+'</b><small>'+esc(t.names||t.task)+'</small></div>'+
      '<div class="buttons">'+btn('edit',t.builtIn?'另存':'编辑',t.id)+btn('open','使用',t.id,'slim')+'</div></div>';
    modal('任务模板','<section class="recipes"><p>填入本次信息后先看需求，不会立即发给 AI。</p>'+
      '<h3>常用任务</h3>'+list.filter(t=>t.builtIn).map(show).join('')+
      '<h3>我的模板</h3>'+(list.some(t=>!t.builtIn)?list.filter(t=>!t.builtIn).map(show).join(''):
      '<p>把常用的要求存一次，换批资料就能继续用。</p>')+
      '<small>AI 设置里的配置方案只管模型和思考强度。任务模板管要做什么、交付什么。</small></section>',
      button('dismiss','返回')+btn('edit','新建模板','','primary'));
  }
  function select(t){
    const available=catalog().filter(c=>c.ready);
    const missing=t.team?.members.filter(id=>!available.some(c=>c.id===id))||[];
    const stopped=missing.length>0;
    const issue=missing.map(id=>'<p><b>'+esc(TeamGuide.name(id))+'</b>　'+
      esc(catalog().find(c=>c.id===id)?.next||'当前未就绪。请连接后再使用。')+'</p>').join('');
    const current=seed.team;
    const usable=current&&current.members.every(id=>available.some(c=>c.id===id))&&
      (t.mode!=='direct'||current.members.length===1);
    const alternatives=(t.team&&!stopped?'<option value="saved">使用模板成员　'+esc(roles(t.team,t.mode))+'</option>':'')+
      (usable?'<option value="current">本次已选成员　'+esc(roles(current,t.mode))+'</option>':'')+
      available.map(c=>'<option value="'+esc(c.id)+'">只用 '+esc(c.name)+(t.mode==='team'?'，分轮执行与复核':'')+(c.mayCharge?'（可能收费）':'')+'</option>').join('');
    modal('使用「'+t.name+'」','<section class="recipes"><p>'+esc(t.task)+'</p>'+
      '<div class="recipe-goal"><b>'+esc(t.mode==='direct'?'直接做':'多人协作')+'　'+esc(t.names||'按需求交付')+'</b>'+
      (t.columns?'<div>表格列　'+esc(t.columns)+'</div>':'')+(t.numbers?'<div>验算　'+esc(t.numbers)+'</div>':'')+
      '<div>检查　'+esc(t.checks)+'</div>'+(t.roles?'<div>建议　'+esc(t.roles)+'</div>':'')+'</div>'+
      '<label>'+esc(t.inputs)+'（必填）<textarea id="template-info" maxlength="6500" rows="3" placeholder="'+esc(t.sample||'填写这次任务的信息')+'"></textarea></label>'+
      (stopped?'<div class="caution">'+issue+'请重新连接，或明确改选本次成员。</div>':'')+
      (!available.length?'<p>没有就绪的工具。可以先生成草稿，接入后再选负责人。</p>':'')+
      '<label>本次成员<select id="template-members">'+(stopped?'<option value="">请选择替代方式</option>':'')+
      alternatives+'<option value="later">稍后选择，不添加成员</option></select></label>'+
      '<small>'+notice+'已登录的工具仍沿用本机连接状态。填入后可在「更多设置」调整成员。</small>'+
      (seed.configured&&!seed.busy?'<label class="recipe-confirm"><input type="checkbox" id="template-reset">同意重置当前的轮数、AI 设置与金额上限，载入后重新设置</label>':'')+
      (seed.busy?'<p class="caution">需求框里还有内容。先保存草稿，再载入模板，避免覆盖。</p>':'')+'</section>',
      btn('list','返回')+(seed.busy?button('dismiss','回到当前需求','','slim'):btn('fill','填入需求，暂不发送',t.id,'primary')));
    $('template-info')?.focus({preventScroll:true});
  }
  function field(id,label,max,v,multi=false,hint=''){
    const prefix='<label>'+label+(multi?'<textarea rows="2"':'<input')+' id="template-'+id+'" maxlength="'+max+'" placeholder="'+esc(hint)+'"';
    return prefix+(multi?'>'+esc(v||'')+'</textarea>':' value="'+esc(v||'')+'">')+'</label>';
  }
  function edit(original){
    const t=original||{mode:seed.mode},update=t.id&&!t.builtIn;
    draft={...t,team:t.team,base:update?t.id:''};
    const existing=!!(seed.requirements.names||seed.requirements.columns||seed.requirements.numbers);
    modal(update?'编辑任务模板':'保存通用任务模板','<section class="recipes editor"><p>本机保存下面填写的内容。请使用通用说法，删去姓名、账号、客户资料等个人信息。不会读取附件或复制需求原文。</p>'+
      field('name','模板名称 *',36,t.builtIn?t.name+' 副本':t.name,false,'例如，每月活动筹备')+
      field('task','通用要求 *',1600,t.task,true,'例如，制作活动安排和明细预算，提供可执行的备选方案。')+
      field('inputs','每次要补充什么 *',120,t.inputs,false,'例如，人数、日期和预算')+
      field('sample','输入示例（只作提示）',400,t.sample,true)+
      field('checks','要检查什么 *',900,t.checks,true,'例如，核对人数和预算合计')+
      field('roles','分工建议',400,t.roles,true)+
      '<label>工作方式<select id="template-mode"><option value="team">多人协作</option><option value="direct"'+(t.mode==='direct'?' selected':'')+'>直接做</option></select></label>'+
      '<label>成员偏好<select id="template-team">'+(t.team?'<option value="stored">'+esc(roles(t.team,t.mode))+'</option>':'')+
      '<option value="">每次另选</option>'+(seed.team?'<option value="current">记录当前分工　'+esc(roles(seed.team,seed.mode))+'</option>':'')+'</select></label>'+
      (existing?btn('rules','带入当前交付要求，检查后再保存'):'')+
      field('names','文件名',1400,t.names,false,'方案.docx，预算.xlsx')+
      field('columns','必备列',500,t.columns,false,'项目，数量，单价（元），金额（元）')+
      field('numbers','验算规则（每行一条，只填可重复使用的数字）',700,t.numbers,true)+
      '<small>'+notice+'保存的模板会随工作区一起备份。</small>'+
      '<label class="recipe-confirm"><input type="checkbox" id="template-safe">我已检查内容，可以在后续任务中复用</label></section>',
      btn('list','返回')+(update?btn('delete','删除模板',t.id):'')+btn('save',update?'更新模板':'保存模板','','primary'));
  }
  function read(){
    const v=k=>$('template-'+k).value.trim();
    const entry=Object.fromEntries(['name','task','inputs','sample','checks','roles','mode','names','columns','numbers'].map(k=>[k,v(k)]));
    const team=v('team')==='current'?seed.team:v('team')==='stored'?draft.team:null;
    if(team)entry.team=entry.mode==='direct'?{leader:team.leader,members:[team.leader],reviewer:team.leader,strictTeam:false}:team;
    return entry;
  }
  async function act(key,value){
    if(pending)return;
    pending=true;
    const mark=epoch();
    try{
      if(key==='list'||key==='project'){
        remember();seed=initial(key==='project'?value:'');
        list=await request('taskTemplates',{});
        if(mark!==epoch())return;
        if(key==='project')return edit();
        return library();
      }
      if(key==='rules'){
        for(const k of ['names','columns','numbers'])$('template-'+k).value=seed.requirements[k]||'';
        $('template-safe').checked=false;$('template-names').focus();return;
      }
      const t=item(value);
      if(key==='edit')return edit(t);
      if(key==='save'){
        if(!$('template-safe')?.checked)throw Error('请先检查模板中没有私人资料并确认可复用。');
        const reply=await request('saveTemplate',{entry:read(),template:draft.base,revision:draft.revision,confirm:true});
        if(mark!==epoch())return;
        list=reply.items;
        if(seed.project)$('modal').close();else library();
        toast('已保存模板，现有项目不变。');return;
      }
      if(!t)throw Error('请重新选择模板。');
      if(key==='delete')return modal('删除模板？','<p>移除「'+esc(t.name)+'」。已有项目和历史备份不会改变。</p>',
        btn('edit','取消',t.id)+btn('confirm','确认删除',t.id,'slim'));
      if(key==='confirm'){
        const reply=await request('deleteTemplate',{template:t.id,revision:t.revision,confirm:true});
        if(mark!==epoch())return;
        list=reply.items;library();toast('模板已删除。');return;
      }
      if(key==='open')return select(t);
      if(key==='fill'){
        if(seed.configured&&!$('template-reset')?.checked)throw Error('请先确认是否重置当前的 AI 设置和上限。');
        const who=$('template-members').value;
        if(!who)throw Error('请明确选择要使用的工具，或选择稍后再选。');
        const info=$('template-info').value;
        if(!info.trim()){$('template-info').focus();throw Error('请先填写这次任务的信息。');}
        const team=who==='saved'?t.team:who==='current'?seed.team:who==='later'?{leader:'',reviewer:'',members:[]}:{leader:who,reviewer:who,members:[who]};
        if(!team||team.members.some(id=>!catalog().some(c=>c.ready&&c.id===id)))throw Error('成员状态已变化，请重新选择可用工具。');
        const reply=await request('fillTemplate',{template:t.id,revision:t.revision,info});
        if(mark!==epoch()||!$('modal').open||!$('template-info'))return;
        if($('template-info').value!==info||$('template-members').value!==who)throw Error('本次信息已变化，请重新确认。');
        apply(reply,team);
      }
    }finally{pending=false;}
  }
  return {act};
}
