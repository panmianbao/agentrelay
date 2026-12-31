'use strict';
// Static JavaScript checks. Parse only: never load, import, evaluate, or run
// generated code. Any unverifiable behavior is reported as such.
const path=require('node:path');
const {parse}=require('acorn');
const codeExt=/\.(?:c|m)?js$/i;
const SKIP=[/^node:/,/^(?:https?|data|blob):/i,/^\/\//,/^#/];
const script=(name,text,type)=>{
  const ext=name.split('.').at(-1).toLowerCase();
  const modes=ext==='mjs'?['module']:ext==='cjs'?['script']:['script','module'];
  let first;
  for(const sourceType of modes){
    try{return {ast:parse(text,{ecmaVersion:'latest',sourceType,allowHashBang:true}),sourceType};}
    catch(error){first??=error;}
  }
  first.loc=first.loc||{line:0,column:0};
  throw first;
};
function syntaxError(name,error){
  const at=error.loc&&error.loc.line?'（第 '+error.loc.line+' 行第 '+(error.loc.column+1)+' 列）':'';
  return name+' 的 JavaScript 语法未通过静态检查'+at+'。请修正后重写；程序没有运行代码。';
}
function walk(node,visit){
  if(!node||typeof node!=='object')return;
  if(Array.isArray(node)){for(const child of node)walk(child,visit);return;}
  if(typeof node.type==='string')visit(node);
  for(const key of Object.keys(node)){
    if(['type','start','end','loc','range','parent'].includes(key))continue;
    walk(node[key],visit);
  }
}
const literal=node=>node?.type==='Literal'&&typeof node.value==='string';
const keyName=property=>property?.type==='Property'?(property.key.name??property.key.value):null;
function objectKeys(node){
  if(node?.type!=='ObjectExpression')return null;
  const names=new Set();
  for(const property of node.properties){
    if(property.type==='SpreadElement')return null;
    const key=keyName(property);
    if(typeof key==='string')names.add(key);
  }
  return names;
}
// Only names that can be identified from the source. Unknown forms are not
// guessed as valid; callers report them as not statically verifiable.
function exportsOf(name,text){
  const {ast}=script(name,text);
  const known=new Map(),unknown=new Set(),assigned=new Set();
  let sawCjs=false,ambiguous=false;
  walk(ast,node=>{
    if(node.type==='VariableDeclarator'&&node.id.type==='Identifier'&&node.init?.type==='ObjectExpression'){
      const keys=objectKeys(node.init);
      if(keys)known.set(node.id.name,keys);else unknown.add(node.id.name);
    }
  });
  const marker=node=>{
    if(node.type!=='MemberExpression')return null;
    if(node.object.type==='Identifier'&&node.object.name==='module'&&!node.computed&&node.property.name==='exports')return {target:'module',property:null};
    if(node.object.type==='Identifier'&&node.object.name==='exports'&&!node.computed)return {target:'exports',property:node.property.name};
    if(node.object.type==='MemberExpression'&&node.object.object.type==='Identifier'&&node.object.object.name==='module'&&!node.object.computed&&node.object.property.name==='exports'&&!node.computed)return {target:'exports',property:node.property.name};
    return null;
  };
  walk(ast,node=>{
    if(node.type!=='AssignmentExpression'||node.operator!=='=')return;
    const place=marker(node.left);
    if(!place)return;
    sawCjs=true;
    if(place.property){assigned.add(place.property);return;}
    if(node.right.type==='ObjectExpression'){
      const keys=objectKeys(node.right);
      if(keys){assigned.add('__object__');for(const k of keys)assigned.add(k);}else ambiguous=true;
    }else if(node.right.type==='Identifier'){
      if(known.has(node.right.name))for(const k of known.get(node.right.name))assigned.add(k);
      else if(unknown.has(node.right.name))ambiguous=true;
      else ambiguous=true;
    }else if(node.right.type==='CallExpression'&&node.right.callee.type==='Identifier'&&node.right.callee.name==='require'&&literal(node.right.arguments[0])){
      ambiguous=true;
    }else ambiguous=true;
  });
  walk(ast,node=>{
    if(node.type!=='CallExpression'||node.callee.type!=='MemberExpression')return;
    const callee=node.callee;
    if(callee.object.type!=='Identifier'||callee.object.name!=='Object'||callee.property.name!=='assign')return;
    const first=node.arguments[0],second=node.arguments[1];
    if(marker(first)&&second?.type==='ObjectExpression'){
      sawCjs=true;const keys=objectKeys(second);
      if(keys)for(const k of keys)assigned.add(k);else ambiguous=true;
    }
  });
  const names=new Set([...assigned].filter(k=>k!=='__object__'));
  return {known:sawCjs&&!ambiguous,names,assigned:!!sawCjs};
}
function modulesOf(ast){
  const found=[];
  walk(ast,node=>{
    if(node.type==='CallExpression'&&node.callee.type==='Identifier'&&node.callee.name==='require'&&literal(node.arguments[0])){
      found.push({spec:node.arguments[0].value,node});
    }else if((node.type==='ImportDeclaration'||node.type==='ExportNamedDeclaration'||node.type==='ExportAllDeclaration')&&literal(node.source)){
      found.push({spec:node.source.value,node});
    }else if(node.type==='ImportExpression'&&literal(node.source)){
      found.push({spec:node.source.value,node});
    }
  });
  return found;
}
const relative=spec=>/^\.{1,2}\//.test(spec)||spec.startsWith('/');
const delivered=(files,name)=>{
  const exact=files.find(file=>file.name===name);
  if(exact)return exact;
  const n=name.replace(/^\/+/, '');
  return files.find(file=>file.name===n);
};
function resolveLocal(from,spec,files){
  const clean=spec.split(/[?#]/)[0];
  if(!clean)return null;
  if(clean.startsWith('/'))return delivered(files,clean);
  const base=path.posix.dirname(from);
  const target=path.posix.normalize(path.posix.join(base,clean));
  for(const probe of [target,target+'.js',target+'.cjs',target+'.mjs',target+'.json',target+'/index.js',target+'/index.cjs']){
    const hit=delivered(files,probe);if(hit)return hit;
  }
  return null;
}
function importsOf(file,ast){
  const out=new Map();
  const need=(spec,names)=>{if(!out.has(spec))out.set(spec,new Set());for(const n of names)out.get(spec).add(n);};
  const bindings=new Map();
  walk(ast,node=>{
    if(node.type==='VariableDeclarator'&&node.init?.type==='CallExpression'&&node.init.callee.type==='Identifier'&&node.init.callee.name==='require'&&literal(node.init.arguments[0])){
      const spec=node.init.arguments[0].value;
      if(node.id.type==='ObjectPattern'){
        for(const prop of node.id.properties)if(prop.type==='Property'){
          const key=prop.key.name??prop.key.value;
          if(typeof key==='string')need(spec,[key]);
        }
      }else if(node.id.type==='Identifier')bindings.set(node.id.name,spec);
    }else if(node.type==='ImportDeclaration'&&literal(node.source)){
      const spec=node.source.value;
      for(const item of node.specifiers){
        if(item.type==='ImportSpecifier')need(spec,[item.imported.name??item.imported.value]);
        else if(item.type==='ImportDefaultSpecifier')bindings.set(item.local.name,spec);
      }
    }
  });
  walk(ast,node=>{
    if(node.type!=='MemberExpression'||node.computed)return;
    if(node.object.type!=='Identifier')return;
    const spec=bindings.get(node.object.name);
    const property=node.property.name;
    if(spec&&typeof property==='string')need(spec,[property]);
  });
  return out;
}
function testSurface(name,text,ast){
  const modules=new Set(modulesOf(ast).map(module=>module.spec));
  const testBindings=new Map();
  const asserts=new Set();
  let assertStrict=[...modules].some(spec=>spec==='node:assert/strict');
  walk(ast,node=>{
    if(node.type==='ImportDeclaration'&&literal(node.source)){
      const spec=node.source.value;
      for(const item of node.specifiers){
        if(item.type==='ImportSpecifier'||item.type==='ImportDefaultSpecifier'){
          const imported=item.type==='ImportDefaultSpecifier'?'default':(item.imported.name??item.imported.value);
          const local=item.local.name;
          if(spec==='node:test')testBindings.set(local,imported==='default'?'test':imported);
          if(spec==='node:assert'||spec==='node:assert/strict')asserts.add(local);
        }
      }
    }
    if(node.type==='VariableDeclarator'&&node.init?.type==='CallExpression'&&node.init.callee.type==='Identifier'&&node.init.callee.name==='require'&&literal(node.init.arguments[0])){
      const spec=node.init.arguments[0].value;
      if(spec==='node:test'){
        if(node.id.type==='Identifier')testBindings.set(node.id.name,'test');
        else if(node.id.type==='ObjectPattern')for(const property of node.id.properties){
          if(property.type!=='Property')continue;
          const key=property.key.name??property.key.value;
          if(property.value.type==='Identifier')testBindings.set(property.value.name,key);
        }
      }else if(spec==='node:assert'||spec==='node:assert/strict'){
        if(node.id.type==='Identifier')asserts.add(node.id.name);
        if(spec==='node:assert/strict')assertStrict=true;
      }
    }
    if(node.type==='MemberExpression'&&!node.computed&&node.object.type==='Identifier'&&node.property.name==='strict'&&asserts.has(node.object.name))assertStrict=true;
  });
  let tests=0;
  walk(ast,node=>{
    if(node.type!=='CallExpression'||node.callee.type!=='Identifier')return;
    if(['test','it'].includes(testBindings.get(node.callee.name)))tests++;
  });
  return {modules,assertStrict,tests,testBindings,asserts};
}
function verify(job,request,files,pages,check,note){
  const list=files.filter(file=>codeExt.test(file.name)||/\.html?$/i.test(file.name));
  if(!list.length)return;
  const parsed=new Map();
  for(const file of files){
    if(!codeExt.test(file.name))continue;
    try{parsed.set(file.name,script(file.name,file.text));}
    catch{check(file.name+' 语法（静态检查，未运行）',false,file.name+' 的 JavaScript 语法未通过静态检查；程序没有运行代码。');}
  }
  // JavaScript syntax is already enforced when files are written. Passing
  // files get an explicit, honestly labelled status entry.
  for(const file of files){
    if(!codeExt.test(file.name))continue;
    if(parsed.has(file.name))check(file.name+' 语法（静态检查，未运行）',true);
  }
  // References from HTML pages to local scripts, styles and media.
  for(const file of files){
    if(!/\.html?$/i.test(file.name))continue;
    const evidence=pages.get(file.name)||require('./html-evidence.cjs').evidence(file.text);
    const missing=[],local=[];
    for(const resource of evidence.resources||[]){
      const raw=String(resource.path||'').split(/[?#]/)[0];
      if(!raw||SKIP.some(pattern=>pattern.test(raw))||/^mailto:/i.test(raw))continue;
      const target=raw.startsWith('/')?raw.slice(1):path.posix.normalize(path.posix.join(path.posix.dirname(file.name),raw));
      if(!local.includes(raw))local.push(raw);
      if(!delivered(files,target))missing.push(raw);
    }
    if(local.length)check(file.name+' 本地资源引用',!missing.length,
      file.name+' 引用了未交付的本地文件：'+missing.join('、')+'。请补齐或修正引用；页面没有运行。');
  }
  // JavaScript / CommonJS / ESM imports.
  const localImports=new Map();
  for(const file of files){
    if(!codeExt.test(file.name)||!parsed.has(file.name))continue;
    const references=modulesOf(parsed.get(file.name).ast);
    const local=[...new Set(references.map(item=>item.spec).filter(relative))];
    const missing=local.filter(spec=>!resolveLocal(file.name,spec,files));
    if(local.length)check(file.name+' 本地模块引用',!missing.length,
      file.name+' 引用了未交付的本地文件：'+missing.join('、')+'。请补齐或修正引用；没有运行代码。');
    const imports=importsOf(file,parsed.get(file.name).ast);
    for(const [spec,names] of imports){
      if(!relative(spec))continue;
      const target=resolveLocal(file.name,spec,files);
      if(!target||!codeExt.test(target.name)||!parsed.has(target.name))continue;
      if(!localImports.has(target.name))localImports.set(target.name,{names:new Set(),from:new Set()});
      for(const n of names)localImports.get(target.name).names.add(n);
      localImports.get(target.name).from.add(file.name);
    }
  }
  for(const [target,info] of localImports){
    const exported=exportsOf(target,delivered(files,target).text);
    if(!exported.assigned){note(target+' 的 CommonJS 导出未能静态确认，未运行测试。');continue;}
    if(!exported.known){note(target+' 的 CommonJS 导出包含无法静态识别的内容，请核对 '+info.names.size+' 个名称。');continue;}
    const missing=[...info.names].filter(name=>!exported.names.has(name));
    check(target+' 的导出名称',!missing.length,
      target+' 没有导出 '+missing.join('、')+'（被 '+[...info.from].join('、')+' 引用）。请修正导出后再交付；没有运行测试。');
  }
  // Explicit test requirements from the user's own words.
  const clean=String(request||'').replace(/\s+/g,'');
  if(!/node:test/.test(clean))return;
  const named=/([A-Za-z0-9_./-]+\.(?:c|m)?js)\s*用\s*node:test(?![A-Za-z])/.exec(clean);
  const minimum=/至少\s*(\d+)\s*个(?:独立)?(?:用例|测试)/.exec(clean);
  let target=named?.[1];
  if(!target){
    const candidates=files.filter(file=>codeExt.test(file.name)&&(/(?:^|\/)(?:test|tests|check|checks|spec|specs)[^/]*\.(?:c|m)?js$/i.test(file.name)||/\.(?:test|spec)\.[cm]?js$/i.test(file.name)||(()=>{const p=parsed.get(file.name);return p&&testSurface(file.name,file.text,p.ast).modules.has('node:test');})()));
    target=candidates[0]?.name;
  }
  if(!target){if(minimum)check('node:test 测试文件',false,'需求要求至少 '+minimum[1]+' 个独立测试用例，但没有找到测试文件。');return;}
  const file=delivered(files,target);
  if(!file){check('node:test 测试文件',false,'找不到指定的测试文件 '+target+'。');return;}
  if(!codeExt.test(file.name)||!parsed.has(file.name))return;
  const surface=testSurface(file.name,file.text,parsed.get(file.name).ast);
  check(file.name+' · 测试依赖（静态检查，未运行）',surface.modules.has('node:test')&&surface.assertStrict,
    file.name+' 需要使用 node:test 和 node:assert/strict；没有运行测试。当前'+(surface.modules.has('node:test')?'已引用 node:test':'未引用 node:test')+'、'+(surface.assertStrict?'已引用严格断言':'未找到 node:assert/strict')+'。');
  if(minimum){
    const wanted=Number(minimum[1]);
    check(file.name+' · 独立用例至少 '+wanted+' 个（静态检查，未运行）',surface.tests>=wanted,
      file.name+' 静态可识别的测试用例只有 '+surface.tests+' 个，少于要求的 '+wanted+' 个独立用例。请补齐后再交付；没有运行测试。');
  }
  const reads=modulesOf(parsed.get(file.name).ast).filter(item=>relative(item.spec)&&resolveLocal(file.name,item.spec,files));
  check(file.name+' · 调用真实交付模块（静态检查，未运行）',reads.length>0,
    file.name+' 没有引用同项目交付的模块。请改为调用真实模块并复核；没有运行测试。');
  note(file.name+' 的测试只做了静态检查（用例依赖、导出与文件引用），没有运行。逻辑正确性请在隔离环境运行测试确认。');
}
function syntax(name,text){
  try{script(name,text);return null;}
  catch(error){return syntaxError(name,error);}
}
module.exports={verify,syntax,syntaxError,exportsOf,modulesOf,testSurface};
