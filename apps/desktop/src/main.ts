import { app, BrowserWindow, dialog, Menu, screen, session, shell } from 'electron';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { findBrowser, KtvBrowser } from './services/browser';
import { Db } from './services/db';
import { KtvCore } from './services/ktv';
import { findYtDlp, SearchService } from './services/search';
import { lanCandidates, listenWithFallback, pickIp, portRange } from './services/net';
import { createServer } from './server';
import type { SettingsView } from './shared/types';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // 已经有一个在运行（或上一个还没完全退出）：把那个窗口调到前面，自己退出
  console.log('LAN KTV 已经在运行，已切换到正在运行的窗口。如果刚关掉旧窗口，请等几秒再启动。');
  app.quit();
}

interface Saved {
  ktvKeyword: boolean;
  pinEnabled: boolean;
  pin: string;
  ip: string | null;
  port: number | null;
  displayId: number | null;
  adBlock: boolean;
  fullscreen: boolean;
  ytLoggedIn: boolean;
}

const DEFAULTS: Saved = {
  ktvKeyword: true,
  pinEnabled: false,
  pin: String(Math.floor(1000 + Math.random() * 9000)),
  ip: null,
  port: null,
  displayId: null,
  adBlock: false,
  fullscreen: true,
  ytLoggedIn: false,
};

let settingsWin: BrowserWindow | null = null;

app.whenReady().then(async () => {
  if (!gotLock) return;
  Menu.setApplicationMenu(null);

  // 程序自己的窗口只有设置页，不需要任何权限
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  const found = findBrowser();
  if (!found) {
    const r = dialog.showMessageBoxSync({
      type: 'info', title: 'LAN KTV', message: '需要先安装 Google Chrome',
      detail: 'LAN KTV 用 Chrome 播放 YouTube。请从 Google 官网下载安装，再打开 LAN KTV。',
      buttons: ['打开下载页', '退出'], defaultId: 0, cancelId: 1,
    });
    if (r === 0) await shell.openExternal('https://www.google.com/chrome/');
    app.quit();
    return;
  }

  const db = new Db(join(app.getPath('userData'), 'ktv.sqlite'));
  const saved: Saved = { ...DEFAULTS, ...db.getSetting<Partial<Saved>>('app', {}) };
  const save = () => db.setSetting('app', saved);
  save();

  const appRoot = join(__dirname, '..');
  const search = new SearchService(findYtDlp(app.isPackaged ? process.resourcesPath : undefined, appRoot));
  const core = new KtvCore(db);
  const browser = new KtvBrowser(found, process.env.KTV_HOME || join(homedir(), '.lan-ktv'),
    app.isPackaged ? join(process.resourcesPath, 'extension') : join(__dirname, 'extension'),
    process.env.KTV_BROWSER_ARGS?.split('|')); // 环境变量只用于自动测试
  const token = randomBytes(16).toString('hex');

  let port = 0;

  const getSettings = (): SettingsView => ({
    ktvKeyword: saved.ktvKeyword,
    pinEnabled: saved.pinEnabled,
    pin: saved.pin,
    ip: pickIp(saved.ip) ?? '127.0.0.1',
    ipCandidates: lanCandidates(),
    displayId: saved.displayId,
    displays: screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: `屏幕 ${i + 1}：${d.size.width}×${d.size.height}${d.id === screen.getPrimaryDisplay().id ? '（主屏）' : ''}`,
    })),
    adBlock: saved.adBlock,
    ytLoggedIn: saved.ytLoggedIn,
    browser: found.name,
  });

  let qr = '';
  const refreshUrl = async () => {
    const ip = pickIp(saved.ip);
    const pinPart = saved.pinEnabled ? `?pin=${saved.pin}` : '';
    core.setUrl(`http://${ip ?? '127.0.0.1'}:${port}/${pinPart}`);
    qr = await QRCode.toDataURL(core.url, { margin: 1, width: 480 });
    srv.sendPlayerConfig();
    if (!ip) srv.toast('没有找到局域网地址：请确认电脑已连接 Wi-Fi 或网线');
  };

  // ---------- 设置更新 ----------
  const updateSettings = async (p: Partial<SettingsView>) => {
    if (typeof p.ktvKeyword === 'boolean') saved.ktvKeyword = p.ktvKeyword;
    if (typeof p.pinEnabled === 'boolean') saved.pinEnabled = p.pinEnabled;
    if (typeof p.pin === 'string') {
      if (!/^\d{4}$/.test(p.pin)) throw new Error('PIN 必须是 4 位数字');
      saved.pin = p.pin;
    }
    if (typeof p.ip === 'string') saved.ip = p.ip;
    if (p.displayId !== undefined) { saved.displayId = p.displayId; srv.player('place', playerConfig()); }
    if (typeof p.adBlock === 'boolean') saved.adBlock = p.adBlock;
    save();
    await refreshUrl(); // 同时把新设置发给播放器，正在放的这首立刻生效
  };

  const playerConfig = () => ({ adBlock: saved.adBlock, qr, fullscreen: saved.fullscreen, bounds: windowedBounds() });
  let playerConnected = false;
  let closing = false;

  const srv = createServer({
    core, db, search,
    internalToken: token,
    mobileDir: join(__dirname, 'mobile'),
    rendererDir: join(__dirname, 'renderer'),
    getSettings,
    updateSettings,
    openYouTube: () => { browser.open('https://www.youtube.com/', false); },
    openSetup: () => { browser.open(playerUrl(), false); },
    playerInfo: () => ({ browser: found.name, extensionsUrl: found.extensionsUrl, extensionDir: browser.extensionDir }),
    playerConfig,
    onPlayerConnected: (on) => { playerConnected = on; if (on) browser.markInstalled(); },
    onPlayerWin: (e) => {
      if (e.cmd === 'settings') openSettings();
      if (typeof e.fullscreen === 'boolean') {
        // 只记住用户自己切换的；浏览器因为弹窗等原因退出全屏不算
        if (e.user) { saved.fullscreen = e.fullscreen; save(); srv.sendPlayerConfig(); }
        settingsWin?.setAlwaysOnTop(e.fullscreen, 'screen-saver');
      }
      if (typeof e.loggedIn === 'boolean' && e.loggedIn !== saved.ytLoggedIn) { saved.ytLoggedIn = e.loggedIn; save(); srv.io.emit('settings'); }
      if (e.closed) app.quit(); // 播放窗口关了就退出
    },
  });

  // ---------- 电脑上的设置窗口 ----------
  function openSettings() {
    if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
    const d = targetDisplay().workArea;
    const w = Math.min(560, d.width), h = Math.min(820, d.height - 40);
    settingsWin = new BrowserWindow({
      title: 'LAN KTV 设置',
      width: w, height: h, minWidth: 420, minHeight: 400,
      x: d.x + Math.round((d.width - w) / 2), y: d.y + Math.round((d.height - h) / 2),
      backgroundColor: '#14101a',
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    // 播放画面全屏时也要浮在上面
    settingsWin.setAlwaysOnTop(saved.fullscreen, 'screen-saver');
    settingsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    settingsWin.on('closed', () => { settingsWin = null; });
    settingsWin.loadURL(`http://127.0.0.1:${port}/settings/?token=${token}`);
  }

  try {
    port = await listenWithFallback(srv.server, portRange(saved.port));
  } catch (e: any) {
    dialog.showErrorBox('LAN KTV 无法启动', `${e.message}\n请关闭占用端口的程序后重试。`);
    app.quit();
    return;
  }
  await refreshUrl();

  // ---------- 窗口 ----------
  function targetDisplay() {
    const all = screen.getAllDisplays();
    return all.find((d) => d.id === saved.displayId) ?? screen.getPrimaryDisplay();
  }

  // 窗口模式：目标屏幕工作区的 70%，16:9，居中
  function windowedBounds() {
    const a = targetDisplay().workArea;
    let w = Math.round(a.width * 0.7), h = Math.round(w * 9 / 16);
    if (h > a.height * 0.85) { h = Math.round(a.height * 0.85); w = Math.round(h * 16 / 9); }
    return { x: a.x + Math.round((a.width - w) / 2), y: a.y + Math.round((a.height - h) / 2), width: w, height: h };
  }

  // ---------- 播放窗口：KTV 专用浏览器 ----------
  function playerUrl() { return `http://127.0.0.1:${port}/player/?token=${token}`; }

  // 第一次要装扩展，用普通窗口；装好以后用没有地址栏的窗口
  let child: ChildProcess;
  let quickExits = 0;
  function launchPlayer() {
    const openedAt = Date.now();
    const c = child = browser.open(playerUrl(), browser.extensionInstalled);
    c.on('error', (e) => {
      dialog.showErrorBox('LAN KTV 无法启动', `打不开 ${found!.name}：${e.message}`);
      app.quit();
    });
    c.on('exit', (code) => {
      const quick = Date.now() - openedAt < 5000;
      console.log(`[browser] exit ${code} connected=${playerConnected} quick=${quick}`);
      // 刚打开就结束，有两种情况：交接给了已经开着的专用浏览器（等扩展连上就行），或者浏览器自己退出了（再开一次）
      setTimeout(() => {
        if (closing || playerConnected || c !== child) return;
        if (!quick) { app.quit(); return; }
        if (++quickExits < 3) { launchPlayer(); return; }
        dialog.showErrorBox('LAN KTV 无法启动', `${found!.name} 一打开就退出了。请关掉所有 LAN KTV 窗口再试一次，还不行就重启电脑。`);
        app.quit();
      }, quick ? 3000 : 1000);
    });
  }
  launchPlayer();

  screen.on('display-removed', () => srv.player('place', playerConfig()));
  screen.on('display-added', () => srv.io.emit('settings'));
  // 又双击了一次图标：有窗口就调到前面，没有就重新打开；正在退出的话，退出后自动再启动
  let relaunch = false;
  app.on('second-instance', () => {
    if (closing) relaunch = true;
    else if (playerConnected) srv.player('focus');
    else if (child.exitCode !== null) launchPlayer();
  });

  // 退出时先让浏览器自己关窗口（这样登录状态能正常保存），最多等 3 秒
  app.on('before-quit', (e) => {
    if (closing) return;
    closing = true;
    e.preventDefault();
    srv.player('close');
    const done = () => { try { db.close(); } catch { /* ignore */ } if (relaunch) app.relaunch(); app.exit(0); };
    if (child.exitCode !== null) setTimeout(done, 300);
    else { child.once('exit', done); setTimeout(done, 3000); }
  });
});

// 关掉设置窗口不退出：程序跟着播放窗口走
app.on('window-all-closed', () => {});

