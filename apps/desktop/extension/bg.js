// 后台：一头连点歌服务器（Socket.IO，身份是"播放器"），一头指挥 KTV 标签页。
// Service Worker 可能被浏览器重启，所以连接信息都存在 storage.session。
import { io } from './socket.io.esm.min.js';

let conn = null;     // { origin, token, tabId, currentId, volume, muted, placed, fullscreen }
let socket = null;
let state = null;    // 服务器广播的完整状态
let config = {};     // { adBlock, qr, bounds, fullscreen }
let timer = null;

const persist = () => chrome.storage.session.set({ conn });
const emit = (e) => socket?.emit('player:event', e);
const toPage = (m) => { if (conn?.tabId != null) chrome.tabs.sendMessage(conn.tabId, m).catch(() => {}); };
const homeUrl = () => `${conn.origin}/player/?token=${conn.token}`;
const snapshot = () => ({ state, config, fullscreen: !!conn?.fullscreen });

async function navigate(url) {
  try { await chrome.tabs.update(conn.tabId, { url }); } catch { /* 标签页已关：onRemoved 会通知程序退出 */ }
}

function connect() {
  socket?.close();
  socket = io(conn.origin, { transports: ['websocket'], reconnectionDelayMax: 3000, auth: { role: 'player', token: conn.token } });
  socket.on('connect', () => emit({ type: 'ready' }));
  socket.on('state', (s) => {
    state = s;
    if (!conn.currentId) { conn.volume = s.player.volume; conn.muted = s.player.muted; }
    toPage({ type: 'update', state });
  });
  socket.on('player:config', (c) => { config = { ...config, ...c }; toPage({ type: 'update', config }); place(false); });
  socket.on('toast', (t) => toPage({ type: 'toast', text: t.text }));
  socket.on('player:load', ({ item, transition }) => load(item, transition));
  socket.on('player:do', (p) => {
    if (p.cmd === 'idle') idle();
    else if (p.cmd === 'place') { config = { ...config, ...p }; place(true); }
    else if (p.cmd === 'focus') withWindow((w) => chrome.windows.update(w.id, { focused: true, ...(w.state === 'minimized' ? { state: 'normal' } : {}) }));
    else if (p.cmd === 'close') closeAll();
    else command(p);
  });
}

// ---------------- 播放 ----------------
async function load(item, transition) {
  clearTimeout(timer);
  // 重连后服务器会重发当前这首：已经在放就不要重头开始
  const tab = await chrome.tabs.get(conn.tabId).catch(() => null);
  if (!transition && item.videoId === conn.currentId && (tab?.pendingUrl ?? tab?.url)?.includes(`v=${item.videoId}`)) return;
  const go = () => {
    conn.currentId = item.videoId;
    persist();
    navigate(`https://www.youtube.com/watch?v=${encodeURIComponent(item.videoId)}`);
    if (config.fullscreen && conn.placed && !conn.fullscreen) setFullscreen(true); // 被弹窗等打断的全屏，换歌时恢复
  };
  conn.currentId = null; // 旧页面之后发来的消息都不算数
  persist();
  if (transition) { toPage({ type: 'update', transition: item }); timer = setTimeout(go, 3000); } else go();
}

async function idle() {
  clearTimeout(timer);
  conn.currentId = null;
  persist();
  const tab = await chrome.tabs.get(conn.tabId).catch(() => null);
  if (tab && !(tab.pendingUrl ?? tab.url ?? '').startsWith(conn.origin)) navigate(homeUrl());
}

function command(p) {
  if (p.cmd === 'volume') { conn.volume = Number(p.value) || 0; conn.muted = false; persist(); }
  if (p.cmd === 'mute') { conn.muted = !conn.muted; persist(); }
  toPage({ type: 'cmd', cmd: p.cmd, volume: conn.volume, muted: conn.muted });
}

// ---------------- 窗口 ----------------
async function withWindow(fn) {
  try {
    const tab = await chrome.tabs.get(conn.tabId);
    return await fn(await chrome.windows.get(tab.windowId));
  } catch { return undefined; }
}

/** 放到设置里选的屏幕，并恢复全屏/窗口模式。force=false 时每次启动只做一次 */
async function place(force) {
  if (!conn || !config.bounds || (!force && (conn.placed || !conn.visible))) return;
  conn.placed = true;
  persist();
  await withWindow(async (w) => {
    if (w.state !== 'normal') await chrome.windows.update(w.id, { state: 'normal' });
    const { x, y, width, height } = config.bounds;
    await chrome.windows.update(w.id, { left: x, top: y, width, height });
    if (config.fullscreen) await chrome.windows.update(w.id, { state: 'fullscreen' });
  });
  checkFullscreen();
}

async function checkFullscreen() {
  await withWindow((w) => {
    if (w.state === 'minimized' || !conn.placed) return;
    const fs = w.state === 'fullscreen';
    if (fs === !!conn.fullscreen) return;
    conn.fullscreen = fs;
    persist();
    socket?.emit('player:win', { fullscreen: fs });
    toPage({ type: 'update', fullscreen: fs });
  });
}

const setFullscreen = (on) => withWindow((w) => chrome.windows.update(w.id, { state: on ? 'fullscreen' : 'normal' })).then(checkFullscreen);
// 用户自己切换的，记到设置里
function userFullscreen(on) {
  config.fullscreen = on;
  socket?.emit('player:win', { fullscreen: on, user: true });
  setFullscreen(on);
}

async function closeAll() {
  for (const w of await chrome.windows.getAll()) chrome.windows.remove(w.id).catch(() => {});
}

// ---------------- 页面消息 ----------------
const ready = chrome.storage.session.get('conn').then((s) => { if (s.conn && !conn) { conn = s.conn; connect(); } });

async function onMessage(m, sender) {
  await ready;
  const tabId = sender.tab?.id;
  if (m.type === 'connect') {
    // 只认本机的 KTV 待机页
    if (new URL(sender.url).origin !== m.origin) return null;
    if (conn && conn.token === m.token) { conn.tabId = tabId; persist(); if (!socket) connect(); }
    else {
      const old = conn?.tabId;
      conn = { origin: m.origin, token: m.token, tabId, currentId: null, volume: 80, muted: false, placed: false, visible: false, fullscreen: false };
      persist();
      connect();
      if (old != null && old !== tabId) chrome.tabs.remove(old).catch(() => {}); // 上次异常退出留下的窗口
    }
    return snapshot();
  }
  if (!conn) return null;
  if (m.type === 'account') { socket?.emit('player:win', { loggedIn: m.loggedIn }); return null; }
  if (tabId !== conn.tabId) return null;
  if (m.type === 'visible') { conn.visible = true; persist(); place(false); return null; }
  if (m.type === 'win') {
    if (m.cmd === 'settings') socket?.emit('player:win', { cmd: 'settings' });
    if (m.cmd === 'minimize') withWindow((w) => chrome.windows.update(w.id, { state: 'minimized' }));
    if (m.cmd === 'fullscreen') userFullscreen(!conn.fullscreen);
    if (m.cmd === 'exit-fullscreen' && conn.fullscreen) userFullscreen(false);
    return null;
  }
  // 其余来自 YouTube 页面：只有正在放的那首才算
  if (m.videoId !== conn.currentId) return null;
  if (m.type === 'hello') return { ...snapshot(), volume: conn.volume, muted: conn.muted };
  emit(m);
  return null;
}
chrome.runtime.onMessage.addListener((m, sender, reply) => { onMessage(m, sender).then(reply, () => reply(null)); return true; });

chrome.windows.onBoundsChanged.addListener(() => { if (conn) checkFullscreen(); });
chrome.tabs.onRemoved.addListener(async (id) => { await ready; if (conn && id === conn.tabId) socket?.emit('player:win', { closed: true }); });
// 刚装好扩展：刷新已经打开的待机页，让它连上
chrome.runtime.onInstalled.addListener(async () => {
  for (const t of await chrome.tabs.query({ url: 'http://127.0.0.1/*' })) chrome.tabs.reload(t.id);
});
