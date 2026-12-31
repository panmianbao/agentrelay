'use strict';
// The renderer gets a structured plain-text view of one selected file.
// No active content, file URLs, paths supplied by the model or live embeds.
function fileReader({pick,modal,epoch,save,refreshFiles,showingBudget}){
  let ticket=0;
  const states={intact:'本机文件与验收原稿一致',changed:'本机文件有修改，原稿已保留',damaged:'文件已损坏或无法读取。可以另存验收原稿',missing:'文件已移动或缺失。仍可另存原稿',unsafe:'无法核实本机路径，仅显示已保存原稿'};
  const pager=(page,pages)=>pages<2?'':'<div class="buttons file-nav">'+button('team-viewPage','上一页','','slim',page-1,page===0)+
    '<span>第 '+(page+1)+' / '+pages+' 页</span>'+button('team-viewPage','下一页','','slim',page+1,page+1>=pages)+'</div>';
  function grid(rows,page=0,positions){
    const count=rows.length-1,head=rows[0],size=Math.max(10,Math.min(60,Math.floor(1200/head.length)));
    const start=page*size+1;
    return '<div class="review-grid" tabindex="0" role="region" aria-label="只读表格"><table><thead><tr><th>行</th>'+
      head.map(v=>'<th scope="col">'+esc(v)+'</th>').join('')+'</tr></thead><tbody>'+rows.slice(start,start+size).map((row,i)=>
        '<tr'+(/^(?:总计|合计|费用合计|共计)$/.test(row[0])?' class="total"':'')+'><th scope="row">'+(positions?.rows?.[start+i]??(start+i+1))+'</th>'+
        row.map(v=>'<td'+(/^[¥￥+\-]?[\d,.]+%?$/.test(v)?' class="num"':'')+'>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+
      (count>size?pager(page,Math.ceil(count/size)):'');
  }
  function view(data,page=0){
    if(data.slides){
      const at=Math.max(0,Math.min(page||0,data.slides.length-1)),slide=data.slides[at];
      return pager(at,data.slides.length)+'<article class="slide-reader'+(slide.cover?' cover':'')+'">'+
        '<h3>'+esc(slide.title)+'</h3>'+slide.blocks.map(b=>b.type==='table'?grid(b.rows):
          '<p>'+(b.label?'<b>'+esc(b.label)+'</b>　':'')+esc(b.value)+'</p>').join('')+'</article>';
    }
    if(data.rows)return grid(data.rows,page,data.positions);
    if(data.binary)return '<p>本机打印稿大小 '+Math.ceil(data.size/1024)+' KB</p>';
    if(!data.blocks)return '<pre class="file-raw" tabindex="0">'+esc(data.text)+'</pre>';
    return '<article class="preview-doc">'+data.blocks.map(b=>{
      if(b.type==='table')return grid(b.rows.slice(0,61))+(b.rows.length>61?'<p>仅预览前 60 行，更多内容请在导出的文件里查看。</p>':'');
      const tag=({title:'h2',h2:'h3',h3:'h4'})[b.type]||'p';
      return '<'+tag+'>'+esc(b.value)+'</'+tag+'>';
    }).join('')+'</article>';
  }
  const show=v=>v===undefined?'<em>无此项</em>':v===''?'<em>空白</em>':esc(v);
  function spreadsheetNotes(d){
    const f=d.formulas,impact=d.impact;
    if(!f)return '';
    const messages={lost:'原公式已移除，可能失去联动',added:'新增公式',changed:'公式或引用范围有变化'};
    const detail='<p class="file-note">'+esc(f.coverage)+'</p>'+
      (f.partial?'<p class="caution">'+esc(f.warning)+'</p>':!f.count?'<p>可见单元格的公式未变化。</p>':
       '<div class="check-notes"><b>公式变化 '+f.count+' 处 · 移除 '+f.lost+' · 更改 '+f.changed+' · 新增 '+f.added+'</b>'+
       '<p>数值相同也可能失去自动计算能力。未运行表内公式。</p>'+
       f.changes.map(x=>'<p>'+esc(x.place+'　'+messages[x.kind]+(x.from||x.to?'（'+(x.from||'单格')+' → '+(x.to||'单格')+'）':''))+'</p>').join('')+
       (f.count>f.changes.length?'<p>只列出前 '+f.changes.length+' 处。</p>':'')+'</div>');
    if(!impact)return detail;
    return detail+'<section class="impact-note"><b>哪些内容可能需要同步</b>'+
      (impact.why?'<p>'+esc(impact.why)+'</p>':'')+
      (impact.cells?.length?'<p>修改位置　'+esc(impact.cells.join('，'))+'　合计 '+esc(impact.totalCell)+'</p>':'')+
      (impact.totalLine?'<p><strong>'+esc(impact.totalLine)+'</strong></p>'+impact.lines.map(s=>'<p>'+esc(s)+'</p>').join('')+
        (impact.count>impact.lines.length?'<p>仅列前 '+impact.lines.length+' 行，合计已计入全部明细。</p>':''):'')+
      (impact.warning?'<p class="caution">'+esc(impact.warning)+'</p>':'')+
      (impact.documents.length?'<p>以下是验收原稿中可能相关的位置。请核对单价、每天的小计、人均和余额，手改的文件请另行核对。其他文件未自动修改。</p>':'')+
      impact.documents.map(doc=>'<div class="impact-excerpt"><strong>'+esc(doc.name)+'</strong>'+
        (doc.pages?.length?'<p>验收原稿第 '+esc(doc.pages.join('、'))+' 页</p>':'')+
        (doc.hits.length?doc.hits.map(x=>'<p>原稿第 '+x.line+' 行　'+esc(x.text)+'</p>').join(''):'<p>没有可靠定位到旧金额。请检查摘要、分项和合计。</p>')+
        (doc.more?'<p>每份原稿最多列 16 行和 16 页，请同时检查剩余内容。</p>':'')+'</div>').join('')+
      (impact.digest?'<p><strong>新表使用系统原稿样式。</strong>只带入你改过的数量、单价，不保留手改的字体、颜色、列宽或批注。备注里写的数字不会自动更新，请核对。原文件和手改稿都保留，不改文稿，不调用 AI。</p>'+
        '<div id="calc-action" data-digest="'+esc(impact.digest)+'">'+button('team-viewCalc','另存复算草稿','archive','slim')+'</div>':'')+
      '<small>如需 AI 重写文稿，可另建一版。开始前请核对接收人、轮数和费用上限。</small></section>';
  }
  function changes(res){
    const d=res.diff,old=res.mode==='parent';
    if(!d)return '<p class="caution">未找到同名原稿，请选择上版要对照的文件。</p>';
    if(d.after)return '<p>文件校验值已变化，未解析手改 PDF 内容。</p>';
    const more=spreadsheetNotes(d)+(d.uncached?'<p class="file-note">'+d.uncached+' 个公式没有保存结果，未计入数值变化。</p>':'');
    if(!d.count&&d.uncached)return more+'<p>其余可读数值没有变化。</p>';
    if(!d.count)return more+(d.formulas?.count?'<p>显示数值没有变化。</p>':'<p>没有发现可比较的文字或数据变化。排版和文件属性仍可能不同。</p>');
    return more+'<p>按'+(d.tabular?'单元格位置':'行号')+'对照，共有 '+d.count+' 处不同。'+
      (d.deltas.length<d.count?'这里只列出前 '+d.deltas.length+' 处。':'')+'增删整行后，后面的内容也可能移动。</p>'+
      '<div class="review-grid" tabindex="0" role="region" aria-label="修改对照"><table class="differences"><thead><tr><th>位置</th><th>'+
      (old?'第 '+res.prior+' 版':'验收原稿')+'</th><th>'+(old?'第 '+res.number+' 版':'我的修改')+'</th></tr></thead><tbody>'+
      d.deltas.map(x=>'<tr><th scope="row">'+esc(x.place)+'</th><td>'+show(x.a)+'</td><td>'+show(x.b)+'</td></tr>').join('')+'</tbody></table></div>';
  }
  async function act(key,value){
    const j=pick(),el=$('file-review');
    if(j?.stage!=='done')throw Error('请先选择已完成的项目。');
    const jump=key==='team-viewSource',changed=key==='team-viewChanged';
    const direct=key==='team-viewFile'||jump||changed;
    const [sourceIndex,sourcePage]=jump?String(value).split(':').map(Number):[];
    if(!direct&&(!el||el.dataset.id!==j.id||el.dataset.updated!==j.updated||!$('modal').open))throw Error('项目已变化，请重新打开文件。');
    const index=jump?sourceIndex:direct?Number(value):Number(el.dataset.index);
    const page=jump?Math.max(0,sourcePage-1):key==='team-viewPage'?Number(value):0;
    const copy=direct?-1:Number($('file-copy')?.value??-1);
    const mode=changed?'disk':direct?'verified':key==='team-viewMode'?value:el.dataset.mode;
    const fields={id:j.id,index,updated:j.updated,mode,copy};
    if(!direct&&$('file-prior'))fields.previous=Number($('file-prior').value);
    if(key==='team-viewCalc'){
      const action=$('calc-action');
      if(!action||action.dataset.saving||mode!=='disk'||copy!==Number(el.dataset.copy))throw Error('请重新查看这份文件的修改。');
      action.dataset.saving='1';
      try{
        const saved=await window.relay.team('saveCalculation',{...fields,digest:action.dataset.digest});
        if(saved&&$('file-review')===el){
          action.textContent='已另存并读回复算草稿　'+saved.filename+'。使用系统原稿样式，手改格式仍保留在修改稿中。';
          action.setAttribute('role','status');
        }
      }finally{delete action.dataset.saving;}
      return;
    }
    if(key==='team-viewFolder')return window.relay.team('browseFolder',fields);
    if(key==='team-viewSave'){$('modal').close();return save(j.id);}
    const current=++ticket,epochId=epoch();
    if(showingBudget?.(j))fields.refreshBudget=true;
    const res=await window.relay.team('reviewFile',fields);
    if(ticket!==current||epochId!==epoch()||j.id!==pick()?.id||j.updated!==pick()?.updated||(!direct&&(!$('modal').open||el!==$('file-review'))))return;
    if(res.status)refreshFiles(j,res.status);
    const option=(k,label)=>button('team-viewMode',label,'',mode===k?'primary slim':'slim',k);
    const parents=res.versions.length;
    const editions=mode==='parent'&&parents?'<div class="review-controls"><label>对照第 '+res.prior+' 版<select id="file-prior">'+
      (res.previous<0?'<option value="-1">请选择文件</option>':'')+res.versions.map((name,i)=>'<option value="'+i+'"'+(i===res.previous?' selected':'')+'>'+esc(name)+'</option>').join('')+
      '</select></label>'+option('parent','重新比较')+'</div>'+
      (res.added.length?'<p>新增　'+res.added.map(esc).join('、')+'</p>':'')+(res.removed.length?'<p>上版有、本版未交付　'+res.removed.map(esc).join('、')+'</p>':''):'';
    const copies=res.copies.length?'<div class="review-controls"><label>要核对的本机位置<select id="file-copy"><option value="-1">最近保存</option>'+
      res.copies.map((t,i)=>'<option value="'+i+'"'+(res.copy===i?' selected':'')+'>之前保存　'+esc(stamp(t,'long'))+'</option>').join('')+'</select></label>'+option('verified','检查这一份')+'</div>':'';
    modal(res.name,'<div id="file-review" data-id="'+esc(j.id)+'" data-updated="'+esc(j.updated)+'" data-index="'+index+'" data-copy="'+res.copy+'" data-mode="'+esc(mode)+'">'+
      '<div class="buttons">'+option('verified','验收原稿')+(parents?option('parent','对比上一版'):'')+
      (['intact','changed'].includes(res.state)?option('disk','查看我的修改'):'')+'</div>'+
      copies+'<p class="file-status">第 '+res.number+' 版　'+esc(states[res.state])+'</p>'+
      (res.reason?'<p>本版说明　'+esc(res.reason)+'</p>':'')+editions+res.data.warnings.map(s=>'<p class="file-note">'+esc(s)+'</p>').join('')+
      (mode==='verified'?view(res.data,page):changes(res)+'<details'+(key==='team-viewPage'?' open':'')+'><summary>查看'+(mode==='disk'?'本机文件':'本版')+'内容</summary>'+view(res.data,page)+'</details>')+'</div>',
      button('team-viewFolder','打开此文件夹','files','link','',res.state==='unsafe')+
      button('team-viewSave','另存验收原稿','archive','slim')+button('dismiss','完成','','primary'));
  }
  return {act};
}
