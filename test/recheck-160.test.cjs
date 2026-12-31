'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const {join}=require('node:path'),os=require('node:os'),fs=require('node:fs');
const moduleFor=k=>require('../desktop/team/'+k+'.cjs');
const {contract,checkProduct}=moduleFor('acceptance');
const office=moduleFor('office'),deck=moduleFor('powerpoint'),preview=moduleFor('preview');
const {archive}=moduleFor('ooxml');
const {addFile,exportProduct,inspectExport,nameOf,verifyExport}=moduleFor('product');
const {prepareProject}=moduleFor('schedule');
const intent=require('../desktop/ui/requests.js'),list=require('../desktop/ui/preflight.js');
const brief='帮我做一份上海旅行攻略，给我文档和 PPT。';
const formats=['docx','pptx','xlsx'];
const first=brief+'2个人，从北京出发，玩5天4晚，预算5000元。'+list.sheetOption+'三份文件须统一。演示文稿要含每日安排、预算明细和待核实事项。';
const changes=[{id:9,text:'朋友两个要加入，预算增加5000。找点能4个人一起的活动'}];
const head='全队4人，5天4晚，总预算10000元';
const costs='|项目|金额（元）|\n|---|---:|\n|交通|4000|\n|住宿|3600|\n|餐饮|2000|\n|预备金|400|\n|合计|10000|';
const body='# 上海五日游\n'+head+'\n## 行程概览\n第1天｜抵达后沿江散步。\n四人一起去公园，两人一间住宿。\n第2天｜参观豫园。\n第3天｜沿苏州河取景。\n第4天｜去武康路。\n第5天｜返程。\n## 预算\n'+costs+'\n费用合计10000元。\n## 出发前核实\n出发前再确认车票和开放时间。';
const book='项目,数量,单价（元）,金额（元）,备注\n交通,8,500,4000,'+head.replaceAll('，',' ')+'\n住宿,8,450,3600,按两人一间估算\n餐饮,20,100,2000,按人天\n预备金,1,400,400,预留\n合计,,,10000,';
function job(word=body,ppt=body,sheet=book){
  const j={id:'team-'+'b'.repeat(32),brief:first,changes,plan:{title:'验收'},product:{summary:'',document:'',files:[]}};
  j.criteria=contract(j);
  for(const [name,text] of [['攻略.docx',word],['旅程.pptx',ppt],['预算.xlsx',sheet]])if(text)addFile(j.product.files,name,text);
  return j;
}
const errors=j=>checkProduct(j).errors.join('。');
const ask=words=>list.inspect(words,intent.outputs(words));
test('1.6 · 文档、演示、表格分别列出，附加要求与页数不重复建文件',()=>{
  for(const t of ['文档和 PPT','Word 文档、可编辑 PowerPoint','文档和一份演示文稿','文档和一份幻灯片','Word 和 PPTX 演示文稿']){
    const words='请给我'+t;
    a.deepEqual(intent.outputs(words).types,['docx','pptx'],words);
    a.deepEqual(intent.office(words).choices,[]);
  }
  for(const t of ['生成 Word / PPT / Excel 三份文件','三份文件分别是Word、PPT、Excel','同时生成 Word、PPT 和 Excel'])
    a.deepEqual(intent.outputs(t).types,formats,t);
  a.deepEqual(intent.outputs('参考已有 Word/PPT/Excel，仅分析').types,[]);
  a.deepEqual(intent.outputs('做10张PPT').counts,{});
  a.deepEqual(intent.outputs(first),{names:[],types:formats,counts:{}});
  a.deepEqual(contract({brief:'做一份PPT，控制在十张幻灯片。'}).counts,undefined);
  a.deepEqual(intent.outputs('一共做三份演示文稿').counts,{pptx:3});
  a.deepEqual(intent.outputs('提交“和平与发展.pptx”和第二版.pptx').counts,{pptx:2});
  a.deepEqual(intent.outputs('交付方案.docx、汇报.pptx 和预算.xlsx').names,['方案.docx','汇报.pptx','预算.xlsx']);
  a.match(intent.items(intent.outputs(brief))[1].label,/PowerPoint.*PPTX/);
});
test('1.6 · 提纲、输入、说明、否定、替换和追加各自生效',()=>{
  for(const text of ['请给我PPT大纲','写一份幻灯片讲稿','如何制作PowerPoint','参考课件.PPTX，只给建议','不用演示稿','不要 PPT 和 Excel','把PPT转为Word','把演示文稿改成 PDF'])
    a.equal(intent.outputs(text).types.includes('pptx'),false,text);
  const current={brief:'请交付方案.docx和汇报.pptx'};
  const revise=text=>contract({...current,changes:[{text}]});
  a.deepEqual(revise('PPT改成 PDF，保留其他要求。').types,['docx','pdf']);
  a.deepEqual(revise('不需要演示文稿。').names,['方案.docx']);
  a.equal(revise('再加一份 PPT。').counts.pptx,2);
  a.deepEqual(revise('预算改为5000。').names,['方案.docx','汇报.pptx']);
});
test('1.6 · 旧版和含宏演示只能在确认后换成 pptx；旧项目的网页替代仍如实显示',()=>{
  for(const ext of ['ppt','pptm']){
    a.throws(()=>nameOf('课件.'+ext),/含宏/);
    const out=intent.office('给我一份Word和课件.'+ext);
    a.deepEqual(out.choices.map(t=>t.key),['legacySlides']);
    a.equal(out.nextNames,'课件.pptx');
    a.deepEqual(intent.outputs(out.nextBrief).types,['docx','pptx']);
  }
  a.equal(intent.office('给我一份 PPT','课件.pptx').choices.length,0);
  a.match(intent.substitutions(['ppt'])[0].text,/PPTX.*html/);
  a.match(intent.substitutions(['legacySlides'])[0].text,/pptm.*pptx/);
});
test('1.6 · 旅行集中补问，填写后清除缺项，估算选项和选择表格不影响付费权限',()=>{
  a.equal(list.facts(['4人同行1男3女']).people,4);
  a.deepEqual(ask('从北京出发，帮我准备苏州旅行攻略，人数2，天数3，预算3000元。').questions,[]);
  a.deepEqual(ask('做一份从北京到上海五天四晚的攻略，4人，含车票和住宿。').questions.map(x=>x.id),['budget']);
  const p=ask(brief);
  a.deepEqual(p.questions.map(q=>q.id),['days','people','origin','budget']);
  a.ok(p.recommendation);
  a.equal(ask('写一份旅游攻略').questions[0].id,'place');
  const full=brief+['days','people','origin','budget'].map((k,n)=>list.answer(k,['5','4','北京','10000'][n])+'。').join('');
  a.deepEqual(ask(full).questions,[]);
  a.equal(ask(full+list.sheetOption).recommendation,false);
  a.deepEqual(intent.outputs(full+list.sheetOption).types,formats);
  a.deepEqual(ask(brief+list.estimateOption).questions,[]);
  a.match(ask(brief+list.estimateOption).assumptions.join(''),/3 天 2 晚.*2 人/);
  a.ok(ask(brief+'AI费用不超过 2 元').questions.some(q=>q.id==='budget'));
  a.ok(ask(brief+'不要估算').questions.length);
  a.equal(intent.spending(list.sheetOption+list.estimateOption).max,null);
});
test('1.6 · 费用推荐可选；通知、游戏、明确拒绝和已取消的表格不会再打扰',()=>{
  for(const t of ['写一个贪吃蛇的简单小游戏','给我一份上海旅游攻略的集合通知','写一条群公告，列出交通和餐饮费用','照上次那样，只写一段话。']){
    a.equal(ask(t).recommendation,false);a.deepEqual(ask(t).questions,[]);
  }
  for(const t of ['不用表格','不要 Excel','只要路线','不要预算表'])a.equal(ask(brief+t).recommendation,false,t);
  a.equal(list.inspect(brief,intent.outputs(brief),['type:xlsx']).recommendation,false);
  a.ok(ask('请把活动的场地、人工费和餐饮费用逐项列出').recommendation);
  a.equal(ask('写一份预算5000元的文档').recommendation,false);
});
test('1.6 · 草稿可缺信息，正式派发前在本机拦截，估算后再确认',()=>{
  const ctx={jobs:new Map(),materials:{choose(_c,_f,j){j.sources=[];}}};
  const options={leader:'codex',reviewer:'codex',members:['codex']};
  for(const mode of ['direct','team']){
    const fields={mode,feeFen:0,brief};
    a.throws(()=>prepareProject(ctx,fields,options,false),/先补充.*几天.*几个人.*尚未发送/);
    a.equal(prepareProject(ctx,fields,options,true).brief,brief);
    const send=prepareProject(ctx,{...fields,brief:brief+list.estimateOption},options);
    a.equal(send.feeFen,0);a.deepEqual(send.criteria.types,['docx','pptx']);
    a.deepEqual(prepareProject(ctx,{...fields,brief:'写一个贪吃蛇的简单小游戏'},options).criteria.types,[]);
  }
});
test('1.6 · 原生标题、段落和表格可读回、可重复生成，不包含活动对象',()=>{
  const bytes=deck.presentation(body),parts=archive(bytes),xml=parts.read('ppt/slides/slide3.xml');
  a.ok(office.native('出发.PPTX'));a.deepEqual(bytes,deck.presentation(body));
  a.equal(deck.verify(bytes,body),4);a.equal(deck.readSlides(bytes)[2].tables,1);
  a.match(xml,/<a:tbl>/);a.match(xml,/<a:t>金额（元）<\/a:t>/);
  a.doesNotMatch(xml,/oleObj|<p:pic|TargetMode|hlinkClick/);
  a.ok(parts.has('ppt/slideMasters/slideMaster1.xml'));
  a.throws(()=>deck.verify(bytes,body.replace('10000','5000')),/PPTX/);
  for(const bad of [Buffer.from('ppt'),bytes.subarray(0,-50),Buffer.from('PK\x03\x04')])a.throws(()=>deck.readSlides(bad));
  a.match(office.instructions({criteria:contract(job())}),/\.pptx.*逐页/);
});
test('1.6 · 模型不能写入网页、图像、二进制、空页、标题提纲或不齐的表格冒充 PPT',()=>{
  for(const v of ['只有大纲','<html><body>test</body></html>','%PDF-1.5','data:application/pdf,00','UEsDBbase64','\0',
    '# 标题\n## 目录\n## 内容',' # 题目\n## 空白\n待补充','# 封面\n## 插图\n![静态](a.png)','# 标题\n## 正文\n|项目|金额|\n|---|---|\n|不齐|'])
    a.throws(()=>addFile([],'汇报.pptx',v));
  const safe='# <出发> & 航线\n## A & B\n<abc> a & b';
  a.equal(deck.verify(deck.presentation(safe),safe),2);
  a.throws(()=>deck.layout('# 标题\n'+('## 项目\n介绍\n').repeat(80)),/80/);
});
test('1.6 · 长表平分页、表头重现、数字不被断成两段，布局不越界',()=>{
  const rows=Array.from({length:31},(_,i)=>'|第'+(i+1)+'项|'+(i+1)+'|');
  const draft='# 各项费用\n## 支出\n|项目|金额|\n|---|---|\n'+rows.join('\n')+'\n## 注意事项\n'+('按 123.45 元核算。'.repeat(130));
  const layout=deck.layout(draft);
  const grids=layout.flatMap(s=>s.blocks).filter(b=>b.type==='table');
  a.ok(grids.length>=3);
  a.deepEqual(grids.flatMap(g=>g.rows.slice(1)).map(r=>r[0]),rows.map(r=>r.split('|')[1]));
  a.ok(grids.every(g=>g.rows[0][0]==='项目'));
  for(const p of layout){
    let edge=p.titleY+p.titleHeight;
    for(const b of p.blocks){
      a.ok(b.y>=edge);edge=b.y+b.h;a.ok(edge<540);
      if(b.type==='text')a.doesNotMatch(b.value,/123\.$|^45 元/);
    }
  }
  a.equal(deck.verify(deck.presentation(draft),draft),layout.length);
});
test('1.6 · 变更人数只更新新成果和看板的显示标题，保留原分工、旧文件与房型',()=>{
  const j=job(),{refreshTitle}=moduleFor('revisions');
  j.plan.title='北京至上海双人五日游与双人房攻略';
  const prior=moduleFor('product').folderFor('exports',j);
  a.match(prior,/双人五日游/);
  refreshTitle(j);
  a.equal(j.currentTitle,'北京至上海四人五日游与双人房攻略');
  a.equal(j.plan.title,'北京至上海双人五日游与双人房攻略');
  a.match(moduleFor('product').folderFor('exports',j),/四人五日游与双人房/);
  const original={...j,currentTitle:undefined};
  a.equal(moduleFor('product').folderFor('exports',original),prior);
  j.plan.title='上海2人游，住双人间';
  refreshTitle(j);a.equal(j.currentTitle,'上海4人游，住双人间');
  j.changes=[...changes,{id:10,text:'每间住两人，其他条件不变'}];
  refreshTitle(j);a.equal(j.currentTitle,'上海4人游，住双人间');
  j.changes.push({id:11,text:'最后改回2人出行'});refreshTitle(j);a.equal(j.currentTitle,undefined);
  j.brief='贪吃蛇双人游戏';j.plan.title='双人游戏';refreshTitle(j);a.equal(j.currentTitle,undefined);
});
test('1.6 · 短预算表把合计留在同一页，长表均衡分页并保留字号',()=>{
  const groups=length=>deck.layout('# 测试\n## 预算表\n|项目|金额|\n|---|---|\n'+Array.from({length},(_,i)=>'|项目'+(i+1)+'|100|').join('\n')+'\n|合计|'+length*100+'|').slice(1).map(p=>p.blocks[0]);
  const short=groups(10),long=groups(18);
  a.equal(short.length,1);a.equal(short[0].rows.length,12);a.equal(short[0].font,17);
  a.equal(short[0].rows.at(-1)[0],'合计');a.ok(short[0].h+short[0].y<=499);
  a.deepEqual(long.map(t=>t.rows.length-1),[7,7,5]);a.ok(long.every(t=>t.font===17&&t.h+t.y<=499));
});
test('1.6 · 同名网页、PDF 和大纲都不能覆盖漏交的 PPTX',()=>{
  const j=job(body,null);
  addFile(j.product.files,'旅程.html','<html><body>演示</body></html>');
  addFile(j.product.files,'旅程.pdf',body);
  addFile(j.product.files,'旅程.md',body);
  a.match(errors(j),/缺少可编辑 PowerPoint.*\.pptx/);
  a.ok(!checkProduct(j).ok);
});
test('1.6 · 两人改四人并追加五千元，三件套一起核对，不把双人房当作全队人数',()=>{
  const j=job(),r=checkProduct(j);
  a.ok(r.ok,JSON.stringify(r.errors));a.equal(r.finance.sum,1000000);a.equal(r.finance.limit,1000000);
  a.equal(r.finance.reserve,40000);a.equal(r.finance.missing.length,0);
  a.deepEqual(list.facts([first,changes[0].text]),{people:4,days:5,nights:4});
  a.match(errors(job(body,body.replace('全队4人','全队2人'))),/旅程.pptx.*2人.*4人/);
  a.match(errors(job(body.replace('5天','3天'))),/攻略.docx.*3天.*5天/);
  a.match(errors(job(body,body,book.replace('4晚','2晚'))),/预算.xlsx.*2晚.*4晚/);
  a.match(errors(job(body,body.replace('总预算10000','总预算5000'))),/旅程.pptx.*5000元.*10000元/);
  a.match(errors(job(body,body.replace('费用合计10000','费用合计9000'))),/旅程.pptx.*9000/);
  a.match(errors(job(body,body.replace('交通|4000','交通|4100').replace('住宿|3600','住宿|3500'))),/旅程.pptx.*交通.*4100.*4000/);
  a.match(errors(job(body,body,book.replace('8,500','6,500'))),/单价/);
  a.match(errors(job(body,body.replace(costs,''))),/预算明细表/);
  a.match(errors(job(body,body.replace('第3天','第4天'))),/5天的每日安排/);
  a.ok(checkProduct(job(body,body.replace(/第(\d)天/g,'1月$1日'))).ok);
  a.ok(checkProduct(job(body,body.replace(/第(\d)天/g,'Day $1'))).ok);
});
test('1.6 · WPS 共享行公式可逐项对照，改价仍关联文档和幻灯片，未知公式不能参与复算',()=>{
  const impact=moduleFor('sheet-impact'),{spreadsheet}=moduleFor('workbook');
  const {officeZip}=moduleFor('ooxml');
  const j=job(),file=j.product.files.find(f=>/\.xlsx$/.test(f.name));
  const buf=spreadsheet(file.name,file.text),zip=archive(buf),original=impact.read(buf);
  const sheet='xl/worksheets/sheet1.xml';
  const parts=Object.fromEntries(['xl/workbook.xml','xl/styles.xml','xl/_rels/workbook.xml.rels',sheet].map(k=>[k,zip.read(k)]));
  let n=0;
  const changed=parts[sheet].replace(/<f>(.*?)<\/f>/g,(raw,expr)=>{
    n++;
    if(n===1)return '<f t="shared" ref="D2:D5" si="0" xml:space="preserve">'+expr+'</f>';
    if(n<=4)return '<f t="shared" si="0"/>';
    return raw;
  }).replace('<v>450</v>','<v>500</v>').replace('<v>3600</v>','<v>4000</v>').replace('<v>10000</v>','<v>10400</v>');
  const read=xml=>impact.read(officeZip('xl/workbook.xml',{'xl/workbook.xml':'spreadsheetml.sheet.main','xl/styles.xml':'spreadsheetml.styles',[sheet]:'spreadsheetml.worksheet'},{...parts,[sheet]:xml}));
  const verify=s=>impact.compare(j,file,original,read(s),3);
  const ok=verify(changed);
  a.equal(ok.formulas.count,0);a.equal(ok.impact.total,1040000);a.match(ok.impact.warning,/400 元/);
  a.deepEqual(ok.impact.documents.map(d=>d.name),['攻略.docx','旅程.pptx']);
  a.ok(ok.impact.documents.every(d=>d.hits.length>0));
  for(const [from,to] of [['B2*C2','B2+C2'],['D2:D5','D2:D6'],['D2:D5','D2:D4'],['D2:D5','D2:E5'],['" si="0"/>','" si="1"/>'],
    ['<f t="shared" si="0"/>',''],['<f t="shared" si="0"/>','<f t="shared" si="0">123</f>'],['<row r="3"','<row hidden="1" r="3"'],['SUM(D2:D5)','SUM(D3:D5)']]){
    const altered=changed.replace(from,to);
    a.notEqual(altered,changed,from);
    const result=verify(altered);
    a.ok(result.formulas.partial||result.formulas.count>0,from);
    a.ok(result.impact.why&&!result.impact.source,from);
  }
});
test('1.6 · 旧项目按当时确认的交付要求重存，保留网页和旧版证明',()=>{
  const j={brief,criteria:{names:['旧稿.html'],types:['docx'],columns:[],numbers:[]},product:{files:[]}};
  addFile(j.product.files,'旧稿.html','<html><body>网页版</body></html>');addFile(j.product.files,'行程.docx','# 上海旅行\n抵达后沿江散步，在日落前返回。');
  a.ok(checkProduct(j,j.product,{saved:true}).ok);
  a.ok(!checkProduct(j).ok);
});
test('1.6 · 打开前核实原稿，对丢失、改动、伪造校验值、损坏和越界索引分别拦截',async t=>{
  const out=fs.mkdtempSync(join(os.tmpdir(),'relay-native-'));
  t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
  const j=job();j.checks=checkProduct(j);j.updated=5;
  await office.prepare(j,()=>{},()=>{});j.stage='done';
  const folder=exportProduct(out,j),file=join(folder,'旅程.pptx');
  const ctx={jobs:new Map([[j.id,j]]),dest:{resolve:()=>out}};
  const team={output:out,require:()=>ctx,inspect:()=>inspectExport(out,j)};
  const fields={id:j.id,updated:5,index:1};
  a.equal(verifyExport(out,j),folder);
  a.equal(preview.officePath(team,fields),file);
  a.equal(preview.inspect(team,ctx,j,fields).data.slides[2].blocks[0].rows.length,6);
  a.throws(()=>preview.officePath(team,{...fields,updated:3}));
  a.throws(()=>preview.officePath(team,{...fields,index:'1'}));
  a.throws(()=>preview.officePath(team,{...fields,index:-1}));
  const good=fs.readFileSync(file);
  fs.writeFileSync(file,deck.presentation(body.replace('上海五日游','新版标题')));
  a.equal(team.inspect().files[1].status,'changed');
  a.ok(preview.inspect(team,ctx,j,{...fields,mode:'disk'}).diff.count>0);
  a.throws(()=>preview.officePath(team,fields));
  fs.writeFileSync(file,'<html>not a deck</html>');
  a.equal(team.inspect().files[1].status,'damaged');
  const proof=j.officeFiles[1];j.officeFiles[1]={...proof,bytes:fs.statSync(file).size,sha256:require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
  a.throws(()=>preview.officePath(team,fields));j.officeFiles[1]=proof;
  a.throws(()=>verifyExport(out,j));
  fs.unlinkSync(file);a.equal(team.inspect().files[1].status,'missing');
  a.throws(()=>preview.officePath(team,fields));
  fs.writeFileSync(file,good);
  addFile(j.product.files,'游戏.html','<html><body>离线游戏</body></html>');
  a.throws(()=>preview.officePath(team,{...fields,index:3}));
});
