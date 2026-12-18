// 播放器窗口的预加载脚本：给页面提供窗口控制（全屏/窗口模式、最小化、设置）
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('ktvWin', {
  toggleFullscreen: () => ipcRenderer.send('ktv:win', 'fullscreen'),
  minimize: () => ipcRenderer.send('ktv:win', 'minimize'),
  openSettings: () => ipcRenderer.send('ktv:win', 'settings'),
  onState: (cb: (s: { fullscreen: boolean }) => void) => {
    ipcRenderer.on('ktv:win-state', (_e, s) => cb(s));
  },
});
