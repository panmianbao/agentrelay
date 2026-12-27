'use strict';
// Only the main process chooses the destination and constructs the MCP command.
// Never return other Codex settings or parse errors with excerpts to the renderer.
const fs = require('node:fs/promises');
const {join} = require('node:path');
const {randomUUID} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {parse} = require('smol-toml');
const {mcpConfig} = require('./service.cjs');

function toml(value) {
  try { return parse(value.replace(/^\uFEFF/,'')); }
  catch { throw new Error('无法安全合并 Codex 设置。请检查 config.toml，或复制配置手动合并。'); }
}

async function readLocal(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4*1024*1024) throw new Error('请手动合并 Codex 设置。');
    const bytes = await fs.readFile(file);
    if (!Buffer.from(bytes.toString('utf8')).equals(bytes)) throw new Error('请使用 UTF-8 格式的 Codex 设置文件。');
    return bytes.toString('utf8');
  } catch (err) {
    if (err.code==='ENOENT') return null;
    throw new Error('无法读取常规 Codex 设置文件，请复制配置手动合并。');
  }
}

async function planCodex(home,runtime,config,name) {
  const file = join(home,'config.toml');
  const previous = await readLocal(file);
  const source = previous ?? '';
  const settings = toml(source);
  const snippet = mcpConfig(runtime,config,name,'codex');
  const expected = toml(snippet).mcp_servers.agentrelay;
  const existing = settings.mcp_servers?.agentrelay;
  if (existing !== undefined) {
    return {status:isDeepStrictEqual(existing,expected)?'configured':'conflict',file};
  }
  const nl = source.includes('\r\n') ? '\r\n' : '\n';
  const next = source + (source ? (source.endsWith('\n')?'':nl)+nl : '') +
    snippet.replaceAll('\n',nl)+nl;
  if (!isDeepStrictEqual(toml(next).mcp_servers?.agentrelay,expected)) throw new Error('无法验证 Codex 配置，请手动合并。');
  return {status:'add',file,home,previous,next};
}

async function saveCodex(plan) {
  if (plan.status!=='add') throw new Error('已有同名配置，未覆盖。');
  const {file,home,previous,next}=plan;
  await fs.mkdir(home,{recursive:true,mode:0o700});
  const changed = new Error('Codex 配置刚刚发生变化，请重新检查后再试。');
  const ensureUnchanged=async()=>{if (await readLocal(file)!==previous) throw changed;};
  await ensureUnchanged();
  // Windows profiles can live on volumes without hard links. Exclusive
  // creation never overwrites a config another process has just created.
  if (previous===null) {
    await fs.writeFile(file,next,{mode:0o600,flag:'wx',flush:true});
    return {status:'configured',backup:null};
  }
  const id=randomUUID();
  const temp=join(home,'.agentrelay-'+id+'.tmp');
  const backup=join(home,'config.toml.before-agentrelay-'+id+'.bak');
  try {
    await fs.writeFile(temp,next,{mode:0o600,flag:'wx',flush:true});
    await fs.writeFile(backup,previous,{mode:0o600,flag:'wx',flush:true});
    await ensureUnchanged();
    await fs.rename(temp,file);
  } finally {
    await fs.rm(temp,{force:true}).catch(()=>{});
  }
  return {status:'configured',backup};
}
module.exports={planCodex,saveCodex};
