'use strict';
const {ipcRenderer,contextBridge}=require('electron');
contextBridge.exposeInMainWorld('progress',{
  use:(action,id)=>ipcRenderer.invoke('mini:use',action,id),
  receive:fn=>ipcRenderer.on('mini:status',(_event,value)=>fn(value))
});
