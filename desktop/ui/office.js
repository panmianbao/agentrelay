'use strict';
// The renderer gets a structured plain-text view of one selected file.
// No active content, file URLs, paths supplied by the model or live embeds.
function fileReader({pick,modal,epoch,save,refreshFiles}){
  let ticket=0;
  const states={intact:'本机文件与验收原稿一致',changed:'本机文件有修改，原稿已保留',missing:'文件已移动或缺失。仍可另存原稿',unsafe:'无法核实本机路径，仅显示已保存原稿'};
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
  function changes(res){
    const d=res.diff,old=res.mode==='parent';
    if(!d)return '<p class="caution">未找到同名原稿，请选择上版要对照的文件。</p>';
    if(d.after)return '<p>文件校验值已变化，未解析手改 PDF 内容。</p>';
    if(!d.count)return '<p>没有发现可比较的文字或数据变化。排版和文件属性仍可能不同。</p>';
    return '<p>按'+(d.tabular?'单元格位置':'行号')+'对照，共有 '+d.count+' 处不同。'+
      (d.deltas.length<d.count?'这里只列出前 '+d.deltas.length+' 处。':'')+'增删整行后，后面的内容也可能移动。</p>'+
      '<div class="review-grid" tabindex="0" role="region" aria-label="修改对照"><table class="differences"><thead><tr><th>位置</th><th>'+
      (old?'第 '+res.prior+' 版':'验收原稿')+'</th><th>'+(old?'第 '+res.number+' 版':'我的修改')+'</th></tr></thead><tbody>'+
      d.deltas.map(x=>'<tr><th scope="row">'+esc(x.place)+'</th><td>'+show(x.a)+'</td><td>'+show(x.b)+'</td></tr>').join('')+'</tbody></table></div>';
  }
  async function act(key,value){
    const j=pick(),el=$('file-review');
    if(j?.stage!=='done')throw Error('请先选择已完成的项目。');
    const direct=key==='team-viewFile';
    if(!direct&&(!el||el.dataset.id!==j.id||el.dataset.updated!==j.updated||!$('modal').open))throw Error('项目已变化，请重新打开文件。');
    const index=direct?Number(value):Number(el.dataset.index);
    const page=key==='team-viewPage'?Number(value):0;
    const copy=direct?-1:Number($('file-copy')?.value??-1);
    const mode=direct?'verified':key==='team-viewMode'?value:el.dataset.mode;
    const fields={id:j.id,index,updated:j.updated,mode,copy};
    if(!direct&&$('file-prior'))fields.previous=Number($('file-prior').value);
    if(key==='team-viewFolder')return window.relay.team('browseFolder',fields);
    if(key==='team-viewSave'){$('modal').close();return save(j.id);}
    const current=++ticket,stamp=epoch();
    const res=await window.relay.team('reviewFile',fields);
    if(ticket!==current||stamp!==epoch()||j.id!==pick()?.id||j.updated!==pick()?.updated||(!direct&&(!$('modal').open||el!==$('file-review'))))return;
    if(res.status)refreshFiles(j,res.status);
    const option=(k,label)=>button('team-viewMode',label,'',mode===k?'primary slim':'slim',k);
    const parents=res.versions.length;
    const editions=mode==='parent'&&parents?'<div class="review-controls"><label>对照第 '+res.prior+' 版<select id="file-prior">'+
      (res.previous<0?'<option value="-1">请选择文件</option>':'')+res.versions.map((name,i)=>'<option value="'+i+'"'+(i===res.previous?' selected':'')+'>'+esc(name)+'</option>').join('')+
      '</select></label>'+option('parent','重新比较')+'</div>'+
      (res.added.length?'<p>新增　'+res.added.map(esc).join('、')+'</p>':'')+(res.removed.length?'<p>上版有、本版未交付　'+res.removed.map(esc).join('、')+'</p>':''):'';
    const copies=res.copies.length?'<div class="review-controls"><label>要核对的本机位置<select id="file-copy"><option value="-1">最近保存</option>'+
      res.copies.map((t,i)=>'<option value="'+i+'"'+(res.copy===i?' selected':'')+'>之前保存　'+esc(time(t,'long'))+'</option>').join('')+'</select></label>'+option('verified','检查这一份')+'</div>':'';
    modal(res.name,'<div id="file-review" data-id="'+esc(j.id)+'" data-updated="'+esc(j.updated)+'" data-index="'+index+'" data-mode="'+esc(mode)+'">'+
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
