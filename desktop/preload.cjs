const { contextBridge, ipcRenderer } = require('electron');
const invoke = channel => async (...args) => {
  const result = await ipcRenderer.invoke('relay:' + channel, ...args);
  if (!result.ok) throw new Error(result.error);
  return result.data;
};
const receive = channel => fn => {
  if (typeof fn !== 'function') return;
  ipcRenderer.on('relay:' + channel, (_event, value) => fn(value));
};
contextBridge.exposeInMainWorld('relay', {
  progress: invoke('progress'), onProgress:receive('progress'),
  onCloseCheck:receive('closeCheck'), closeCheck:invoke('closeCheck'),
  info: invoke('info'), snapshot: invoke('snapshot'), feed: invoke('feed'), act: invoke('act'), team: invoke('team'),
  config: invoke('config'), pick: invoke('pick'), settings: invoke('settings'),
  archive: invoke('archive'),
  codex: invoke('codex'), copyHint: invoke('copyHint'),
  retry: invoke('retry'), demo: invoke('demo'), experience: invoke('experience'), web: invoke('web'), tray: invoke('tray'),
  onStatus: receive('status'), onChanged: receive('changed'), onNavigate: receive('navigate'),
});
