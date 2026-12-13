import { app, BrowserWindow, dialog, Menu, screen, session } from 'electron';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { Db } from './services/db';
import { KtvCore } from './services/ktv';
import { findYtDlp, SearchService } from './services/search';
import { lanCandidates, listenWithFallback, pickIp, portRange } from './services/net';
import { createServer, type AudioReport } from './server';
import { routeYouTubeAudio } from './audio-route';
import type { SettingsView } from './shared/types';

// 播放器需要无手势自动播放；隐藏窗口也要持续处理音频
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-background-timer-throttling');

if (!app.requestSingleInstanceLock()) app.quit();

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
};

let playerWin: BrowserWindow | null = null;
let audioWin: BrowserWindow | null = null;

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);

  // 允许麦克风（实为虚拟声卡输入）与输出设备选择，其余权限拒绝
  const allowed = new Set(['media', 'speaker-selection', 'fullscreen', 'autoplay']);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));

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
  });

  const refreshUrl = () => {
    const ip = pickIp(saved.ip);
    const pinPart = saved.pinEnabled ? `?pin=${saved.pin}` : '';
    core.setUrl(`http://${ip ?? '127.0.0.1'}:${port}/${pinPart}`);
    if (!ip) srv.toast('没有找到局域网地址：请确认电脑已连接 Wi-Fi 或网线');
  };

  // ---------- 人声消除：协调音频窗口与播放器路由 ----------
  let routeTimer: NodeJS.Timeout | null = null;
  let wasMono = false;
  const audioConfig = () => ({
    mode: core.audio.mode,
    lowHz: saved.lowHz,
    highHz: saved.highHz,
    outputDeviceId: saved.outputDeviceId,
    active: core.audio.routed,
  });

  const reroute = () => {
    if (routeTimer) clearTimeout(routeTimer);
    routeTimer = setTimeout(async () => {
      const r = lastReport;
      const enable = !!r?.available;
      const res = await routeYouTubeAudio(playerWin, enable);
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
  });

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

  function placePlayer() {
    if (!playerWin) return;
    const d = targetDisplay();
    playerWin.setFullScreen(false);
    playerWin.setBounds(d.bounds);
    playerWin.setFullScreen(true);
  }

  const base = `http://127.0.0.1:${port}`;

  playerWin = new BrowserWindow({
    title: 'LAN KTV',
    backgroundColor: '#000000',
    ...targetDisplay().bounds,
    fullscreen: true,
    autoHideMenuBar: true,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true },
  });
  playerWin.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') playerWin?.setFullScreen(!playerWin.isFullScreen());
    if (input.key === 'Escape') playerWin?.setFullScreen(false);
    if (input.key === 'F12') playerWin?.webContents.toggleDevTools();
  });
  // YouTube iframe 加载完成后重新路由音频
  playerWin.webContents.on('did-frame-finish-load', (_e, isMain) => { if (!isMain) reroute(); });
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
