'use strict';

// If a client strips ELECTRON_RUN_AS_NODE, the MCP or Hub launch may
// accidentally reach Electron's GUI entry point. Never open a window for it.
function launchIntent(args) {
  if (args.some(arg=>/(?:^|[\\/])(?:(?:mcp|hub)[\\/]server|scripts[\\/]simulate)\.js$/i.test(arg))) return 'worker';
  if (args.some(arg=>['--version','-v','--help','-h'].includes(arg))) return 'probe';
  if (args.includes('--tray')) return 'tray';
  return args.includes('--show-agentrelay') ? 'show' : 'normal';
}

// The tray owns the Hub independently of the panel. A parked instance
// keeps no native dashboard window for another process to bring forward.
class TrayPanel {
  constructor(create, reveal) {
    this.create=create;
    this.reveal=reveal;
    this.parked=false;
    this.started=false;
    this.closing=false;
    this.requested=false;
    this.view=null;
  }
  start(inTray) {
    this.started=true;
    this.parked=inTray && !this.requested;
    if (!this.parked) return this.open();
  }
  open() {
    if (this.closing) return;
    this.requested=true;
    if (!this.started) return;
    this.parked=false;
    if (this.view && !this.view.isDestroyed()) {
      if (this.ready) this.reveal(this.view);
      return;
    }
    const view=this.create();
    this.view=view;
    this.ready=false;
    view.once('ready-to-show',()=>{
      if (this.view!==view || this.closing || view.isDestroyed()) return;
      this.ready=true;
      if (!this.parked) this.reveal(view);
    });
    view.once('closed',()=>{if(this.view===view) this.view=null;});
  }
  secondInstance(data) {
    if (data?.intent==='show') this.open();
  }
  park() {
    if (this.parked || this.closing) return;
    this.parked=true;
    this.requested=false;
    const view=this.view;
    if (!view || view.isDestroyed()) return;
    view.hide();
    // Let the IPC reply finish before removing its sender.
    setImmediate(()=>{
      if (this.parked && this.view===view && !view.isDestroyed()) view.destroy();
    });
  }
}
module.exports={TrayPanel,launchIntent};
