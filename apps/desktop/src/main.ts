import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, type WebContents } from 'electron';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Db } from './services/db';
import { KtvCore } from './services/ktv';
import { findYtDlp, SearchService } from './services/search';
import { lanCandidates, listenWithFallback, pickIp, portRange } from './services/net';
import { createServer, type AudioReport } from './server';
import { routeYouTubeAudio } from './audio-route';
import { restoreDefault, switchDefaultToCable } from './default-audio';
import type { SettingsView } from './shared/types';

// 播放器需要无手势自动播放；隐藏窗口也要持续处理音频
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-background-timer-throttling');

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
  lowHz: number;
  highHz: number;
  outputDeviceId: string;
  adBlock: boolean;
  fullscreen: boolean;
}

// YouTube 播放页和登录窗口共用的持久会话：登录一次，以后启动都还在
const YT_PARTITION = 'persist:youtube';
// 用普通 Chrome 的标识，否则 Google 登录会提示"此浏览器或应用可能不安全"
function chromeUserAgent(): string {
  const major = process.versions.chrome.split('.')[0];
  const os = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

const DEFAULTS: Saved = {
  ktvKeyword: true,
  pinEnabled: false,
  pin: String(Math.floor(1000 + Math.random() * 9000)),
  ip: null,
  port: null,
  displayId: null,
  lowHz: 200,
  highHz: 5000,
  outputDeviceId: '',
  adBlock: false,
  fullscreen: true,
};

let playerWin: BrowserWindow | null = null;
let audioWin: BrowserWindow | null = null;
let loginWin: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let ytGuest: WebContents | null = null; // 播放器里 <webview> 的 YouTube 页面

// Windows：运行期间把系统默认播放设备切到 CABLE Input，退出时切回原来的设备（见 default-audio.ts）
const audioStateFile = () => join(app.getPath('userData'), 'default-audio.json');
let defaultSwitched = false;

app.whenReady().then(async () => {
  if (!gotLock) return;
  Menu.setApplicationMenu(null);
  const defaultSwitch = switchDefaultToCable(audioStateFile()).then((r) => {
    defaultSwitched = r.switched;
    if (r.error) console.log('[audio] 切换默认播放设备失败：', r.error);
    else if (r.switched) console.log('[audio] 默认播放设备已切到 CABLE Input，退出时切回', r.previous);
    return r;
  });

  // 允许麦克风（实为虚拟声卡输入）与输出设备选择，其余权限拒绝
  const allowed = new Set(['media', 'speaker-selection', 'fullscreen', 'autoplay']);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));

  const ytSession = session.fromPartition(YT_PARTITION);
  ytSession.setUserAgent(chromeUserAgent());
  ytSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  ytSession.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));

  // 是否已登录 YouTube：看会话里有没有登录 cookie
  let ytLoggedIn = false;
  const refreshLogin = async () => {
    const cookies = await ytSession.cookies.get({ domain: 'youtube.com' }).catch(() => []);
    const now = cookies.some((c) => c.name === 'SAPISID' || c.name === '__Secure-3PAPISID' || c.name === 'LOGIN_INFO');
    if (now !== ytLoggedIn) {
      ytLoggedIn = now;
      try { srv.io.emit('settings'); } catch { /* 服务器还没创建 */ }
    }
  };
  let cookieTimer: NodeJS.Timeout | null = null;
  ytSession.cookies.on('changed', () => {
    if (cookieTimer) clearTimeout(cookieTimer);
    cookieTimer = setTimeout(refreshLogin, 500);
  });

  const db = new Db(join(app.getPath('userData'), 'ktv.sqlite'));
  const saved: Saved = { ...DEFAULTS, ...db.getSetting<Partial<Saved>>('app', {}) };
  const save = () => db.setSetting('app', saved);
  save();

  const appRoot = join(__dirname, '..');
  const search = new SearchService(findYtDlp(app.isPackaged ? process.resourcesPath : undefined, appRoot));
  const core = new KtvCore(db);
  const token = randomBytes(16).toString('hex');

  let lastReport: AudioReport | null = null;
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
    lowHz: saved.lowHz,
    highHz: saved.highHz,
    outputDeviceId: saved.outputDeviceId,
    outputDevices: lastReport?.outputs ?? [],
    platform: process.platform,
    adBlock: saved.adBlock,
    ytLoggedIn,
    vbcable: {
      bundled: process.platform === 'win32' && existsSync(vbcableSetup()),
      installed: vbcableInstalled() || !!lastReport?.available,
    },
  });

  // ---------- VB-Cable（伴唱用虚拟声卡，VB-Audio 的捐赠软件，驱动包原样随安装程序分发） ----------
  function vbcableSetup() {
    const dir = app.isPackaged ? join(process.resourcesPath, 'vbcable') : join(appRoot, 'resources', 'vbcable');
    return join(dir, 'VBCABLE_Setup_x64.exe');
  }
  function vbcableInstalled() {
    if (process.platform !== 'win32') return false;
    return existsSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'drivers', 'vbaudio_cable64_win10.sys'));
  }
  // 以管理员身份打开 VB-Cable 安装程序（会弹出 UAC），由用户点「Install Driver」
  function installVbCable(): Promise<void> {
    const exe = vbcableSetup();
    if (process.platform !== 'win32') return Promise.reject(new Error('只有 Windows 需要安装 VB-Cable'));
    if (!existsSync(exe)) return Promise.reject(new Error('没有找到 VB-Cable 安装包'));
    const cmd = `Start-Process -FilePath '${exe.replace(/'/g, "''")}' -Verb RunAs`;
    return new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true }, (err) => {
        if (err) reject(new Error('没有打开安装程序（可能在权限提示里点了「否」）'));
        else resolve();
      });
    });
  }

  const refreshUrl = () => {
    const ip = pickIp(saved.ip);
    const pinPart = saved.pinEnabled ? `?pin=${saved.pin}` : '';
    core.setUrl(`http://${ip ?? '127.0.0.1'}:${port}/${pinPart}`);
    if (!ip) srv.toast('没有找到局域网地址：请确认电脑已连接 Wi-Fi 或网线');
  };

  // ---------- 人声消除：协调音频窗口与播放器路由 ----------
  // 默认设备切到 CABLE 后，处理后的声音仍从原来的默认设备（如 NVIDIA）播出
  let preferLabel = '';
  defaultSwitch.then((r) => {
    preferLabel = r.previous ?? '';
    try { srv.sendAudioConfig(audioConfig()); } catch { /* 服务器还没创建：音频窗口连上后会收到 */ }
  });
  let routeTimer: NodeJS.Timeout | null = null;
  let wasMono = false;
  const audioConfig = () => ({
    mode: core.audio.mode,
    lowHz: saved.lowHz,
    highHz: saved.highHz,
    outputDeviceId: saved.outputDeviceId,
    preferLabel,
    active: core.audio.routed,
  });

  const reroute = () => {
    if (routeTimer) clearTimeout(routeTimer);
    routeTimer = setTimeout(async () => {
      const r = lastReport;
      const enable = !!r?.available;
      const res = await routeYouTubeAudio(ytGuest, enable);
      const routed = enable && (res.ok || !!r?.defaultIsVirtual);
      let message: string | null = null;
      if (!r) message = '音频处理未启动';
      else if (r.error) message = r.error;
      else if (!r.available) message = process.platform === 'darwin'
        ? '未检测到 BlackHole 2ch：安装后重启程序即可启用伴唱'
        : '未检测到 VB-Cable：安装后重启程序即可启用伴唱';
      else if (!routed && res.error !== 'no-frame') message = process.platform === 'darwin'
        ? '无法把播放器声音送进 BlackHole：请在 系统设置→声音 把输出设为 BlackHole 2ch'
        : '无法把播放器声音送进 VB-Cable：请在 设置→声音→应用音量和设备首选项 把 LAN KTV 的输出设为 CABLE Input';
      core.setAudio({ available: enable, routed, message, mono: !!r?.mono, latencyMs: r?.latencyMs ?? null });
      if (!enable && core.audio.mode === 'karaoke') core.setAudioMode('original');
      srv.sendAudioConfig(audioConfig());
    }, 300);
  };

  const onAudioReport = (r: AudioReport) => {
    const prev = lastReport;
    lastReport = r;
    if (r.mono && !wasMono && core.audio.mode === 'karaoke') {
      core.setAudioMode('original');
      srv.toast('该视频为单声道，无法消除人声，已切回原唱');
    }
    wasMono = r.mono;
    // 只有可用性 / 默认设备变化时才需要重新路由
    if (!prev || prev.available !== r.available || prev.defaultIsVirtual !== r.defaultIsVirtual || prev.error !== r.error) reroute();
    else core.setAudio({ mono: r.mono, latencyMs: r.latencyMs });
  };

  core.on('audio:mode', () => srv.sendAudioConfig(audioConfig()));
  core.on('player:status', (s: string) => { if (s === 'playing' && lastReport?.available) reroute(); });

  // ---------- 设置更新 ----------
  const updateSettings = async (p: Partial<SettingsView>) => {
    if (typeof p.ktvKeyword === 'boolean') saved.ktvKeyword = p.ktvKeyword;
    if (typeof p.pinEnabled === 'boolean') saved.pinEnabled = p.pinEnabled;
    if (typeof p.pin === 'string') {
      if (!/^\d{4}$/.test(p.pin)) throw new Error('PIN 必须是 4 位数字');
      saved.pin = p.pin;
    }
    if (typeof p.ip === 'string') saved.ip = p.ip;
    if (p.displayId !== undefined) { saved.displayId = p.displayId; placePlayer(); }
    if (typeof p.lowHz === 'number' || typeof p.highHz === 'number') {
      const lo = Math.round(p.lowHz ?? saved.lowHz);
      const hi = Math.round(p.highHz ?? saved.highHz);
      if (lo < 50 || hi > 12000 || lo >= hi) throw new Error('分频点不合理（50Hz ≤ 低 < 高 ≤ 12kHz）');
      saved.lowHz = lo; saved.highHz = hi;
    }
    if (typeof p.outputDeviceId === 'string') saved.outputDeviceId = p.outputDeviceId;
    if (typeof p.adBlock === 'boolean') {
      saved.adBlock = p.adBlock;
      // 正在放的这首立刻生效
      if (ytGuest && !ytGuest.isDestroyed()) ytGuest.send('ktv:yt-config', { adBlock: saved.adBlock });
    }
    save();
    refreshUrl();
    srv.sendAudioConfig(audioConfig());
  };

  const srv = createServer({
    core, db, search,
    internalToken: token,
    mobileDir: join(__dirname, 'mobile'),
    rendererDir: join(__dirname, 'renderer'),
    getSettings,
    updateSettings,
    onAudioReport,
    onPlayerFrameReady: () => reroute(),
    installVbCable,
    ytAccount: async (action) => {
      if (action === 'login') openYtLogin();
      else {
        await ytSession.clearStorageData();
        await refreshLogin();
        srv.toast('已退出 YouTube 账号');
      }
    },
  });

  // ---------- YouTube 登录窗口（在电脑上用键盘鼠标登录） ----------
  function openYtLogin() {
    if (loginWin && !loginWin.isDestroyed()) { loginWin.show(); loginWin.focus(); return; }
    const d = targetDisplay().workArea;
    const w = Math.min(520, d.width), h = Math.min(760, d.height);
    loginWin = new BrowserWindow({
      title: '登录 YouTube',
      width: w, height: h,
      x: d.x + Math.round((d.width - w) / 2), y: d.y + Math.round((d.height - h) / 2),
      alwaysOnTop: true,
      autoHideMenuBar: true,
      webPreferences: { partition: YT_PARTITION, contextIsolation: true, sandbox: true },
    });
    loginWin.setAlwaysOnTop(true, 'screen-saver');
    // 登录过程中的弹窗都在本窗口里打开
    loginWin.webContents.setWindowOpenHandler(({ url }) => { loginWin?.loadURL(url); return { action: 'deny' }; });
    loginWin.webContents.on('did-navigate', async (_e, url) => {
      if (!/^https:\/\/www\.youtube\.com\//.test(url)) return;
      await refreshLogin();
      if (ytLoggedIn) {
        srv.toast('YouTube 已登录');
        loginWin?.close();
      }
    });
    loginWin.on('closed', () => { loginWin = null; refreshLogin(); });
    const next = 'https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=%2F';
    loginWin.loadURL(`https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=${encodeURIComponent(next)}`);
  }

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
      // 播放器全屏时也要浮在上面
      alwaysOnTop: !!playerWin?.isFullScreen(),
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    settingsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    settingsWin.on('closed', () => { settingsWin = null; });
    settingsWin.loadURL(`${base}/settings/?token=${token}`);
  }

  // YouTube 页面预加载脚本启动时同步读取配置（只回答播放器里的 webview）
  ipcMain.on('ktv:yt-config', (e) => {
    const fromPlayer = !!playerWin && e.sender.hostWebContents === playerWin.webContents;
    e.returnValue = fromPlayer ? { adBlock: saved.adBlock } : {};
  });
  refreshLogin();

  try {
    port = await listenWithFallback(srv.server, portRange(saved.port));
  } catch (e: any) {
    dialog.showErrorBox('LAN KTV 无法启动', `${e.message}\n请关闭占用端口的程序后重试。`);
    app.quit();
    return;
  }
  refreshUrl();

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

  function setFullscreen(on: boolean) {
    if (!playerWin) return;
    saved.fullscreen = on;
    save();
    if (on) {
      if (playerWin.isMinimized()) playerWin.restore();
      playerWin.setBounds(targetDisplay().bounds);
      playerWin.setFullScreen(true);
    } else if (playerWin.isFullScreen()) {
      playerWin.setFullScreen(false); // 退出后在 leave-full-screen 里设置窗口大小
    } else {
      playerWin.setBounds(windowedBounds());
    }
  }

  function placePlayer() {
    if (!playerWin) return;
    if (saved.fullscreen) {
      playerWin.setFullScreen(false);
      setFullscreen(true);
    } else {
      setFullscreen(false);
    }
  }

  const base = `http://127.0.0.1:${port}`;

  playerWin = new BrowserWindow({
    title: 'LAN KTV',
    backgroundColor: '#000000',
    ...(saved.fullscreen ? targetDisplay().bounds : windowedBounds()),
    fullscreen: saved.fullscreen,
    minWidth: 480,
    minHeight: 270,
    autoHideMenuBar: true,
    webPreferences: {
      backgroundThrottling: false, contextIsolation: true, sandbox: true, webviewTag: true,
      preload: join(__dirname, 'player-preload.js'),
    },
  });
  // 播放器页面里只允许一个 YouTube <webview>，并强制加上我们的预加载脚本和安全设置
  playerWin.webContents.on('will-attach-webview', (e, wp, params) => {
    if (params.partition !== YT_PARTITION) { e.preventDefault(); return; }
    delete (wp as any).preloadURL;
    wp.preload = join(__dirname, 'yt-preload.js');
    wp.contextIsolation = true;
    wp.sandbox = true;
    wp.nodeIntegration = false;
    wp.backgroundThrottling = false;
  });
  playerWin.webContents.on('did-attach-webview', (_e, wc) => {
    ytGuest = wc;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    // 只停留在 YouTube / Google 登录相关页面
    wc.on('will-navigate', (ev, url) => {
      if (!/^https:\/\/([a-z0-9-]+\.)*(youtube\.com|google\.com)\//.test(url) && url !== 'about:blank') ev.preventDefault();
    });
    // YouTube 页面加载完成后重新路由音频
    wc.on('did-finish-load', () => reroute());
    wc.on('destroyed', () => { if (ytGuest === wc) ytGuest = null; });
  });
  playerWin.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') setFullscreen(!playerWin?.isFullScreen());
    if (input.key === 'Escape' && playerWin?.isFullScreen()) setFullscreen(false);
    if (input.key === 'F12') playerWin?.webContents.toggleDevTools();
    if (input.key === 'F2') openSettings();
  });
  // 告诉播放器页面当前是否全屏（切换按钮的文字）
  const sendWinState = () => playerWin?.webContents.send('ktv:win-state', { fullscreen: !!playerWin?.isFullScreen() });
  playerWin.on('enter-full-screen', () => { saved.fullscreen = true; save(); sendWinState(); });
  playerWin.on('leave-full-screen', () => {
    saved.fullscreen = false;
    save();
    playerWin?.setBounds(windowedBounds());
    sendWinState();
  });
  playerWin.webContents.on('did-finish-load', sendWinState);
  ipcMain.on('ktv:win', (e, cmd: string) => {
    if (!playerWin || e.sender !== playerWin.webContents) return;
    if (cmd === 'minimize') playerWin.minimize();
    if (cmd === 'settings') openSettings();
    if (cmd === 'fullscreen') setFullscreen(!playerWin.isFullScreen());
  });
  playerWin.on('closed', () => { playerWin = null; app.quit(); });
  playerWin.loadURL(`${base}/player/?token=${token}`);

  audioWin = new BrowserWindow({
    show: false,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true },
  });
  audioWin.loadURL(`${base}/audio/?token=${token}`);
  audioWin.on('closed', () => { audioWin = null; });

  screen.on('display-removed', placePlayer);
  screen.on('display-added', () => srv.io.emit('settings'));

  app.on('second-instance', () => { playerWin?.show(); playerWin?.focus(); });
  app.on('before-quit', () => { try { db.close(); } catch { /* ignore */ } });
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (defaultSwitched) restoreDefault(audioStateFile()); });
