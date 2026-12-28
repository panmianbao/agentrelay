'use strict';
// Run via npm from Windows x64. Only this allowlist and a fresh production
// dependency tree enter resources/relay, never the working copy's data or .env.
const { build, Platform, Arch } = require('electron-builder');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { join, dirname } = require('node:path');
const { version } = require('./package.json');
const nsisVersion='1.2.1';
const root=join(__dirname,'..');
const source=[
  'hub/server.js','hub/state.js','hub/db.js','hub/journal.js','hub/claims.js','mcp/server.js','scripts/simulate.js',
  'public/index.html','public/app.js','public/style.css','desktop/ui/story.js','desktop/dispatch/bridge.mjs',
  'desktop/dispatch/shift.cjs','LICENSE','package.json','package-lock.json'
];
async function stage(dir) {
  for (const file of source) {
    await fs.mkdir(dirname(join(dir,file)),{recursive:true});
    await fs.copyFile(join(root,file),join(dir,file));
  }
  const env={...process.env};
  for (const k of Object.keys(env)) {
    if (/^npm_config_(local_prefix|global_prefix|prefix|global|workspace|workspaces|location)$/i.test(k)) delete env[k];
  }
  execFileSync(process.execPath,[process.env.npm_execpath,'ci','--prefix',dir,'--omit=dev',
    '--ignore-scripts','--no-audit','--no-fund','--prefer-offline'],{cwd:dir,env,stdio:'inherit',windowsHide:true});
  await fs.access(join(dir,'node_modules','@modelcontextprotocol','sdk','package.json'));
  await fs.access(join(dir,'node_modules','ws','package.json'));
}
async function run() {
  if (process.platform!=='win32' || process.arch!=='x64' || !process.env.npm_execpath) {
    throw new Error('请在 Windows x64 下使用 npm run desktop:pack 或 npm run desktop:dist。');
  }
  const dest=await fs.mkdtemp(join(__dirname,'.stage-'));
  try {
    await stage(dest);
    const names=process.argv.includes('--dir') ? ['dir'] : ['nsis','zip'];
    if (names.includes('nsis')) {
      // The unified NSIS toolset normally invokes makensis.cmd on Windows.
      // Passing the quoted OutFile command through cmd can lose the quotes.
      // Let the pinned builder verify/download its toolset, then call the
      // same Windows compiler via its native Bin/makensis.exe entry point.
      const { getMakeNsisPath }=require('app-builder-lib/out/toolsets/windows');
      const compiler=await getMakeNsisPath(nsisVersion);
      if (compiler.path.endsWith('.cmd')) {
        const bundle=dirname(compiler.path);
        const native=join(bundle,'windows');
        await fs.access(join(native,'Bin','makensis.exe'));
        process.env.ELECTRON_BUILDER_NSIS_DIR=native;
        process.env.ELECTRON_BUILDER_NSIS_RESOURCES_DIR ||= bundle;
      }
    }
    await build({
      projectDir:__dirname, targets:Platform.WINDOWS.createTarget(names,Arch.x64),publish:'never',
      config:{
        appId:'io.github.panmianbao.agentrelay',productName:'AgentRelay',directories:{output:'dist'},
        electronDist:dirname(require('electron')),npmRebuild:false,asar:true,
        files:['main.cjs','preload.cjs','service.cjs','clients.cjs','tray.cjs','dispatch/*.cjs','team/*.cjs','ui/*.html','ui/*.css','ui/*.js',
          'assets/icon.png','assets/icon.ico','package.json'],
        afterPack:async ({appOutDir})=>{
          // extraResources normally drops node_modules. The stdio adapters
          // launch as standalone Node processes and need a real module tree.
          const relay=join(appOutDir,'resources','relay');
          await fs.cp(dest,relay,{recursive:true,filter:p=>!p.endsWith('.bin') && !p.endsWith('.package-lock.json')});
          await fs.access(join(relay,'node_modules','ws','index.js'));
          await fs.access(join(relay,'node_modules','@modelcontextprotocol','sdk','dist','esm','client','stdio.js'));
          // electronDist is a local, unpacked Electron distribution.
          await fs.rm(join(appOutDir,'resources','default_app.asar'),{force:true});
          await fs.rm(join(appOutDir,'version'),{force:true});
        },
        toolsets:{winCodeSign:'1.1.0',nsis:nsisVersion},
        win:{icon:'assets/icon.ico',artifactName:'AgentRelay-'+version+'-win-x64.zip'},
        nsis:{
          include:join(__dirname,'shortcuts.nsh'),
          oneClick:true,perMachine:false,packElevateHelper:false,createDesktopShortcut:true,createStartMenuShortcut:true,
          deleteAppDataOnUninstall:false,runAfterFinish:true,
          artifactName:'AgentRelay-Setup-'+version+'-x64.exe'
        }
      }
    });
    for (const file of names.includes('nsis') ? ['AgentRelay-Setup-'+version+'-x64.exe','AgentRelay-'+version+'-win-x64.zip'] : ['win-unpacked/AgentRelay.exe']) {
      if ((await fs.stat(join(__dirname,'dist',file))).size<1024*1024) throw new Error('构建文件不完整 '+file);
    }
  } finally {
    await fs.rm(dest,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
