'use strict';
// Reconcile explicit event costs in integer fen. Never treat an item cap,
// an example, an estimated market price or an AI usage budget as a fixed fee.
const {entries}=require('./money-rules.cjs');
const {numberText,fen,printedTotals}=require('./amounts.cjs');
const {integer,markdown}=require('./people.cjs');
const {noticeFile}=require('./activity.cjs');
const compact=s=>numberText(s||'').replace(/[ \t]/g,'');
const esc=s=>s.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');
const cash=n=>String(n/100)+' 元';
const key=s=>compact(s).replace(/\([^()]{1,10}\)/g,'').replace(/费用?$/,'');
const numeric='(\\d{1,9}(?:\\.\\d{1,2})?)';
const units='份|套|包|张|瓶|件|个|本|盒|支|袋|册';
const each='每(?:人|位(?:实际)?(?:参加者|参与者|参会者|到场者|参会人员|学员|同学|学生)?|个(?:参加者|参与者|同学|学员))';
const basis='(?:实际)?(?:参加者|参与者|参会者|到场者|参会人员|学员|同学|学生)?';
const fixed=/^(?:(?:另外|另行|同时|请|并|再|将|把|其中|还有|另|保留|恢复|加回|新增|增加|加上|安排|另加|包括|计入|加收)){0,5}([\p{Script=Han}A-Za-z]{1,12}?费)(?:用)?(?:从|由)?(?:\d+(?:\.\d+)?元(?=改|调|减|增|变|降|涨))?(?:固定|固定为|为|是|定为|改成|改为|变为|调整为|降到|减至|增至|上调至|下调到|:|=)?(\d{1,9}(?:\.\d{1,2})?)元(?!每|\/|一[人份])(?:整|固定|不变|$)/u;
const allow=/^(?:运|场|场地|材料|物料|租借|服务|交通|保险|餐|活动|设备|租赁|工具|印刷|打印|宣传|茶歇|摄影|物资)/;
const skip=/如果|假设|例如|不变更|不要取消|别取消|不取消|考虑|是否|暂不|不用改|不减少|不调整|上限|最多|不超过|人均|预计|估算|可选|每组|[美欧港]元|模型|调用|AI|额度|[拟约]/i;
function expected(job,people){
  const facts=new Map(),removed=new Map();
  const set=v=>{const k=key(v.title);facts.set(k,v);removed.delete(k);};
  let strict=false,one=false;
  for(const part of entries(job)){
    const text=compact(part.text);
    if(/只(?:列|算|计|包含|允许|使用)(?:题设|给定|列出|上述|以下|这些|规定|指定)|不另(?:计|加)其他费用/.test(text))strict=true;
    if(/固定(?:费|费用|项目)[^。;\n]{0,12}数量(?:为|按)?[1一]/.test(text))one=true;
    for(const sentence of text.split(/[。;!\n]/)){
      const parts=sentence.split(/[,、]/);
      for(const [i,s] of parts.entries()){
        if(!s||skip.test(s))continue;
        const cancel=/^(?:并|再|请|同时)?(?:取消|删除|去掉|不再计入|不再需要|移除|撤销|删去)(?:原有的?)?([\p{Script=Han}A-Za-z]{1,12}?费)(?:用)?$|^([\p{Script=Han}A-Za-z]{1,12}?费)(?:用)?(?:取消|不再需要|去掉|不用了)$/u.exec(s);
        if(cancel){
          const name=cancel[1]||cancel[2],k=key(name);
          removed.set(k,facts.get(k)||{title:name});facts.delete(k);continue;
        }
        const restore=/^(?:加回|恢复|重新计入|保留)([\p{Script=Han}A-Za-z]{1,12}?费)(?:用)?$/u.exec(s);
        if(restore){const old=removed.get(key(restore[1]));if(old?.price!=null)set(old);else removed.delete(key(restore[1]));continue;}
        const m=fixed.exec(s);
        if(m&&!/总费|合计|经费|费用|合共|预算|全部|总计/.test(m[1])&&(strict||allow.test(m[1])||/固定|新增|改为|调整为/.test(s))){
          set({title:m[1],price:fen(m[2])});continue;
        }
        if(!Number.isInteger(people)||people<1)continue;
        // “资料袋每人 1 份，每份 12 元” or “每位参与者领一套实验包，单价 18 元”。
        const allocation=new RegExp('^(?:新增|准备|发放|采购|提供|安排|另加)?([\\p{Script=Han}A-Za-z]{1,12}?)?'+each+basis+'(?:各|发放|领取|发|领|提供|准备|配|分配)?([0-9一二两三四五六七八九十]{1,3})('+units+')([\\p{Script=Han}A-Za-z]{1,12})?$','u').exec(s);
        if(allocation){
          const title=allocation[1]||allocation[4],count=integer(allocation[2]),unit=allocation[3];
          if(!title||!count||/预留|本次|活动共|为实际/.test(title))continue;
          const next=parts[i+1]||'';
          const unitPrice=new RegExp('^(?:每'+unit+'(?:单价|价格)?|单价|每件)(?:为|:|=)?'+numeric+'元(?:整|$)').exec(next);
          if(unitPrice&&!skip.test(next))set({title,unit,count,price:fen(unitPrice[1])});
        }
        for(const v of facts.values())if(v.unit&&s.includes(v.title)){
          const price=new RegExp(esc(v.title)+'(?:的)?(?:单价|每'+v.unit+')(?:调整为|改为|变为|为|:|=)?'+numeric+'元$').exec(s);
          if(price)v.price=fen(price[1]);
        }
      }
    }
  }
  const lines=[...facts.values()].map(v=>({...v,qty:v.unit?v.count*people:one?1:undefined,sum:v.price*(v.unit?v.count*people:1)})).filter(v=>v.price!=null&&Number.isSafeInteger(v.sum));
  return {lines,removed:[...removed.values()].map(v=>v.title),strict};
}
function asCosts(grid){
  const names=grid.headers.map(s=>compact(s).replace(/\([^()]*\)/g,''));
  const item=names.findIndex(s=>/^(?:项目|科目|名称|品名|费用项目|费用项|支出项目|明细|内容|开支|项目名称|类别|费用名称)$/.test(s));
  const qty=names.findIndex(s=>/^(?:份数|数量|件数|用量)$/.test(s));
  const unit=names.findIndex(s=>/^单价(?:元)?$/.test(s));
  const amount=names.findIndex(s=>/^(?:金额|总价|小计|费用|合价|支出金额|合计金额)(?:元)?$/.test(s));
  if(item===-1||amount===-1||names.some(n=>/币种|外币|税率|折扣|汇率/.test(n)))return;
  return grid.rows.map(r=>({key:key(r[item]),title:r[item],qty:qty>=0?integer(compact(r[qty]).replace(/(?:件|张|套|份|次|瓶|盒|项|包|个)$/,'')):undefined,
    price:unit>=0?fen(r[unit]):undefined,sum:fen(r[amount])})).filter(row=>row.key&&!/^(?:合计|总计|费用合计|小计|总金额|总支出|全部|预算上限|结余|总费用)/.test(row.key));
}
function verify(job,event,sources,tables,pages,finance,check,note){
  if(!event||event.question)return;
  const request=event.notice?.requested||'',spec=expected(job,event.people);
  const money=/各项(?:费用|金额|开销|支出)|费用明细|经费明细|每项(?:金额|费用)/.test(request);
  if(!spec.lines.length&&!spec.removed.length&&!money)return;
  const rowCheck=(name,rows,required)=>{
    for(const title of spec.removed)check(name+' · 已取消'+title,!rows.some(r=>r.key===key(title)),
      name+' 仍列出已取消的'+title+'，请按最新要求移除。');
    for(const v of spec.lines){
      const match=rows.filter(r=>r.key===key(v.title));
      if(!match.length&&!required)continue;
      const topic=name+' · '+v.title;
      check(topic+' 单列',match.length===1,name+(match.length?' 重复列出':' 缺少')+v.title+'。请逐项核对。');
      if(match.length!==1)continue;
      const r=match[0];
      if(v.qty!=null&&r.qty!==undefined)check(topic+' 数量 '+v.qty,r.qty===v.qty,topic+'数量应为 '+v.qty+'，不能靠调整其他行抵消。');
      if(v.qty!=null&&r.price!==undefined)check(topic+' 单价 '+cash(v.price),r.price===v.price,topic+'单价应为 '+cash(v.price)+'。');
      check(topic+' 金额 '+cash(v.sum),r.sum===v.sum,topic+'金额应为 '+cash(v.sum)+'。请按最新要求复算。');
    }
  };
  const grids=tables.map(g=>({name:g.name,rows:asCosts(g)})).filter(g=>g.rows);
  for(const g of grids)rowCheck(g.name,g.rows,grids.length===1&&(spec.strict||money));
  if(grids.length>1)note('费用分布在多张表中，已核对识别出的项目，请确认跨表没有遗漏或重计。');
  const show=(name,title,vals,want,required,fmt=cash)=>{
    if(want==null||(!required&&!vals.length))return;
    check(name+' · '+title+' '+fmt(want),vals.length>0&&vals.every(x=>x===want),
      name+(vals.length?' 的'+title+'应为 ':' 未写明'+title+'，请补上 ')+fmt(want)+'。');
  };
  for(const source of sources){
    if(!['docx','html','md','txt','pdf'].includes(source.ext)||/^@同稿\s/.test(source.body))continue;
    const {name}=source,html=pages.get(name),body=compact(html?.body||source.body);
    const required=!!request&&noticeFile(sources,source);
    const embedded=(html?.tables||markdown(source)).flatMap(g=>asCosts(g)||[]);
    if(embedded.length)rowCheck(name,embedded,false);
    const read=pattern=>[...body.matchAll(new RegExp(pattern,'g'))].map(m=>fen(m[1]));
    if(required){
      if(finance?.limit!=null&&finance.hard){
        const caps=read('(?:总?预算(?:金额)?上限|预算(?:不超过|控制在)|经费上限|总预算|预算总额|预算限额)(?:为|是|:|=)?'+numeric+'元');
        show(name,'预算上限',caps,finance.limit,/预算上限|经费上限/.test(request));
        if(finance.sum!=null)show(name,'结余',read('(?:结余|余额|剩余(?:预算|经费)?|余款|余下)(?:为|是|:|=)?'+numeric+'元'),finance.limit-finance.sum,/结余|余额/.test(request));
      }
      const totals=printedTotals({name,body:source.body}).map(r=>r.value);
      const labels=(html?.tables||markdown(source)).flatMap(g=>g.rows.filter(r=>/^(?:合计|费用合计|总计)$/.test(compact(r[0]))).map(r=>fen(r.at(-1))).filter(n=>n!=null));
      show(name,'费用合计',[...totals,...labels],finance?.sum,/合计|总额|总支出/.test(request));
    }
    for(const title of spec.removed){
      const active=new RegExp(esc(title)+'(?:用|固定|为|:|=){0,3}[1-9]\\d*(?:\\.\\d+)?元');
      if(active.test(body))check(name+' · 已取消'+title,false,name+' 仍列出已取消的'+title+'。');
    }
    for(const v of spec.lines){
      const row=embedded.find(r=>r.key===key(v.title));
      const term=esc(key(v.title))+'(?:费(?:用)?)?(?:\\([^)]{1,6}\\))?';
      const line=term+'(?:金额|总额|小计|共计|合计|总计|费用|固定|数量|共|计|为|是|:|=|有|需|共需|准备|共备){0,4}';
      if(v.unit){
        const counts=[...body.matchAll(new RegExp(line+'(\\d{1,6})'+v.unit+'|(?<!\\d)(\\d{1,6})'+v.unit+term,'g'))].map(m=>+(m[1]||m[2]));
        if(row?.qty!=null)counts.push(row.qty);
        show(name,v.title+'数量',counts,v.qty,required&&request.includes(v.title)&&/数量|份数/.test(request),n=>n+v.unit);
      }
      const vals=read(line+numeric+'元');
      if(v.unit){
        const details=term+'[^。;\\n|]{0,56}?';
        vals.push(...read(details+'(?:共计|合计|小计|金额|共|计|=|落款)(?:为|:)?'+numeric+'元'));
        const prices=read(details+'(?:每'+v.unit+'|单价)(?:为|:)?'+numeric+'元');
        show(name,v.title+'单价',prices,v.price,false);
      }
      if(row?.sum!=null)vals.push(row.sum);
      show(name,v.title+'金额',vals,v.sum,required&&money);
    }
  }
}
module.exports={verify,expected};
