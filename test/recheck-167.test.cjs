'use strict';
const {test}=require('node:test');
const a=require('node:assert/strict');
const {contract,checkProduct}=require('../desktop/team/acceptance.cjs');
const {addFile}=require('../desktop/team/product.cjs');
const {decision}=require('../desktop/team/decisions.cjs');
const {workerContext}=require('../desktop/team/pipeline.cjs');

function job(brief,changes=[],replies=[]){
  return {brief,requirements:{},sources:[],replies,ignoredFiles:[],mode:'team',
    changes:changes.map((x,i)=>({text:typeof x==='string'?x:x.text,id:i+1,slot:0,affects:x.affects||[1,2]}))};
}
function prod(files,summary='已交付。',document='请查阅交付文件。'){
  const product={summary,document,verification:'隔离样本，供本机对照。',files:[]};
  for(const [name,text] of Object.entries(files))addFile(product.files,name,text);
  return product;
}
const html=(src='./app.js')=>'<!doctype html><html><body><main><p>你好，这是页面。</p><script src="'+src+'"></script></main></body></html>';

test('1.6.7 · Node.js 运行环境不是交付文件，明确指定的同名文件仍保留',()=>{
  const brief='交付文件为 index.html、planner.js、checks.cjs，三份代码放在同一目录。planner.js 供页面和 Node.js 24 共用。';
  a.deepEqual(contract(job(brief)).names,['index.html','planner.js','checks.cjs']);
  a.deepEqual(contract(job('用 Node.js 24 开发，请交付 app.js。')).names,['app.js']);
  a.deepEqual(contract(job('请交付名为 Node.js 的文件。')).names,['Node.js']);
  a.deepEqual(contract(job('请交付 Node.js 文件。')).names,['Node.js']);
});

test('1.6.7 · 新交付拦住 JS 语法错误，旧的已保存记录仍可读回',()=>{
  const j=job('交付 app.js。');
  const bad=checkProduct(j,prod({'app.js':'function broken( {'}));
  a.ok(!bad.ok);
  a.match(bad.errors.join(' '),/语法未通过静态检查/);
  a.equal(bad.code.ran,false);
  const c=[];a.throws(()=>addFile(c,'old.cjs','function broken( {'),/CommonJS 语法未通过检查/);
  const ok=checkProduct(j,prod({'app.js':'export const value=1;'}));
  a.ok(ok.ok);
  // A result saved under the old rules must remain readable after upgrading.
  j.criteria=contract(j);
  const old=checkProduct(j,prod({'app.js':'function broken( {'}),{saved:true});
  a.ok(old.ok);
});

test('1.6.7 · 页面与脚本引用缺失的本地文件会被拦下',()=>{
  const page=job('交付 index.html 和 app.js。');
  const files={'index.html':html(),'app.js':'console.log("ok");'};
  a.ok(checkProduct(page,prod(files)).ok);
  const missing=checkProduct(page,prod({...files,'index.html':html('./missing.js')}));
  a.ok(!missing.ok);
  a.match(missing.errors.join(' '),/未交付的本地文件：\.\/missing\.js/);
  const script=job('交付 app.js。');
  const missingModule=checkProduct(script,prod({'app.js':"const x=require('./missing.js');console.log(x);"}));
  a.ok(!missingModule.ok);
  a.match(missingModule.errors.join(' '),/未交付的本地文件：\.\/missing\.js/);
});

test('1.6.7 · 测试文件没有用例、缺少依赖或没有调用真实模块时不能通过',()=>{
  const brief='交付 planner.js 和 checks.cjs。planner.js 通过 CommonJS 导出纯函数 validate(existing, item)。'+
    'checks.cjs 用 node:test 和 node:assert/strict 调用真实模块，至少2个独立用例。';
  const j=job(brief);
  const planner="function validate(existing,item){return {ok:true,reason:'可以'};}\nmodule.exports={validate};";
  const checks="const test=require('node:test');const assert=require('node:assert/strict');const {validate}=require('./planner.js');\n"+
    "test('合法',()=>assert.equal(validate([],{}).ok,true));\n"+
    "test('合法二',()=>assert.equal(validate([],{}).ok,true));\n";
  const good=checkProduct(j,prod({'planner.js':planner,'checks.cjs':checks}));
  a.ok(good.ok,good.errors.join(' '));
  a.deepEqual(good.code,{checked:true,ok:true,ran:false});
  a.match(good.notes.join(' '),/没有运行|只做了静态检查/);
  const empty=checkProduct(j,prod({'planner.js':planner,'checks.cjs':"'use strict';console.log('尚未编写');"}));
  a.ok(!empty.ok);
  a.match(empty.errors.join(' '),/静态可识别的测试用例只有 0 个/);
  const broken=checkProduct(j,prod({'planner.js':"function validate(existing,item){return {ok:true,reason:'可以'};}\nmodule.exports={};",'checks.cjs':checks}));
  a.ok(!broken.ok);
  a.match(broken.errors.join(' '),/没有导出 validate/);
});

test('1.6.7 · 只生成三份源码时不额外交说明文档',()=>{
  const j=job('请交付 a.js、b.js 和 c.js 三份源码。只生成这三份源码，不额外交说明文件。');
  const spec=contract(j);
  a.deepEqual(spec.names,['a.js','b.js','c.js']);
  a.equal(spec.onlyListed,true);
  const files={'a.js':'console.log(1);','b.js':'console.log(2);','c.js':'console.log(3);'};
  a.ok(checkProduct(j,prod(files)).ok);
  const extra=checkProduct(j,prod({...files,'说明.txt':'请查阅'}));
  a.ok(!extra.ok);
  a.match(extra.errors.join(' '),/超出最新交付范围 说明\.txt/);
});

test('1.6.7 · 后项拿到原始要求与自身范围内的变更和回答，复核不要求执行人写盘',()=>{
  const context=workerContext({brief:'原始要求',changes:[
    {id:1,text:'影响第一项',affects:[1]},{id:2,text:'影响第二项',affects:[2]}
  ],replies:[
    {text:'问第一项',answer:'只答第一项',slot:1},
    {text:'问总项',answer:'两项都要遵守',slot:0},
    {text:'问第二项',answer:'只答第二项',slot:2}
  ]},1);
  a.equal(context.projectRequirement,'原始要求\n影响第一项');
  a.deepEqual(context.projectChanges.map(x=>x.text),['影响第一项']);
  a.deepEqual(context.userAnswers.map(x=>x.answer),['只答第一项','两项都要遵守']);
  a.ok(!JSON.stringify(context).includes('影响第二项'));
  a.ok(decision('review',{criteria:{},scope:{}}).directions.includes('执行人只能回传文字'));
  a.ok(decision('plan',{criteria:{}}).directions.includes('执行人只能回传文字'));
});
