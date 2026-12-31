'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {archive,officeZip,relationships,rel,main,esc}=require('../desktop/team/ooxml.cjs');
const {workbook}=require('../desktop/team/sheets.cjs');
const {spreadsheet}=require('../desktop/team/workbook.cjs');
const {Materials,selected}=require('../desktop/team/materials.cjs');
const {documentFile,readDocument,page}=require('../desktop/team/manuscript.cjs');
const {addFile,exportProduct,verifyExport}=require('../desktop/team/product.cjs');
const office=require('../desktop/team/office.cjs');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {inspect}=require('../desktop/team/preview.cjs');
const requests=require('../desktop/ui/requests.js');
const budget='项目,数量,单价（元）,金额（元）\n餐食,40,80,3200\n交通,2,1250.25,2500.50\n公园,40,0,0\n合计,,,5700.50';
function dir(t){
  const folder=fs.mkdtempSync(join(tmpdir(),'relay-native-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true,maxRetries:4}));
  return folder;
}
const cell=(key,text)=>'<c r="'+key+'" t="inlineStr"><is><t>'+esc(text)+'</t></is></c>';
const columns='<row r="1">'+['编号','性别','隐藏列','未经允许','计算列'].map((s,k)=>cell('ABCDE'[k]+'1',s)).join('')+'</row>';
const data=Array.from({length:40},(_,i)=>{
  const n=i+2;
  return '<row r="'+n+'">'+cell('A'+n,'P'+String(i+1).padStart(2,'0'))+cell('B'+n,i<23?'男':'女')+cell('C'+n,'PRIVATE_COL')+
    cell('D'+n,'PRIVATE_NOTE')+'<c r="E'+n+'"><f>3+4</f><v>7</v></c></row>';
}).join('');
const wrap=s=>'<worksheet xmlns="'+main+'">'+s+'</worksheet>';
function book(overrides={}){
  const sheets=['活动说明','正式名单','隐藏页'];
  const paths=sheets.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml');
  return officeZip('xl/workbook.xml',{'xl/workbook.xml':'spreadsheetml.sheet.main'},{
    'xl/workbook.xml':'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets>'+sheets.map((name,i)=>'<sheet name="'+name+'" r:id="rId'+(i+1)+'"'+
      (i===2?' state="veryHidden"':'')+'/>').join('')+'</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':relationships(paths.map(p=>['worksheet',p])),
    'xl/worksheets/sheet1.xml':wrap('<sheetData><row>'+cell('A1','PRIVATE_SHEET')+'</row></sheetData>'),
    'xl/worksheets/sheet2.xml':wrap('<cols><col min="3" max="3" hidden="1"/></cols><sheetData>'+columns+data+
      '<row r="42" hidden="true">'+cell('A42','HIDDEN_ROW')+'</row><row r="43" ht="0">'+cell('A43','ZERO_HEIGHT')+'</row></sheetData>'),
    'xl/worksheets/sheet3.xml':wrap('<sheetData/>'),...overrides});
}
test('40-person workbook selects only the named visible sheet, approved columns, rows and recipients',t=>{
  const file=join(dir(t),'报名名单.xlsx');fs.writeFileSync(file,book());
  const m=new Materials(),ctx={jobs:new Map()},run=(op,args)=>m.act(null,ctx,null,op,args);
  const a=m.open(file);assert.deepEqual(a.sheets,['活动说明','正式名单']);assert.equal(a.hiddenSheets,1);
  assert.throws(()=>run('sheet',{handle:a.handle,index:2}));
  assert.throws(()=>run('sheet',{handle:a.handle,index:0}),/表头/);
  const b=run('sheet',{handle:a.handle,index:1});
  assert.equal(b.count,40);assert.deepEqual(b.letters,['A','B','D','E']);
  assert.match(b.warnings.join(),/隐藏行/);
  const ask={handle:b.handle,first:1,last:40};
  assert.throws(()=>run('preview',{...ask,columns:[3]}),/公式/);
  const cut=run('preview',{...ask,columns:[0,1]});
  assert.equal(cut.selection.sheet,'正式名单');assert.equal(cut.selection.total,40);
  assert.equal(cut.text.split('\n').length,41);assert.equal(cut.text.match(/女/g).length,17);
  const job={leader:'codex',members:['codex','opencode']};
  m.choose(ctx,{sources:[{token:cut.token,allow:['codex']}]},job);
  assert.doesNotMatch(JSON.stringify(job),/PRIVATE|HIDDEN|ZERO_HEIGHT|3\+4/);
  assert.equal(selected(job,'codex').materials[0].text,cut.text);
  assert.deepEqual(selected(job,'opencode'),{});
  assert.ok(!selected(job,'codex',true).materials[0].text);
});
test('damaged, active and unbounded documents fail before a request; invalid encoding gives explicit conversion help',t=>{
  assert.throws(()=>workbook(Buffer.from('not an office file')));
  assert.throws(()=>workbook(book({'xl/vbaProject.bin':'blocked'})),/宏/);
  assert.throws(()=>workbook(book({'xl/workbook.xml':'<!DOCTYPE xml><a/>'})));
  assert.throws(()=>workbook(book({'xl/worksheets/sheet1.xml':wrap('<sheetFormatPr zeroHeight="1"/><sheetData/>')})).select(0),/隐藏/);
  assert.throws(()=>workbook(book({'xl/workbook.xml':'<node>'.repeat(80)+'</node>'.repeat(80)})));
  const file=join(dir(t),'文字.csv'),m=new Materials();
  fs.writeFileSync(file,Buffer.from([0xff,0xff,0x7f]));
  assert.throws(()=>m.open(file),/CSV UTF-8/);
  fs.writeFileSync(file,Buffer.alloc(1024*1024+1));assert.throws(()=>m.open(file),/1 MB/);
});
test('native workbook retains numeric cells, literal text, cached results and guarded, editable formulas',()=>{
  const bytes=spreadsheet('预算.xlsx',budget);
  const xml=archive(bytes).read('xl/worksheets/sheet1.xml');
  assert.match(xml,/ROUND\(B2\*C2,2\)/);
  assert.match(xml,/SUM\(D2:D4\)/);
  assert.match(xml,/缺数量或单价/);assert.match(xml,/请检查明细/);
  assert.match(xml,/autoFilter ref="A1:D4"/);
  const data=workbook(bytes).select(0,true);
  assert.equal(data.values.at(-1)[3],'5700.5');
  assert.equal(data.values[3][3],'0');
  assert.ok(data.warnings.length);
  const text=archive(spreadsheet('名单.xlsx','编号,说明\n001,=1+2')).read('xl/worksheets/sheet1.xml');
  assert.match(text,/001/);assert.match(text,/=1\+2/);assert.doesNotMatch(text,/<f>/);
  assert.throws(()=>spreadsheet('预算.xlsx',budget.replace('40,80','50,80')),/单价/);
  assert.throws(()=>spreadsheet('预算.xlsx',budget.replace('5700.50','5710.50')),/合计/);
  assert.throws(()=>spreadsheet('预算.xlsx',budget.replace('1250.25','-')),/单价/);
  assert.throws(()=>spreadsheet('预算.xlsx',budget.replace('2500.50','待定')),/金额/);
  assert.throws(()=>spreadsheet('预算.xlsx',budget.split('\n').slice(0,-1).join('\n')),/合计/);
  assert.ok(spreadsheet('预算.xlsx','项目,数量,单价,金额\n退费,1.005,-1,-1.01\n合计,,,-1.01'));
});
test('Word headings, repeated table headers, empty columns and native page numbering survive round-trip',()=>{
  const body='# 夏日安排\n## 计划\n**集合** 先签到。\n|事项|人数|备注|\n|---|---|---|\n|集合||确认|\n<em>原文 & 要求</em>';
  const doc=documentFile('方案.docx',body);
  assert.deepEqual(documentFile('方案.docx',body),doc);
  const xml=archive(doc).read('word/document.xml');
  assert.match(xml,/w:tblHeader/);assert.match(xml,/w:pgMar/);
  assert.match(archive(doc).read('word/footer1.xml'),/PAGE/);
  assert.match(readDocument(doc),/集合\t\t确认/);
  assert.match(readDocument(doc),/集合 先签到/);
  assert.match(readDocument(doc),/<em>原文 & 要求<\/em>/);
  const print=page('方案.pdf',body+'\n<script>doNothing()</script>');
  assert.doesNotMatch(print,/<script>/);assert.match(print,/&lt;script&gt;/);
});
test('same-body PDF references require the Word source. PDF corruption and active objects never count as a delivered file',async()=>{
  const files=[];
  assert.throws(()=>addFile(files,'计划.pdf','@同稿 计划.docx'));
  addFile(files,'计划.docx','# 迎新计划\n## 九月\n欢迎来宾。');
  addFile(files,'计划.pdf','@同稿 计划.docx');
  assert.equal(files[0].text,files[1].text);
  const j={product:{files}};
  for(const raw of ['not pdf','%PDF-1.7\n/Producer (Skia/PDF)\n/JavaScript '+'x'.repeat(700)+'\n%%EOF'])
    await assert.rejects(office.prepare(j,()=>{},()=>{},async()=>Buffer.from(raw)),/print/);
  assert.throws(()=>office.bytesFor(j,files[1]));
  assert.throws(()=>addFile(files,'other.pdf','JVBERi0xLjcK'));
});
test('office requests remain native; older formats still get a preflight alternative, mismatched totals fail acceptance',()=>{
  assert.equal(requests.office('请生成 Word、Excel 和 PDF','').choices.length,0);
  assert.equal(requests.office('请做一个 PPT','报告.pptx').choices.length,0);
  assert.ok(requests.office('请做一个 PPT','报告.pptm').choices.length);
  const files=[],requirements={names:'活动方案.docx，活动预算.xlsx，活动方案.pdf',columns:'项目，数量，单价（元），金额（元）'};
  const job={brief:'规划活动，经费不超过 6000 元。',requirements};
  assert.equal(contract(job).names.length,3);
  addFile(files,'活动方案.docx','# 活动方案\n合计 5700.50 元。');
  addFile(files,'活动方案.pdf','@同稿 活动方案.docx');
  addFile(files,'活动预算.xlsx',budget);
  job.product={files,summary:'春游方案',document:'明细见附表',verification:'逐项核对'};
  assert.equal(checkProduct(job).ok,true);
  addFile(files,'活动方案.docx','# 活动方案\n合计 5750.50 元。');
  assert.equal(checkProduct(job).ok,false);
});
test('file preview compares edited Word, cells and earlier editions without touching the original directory',async t=>{
  const output=dir(t),files=[];
  addFile(files,'预算.xlsx',budget);addFile(files,'活动.docx','# 计划\n周五');
  const id='team-'+'f'.repeat(32);
  const job={id,stage:'done',updated:'stamp',product:{files},plan:{title:'测试'}};
  await office.prepare(job,()=>{},()=>{});
  const dest=exportProduct(output,job);assert.equal(verifyExport(output,job),dest);
  const ctx={jobs:new Map([[id,job]]),dest:{resolve:()=>output}};
  job.root={id:'task-test',phase:'verified'};
  const team={output,require:()=>ctx,inspect:require('../desktop/team/engine.cjs').Team.prototype.inspect};
  const review=(index,mode='disk')=>inspect(team,ctx,job,{index,mode,updated:job.updated});
  assert.equal(review(0).state,'intact');
  assert.equal(review(0).status.ok,true);
  const bookPath=join(dest,'预算.xlsx'),docPath=join(dest,'活动.docx');
  fs.writeFileSync(bookPath,spreadsheet('预算.xlsx',budget.replace('80,3200','81,3240').replace('5700.50','5740.50')));
  fs.writeFileSync(docPath,documentFile('活动.docx','# 计划\n周六'));
  assert.deepEqual(review(0).diff.deltas.map(x=>x.place),['C2','D2','D5']);
  assert.equal(review(1).diff.deltas[0].b,'周六');
  assert.equal(review(1).status.ok,false);
  assert.equal(review(1).status.files[0].status,'changed');
  assert.ok(Date.parse(review(1).status.at));
  assert.equal(review(0,'verified').data.rows[1][2],'80');
  const priorFiles=[];addFile(priorFiles,'活动.docx','# 计划\n周四');
  ctx.jobs.set('prev',{stage:'done',product:{files:priorFiles}});
  job.edition={parent:'prev',number:2,reason:'改期'};
  assert.equal(review(1,'parent').diff.deltas[0].a,'周四');
  assert.equal(review(1,'parent').reason,'改期');
  fs.renameSync(docPath,docPath+'.moved');
  assert.equal(review(1,'verified').state,'missing');assert.throws(()=>review(1));
  assert.throws(()=>verifyExport(output,job));
  assert.equal(workbook(fs.readFileSync(bookPath)).select(0,true).values[1][2],'81');
});
test('ten-column scorecards keep writable empty cells in both A4 exports',()=>{
  const scorecard=['# 活动记录','## 各组成绩','|组别|去程|到园|拼序|投准|纸塔|总积分|名次|返程|解散|',
    '|'+'---|'.repeat(10),'|A'+'|'.repeat(10),'|B'+'|'.repeat(10),'|人数合计|||—|—|—|—|—|||'].join('\n');
  const bytes=documentFile('记录.docx',scorecard),xml=archive(bytes).read('word/document.xml');
  const html=page('记录.pdf',scorecard);
  assert.match(xml,/w:pgSz w:w="11906" w:h="16838"/);
  assert.equal((xml.match(/<w:tc>/g)||[]).length,40);
  assert.equal((html.match(/<td(?: |>)/g)||[]).length,30);
  assert.equal((html.match(/<th>/g)||[]).length,10);
  assert.match(html,/table class="short wide"/);
  assert.ok(readDocument(bytes).includes('A'+'\t'.repeat(9)+'\n'));
});
