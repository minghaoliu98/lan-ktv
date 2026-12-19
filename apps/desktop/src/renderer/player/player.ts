// 播放器窗口：<webview> 里打开完整的 YouTube 播放页 + 浮层。只听服务器指令，状态回报给服务器。
// webview 里的预加载脚本（src/yt-preload.ts）负责操作 <video>，通过 ipc-message 回报状态。
export {};

declare const io: any;

interface Item { queueId: string; videoId: string; title: string; channel: string; requestedBy: string; duration: number | null }
interface State {
  nowPlaying: Item | null; queue: Item[]; showQr: boolean; url: string;
  player: { status: string; volume: number; muted: boolean };
}
type GuestState = 'loading' | 'ad' | 'playing' | 'paused' | 'buffering' | 'ended';
interface GuestMsg {
  type: 'hello' | 'state' | 'ended' | 'error' | 'retry' | 'log';
  videoId: string | null;
  state?: GuestState; position?: number; duration?: number; volume?: number; muted?: boolean; message?: string;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);

const token = new URLSearchParams(location.search).get('token') ?? '';
const socket = io({ auth: { role: 'player', token } });

const YT_PARTITION = 'persist:youtube';

let view: any = null; // Electron <webview>
let currentId: string | null = null;
let current: Item | null = null;
let state: State | null = null;
let guest: GuestState = 'loading';
let position = 0;
let duration = 0;
let volume = 80;
let muted = false;
let bufferingSince = 0;
let stalled = false;
let nowShownFor: string | null = null;
let endedSent: string | null = null;
let transitionTimer: number | null = null;
let lastQrUrl = '';

// ---------------- webview ----------------
function ensureView() {
  if (view) return view;
  view = document.createElement('webview');
  view.id = 'yt';
  view.setAttribute('partition', YT_PARTITION);
  view.setAttribute('src', 'about:blank');
  view.addEventListener('ipc-message', (e: any) => { if (e.channel === 'yt') onGuest(e.args[0] as GuestMsg); });
  // 页面本身打不开（断网等）
  view.addEventListener('did-fail-load', (e: any) => {
    if (!e.isMainFrame || e.errorCode === -3 || !currentId) return; // -3 = 被新的加载取消
    bufferingSince = bufferingSince || Date.now();
    guest = 'buffering';
    report();
  });
  $('yt-holder').appendChild(view);
  return view;
}

function send(cmd: string, extra: Record<string, unknown> = {}) {
  try { view?.send('yt:cmd', { cmd, ...extra }); } catch { /* 页面还没就绪 */ }
}

function onGuest(m: GuestMsg) {
  if (!m || !currentId || m.videoId !== currentId) return;
  if (m.type === 'hello') { send('init', { volume, muted }); return; }
  if (m.type === 'ended') {
    if (endedSent !== currentId) {
      endedSent = currentId;
      socket.emit('player:event', { type: 'ended', videoId: currentId });
    }
    return;
  }
  if (m.type === 'log') {
    socket.emit('player:event', { type: 'log', videoId: currentId, message: m.message ?? '' });
    return;
  }
  if (m.type === 'retry') {
    toast(`播放中断（${m.message ?? ''}），正在从 ${fmt(m.position ?? 0)} 处重新加载…`);
    socket.emit('player:event', { type: 'log', videoId: currentId, message: `retry at ${m.position}s: ${m.message}` });
    guest = 'buffering';
    return;
  }
  if (m.type === 'error') {
    socket.emit('player:event', { type: 'error', code: 0, message: m.message ?? '', videoId: currentId });
    return;
  }
  // state
  const prev = guest;
  guest = m.state ?? 'loading';
  if (guest !== 'ad') { position = m.position ?? position; duration = m.duration ?? duration; }
  if (typeof m.volume === 'number') volume = m.volume;
  if (typeof m.muted === 'boolean') muted = m.muted;

  if (guest === 'buffering') { if (!bufferingSince) bufferingSince = Date.now(); }
  else { bufferingSince = 0; if (stalled) { stalled = false; show('stalled', false); } }

  if (guest === 'playing' && prev !== 'playing' && current && nowShownFor !== current.videoId) {
    nowShownFor = current.videoId;
    $('now').textContent = `♪ ${current.title}${current.requestedBy ? ' — ' + current.requestedBy : ''}`;
    show('now', true);
    setTimeout(() => show('now', false), 5000);
  }
  report();
  renderOverlay();
}

// ---------------- 播放控制 ----------------
async function load(item: Item, transition: boolean) {
  if (transitionTimer) { clearTimeout(transitionTimer); transitionTimer = null; }
  // 断线重连时服务器会重发当前歌：同一首正在放就不要重头开始
  if (!transition && item.videoId === currentId && ['playing', 'paused', 'buffering', 'ad'].includes(guest)) {
    current = item;
    return;
  }
  current = item;
  show('idle', false);
  if (transition) {
    $('tr-title').textContent = item.title;
    $('tr-by').textContent = item.requestedBy ? `点歌：${item.requestedBy}` : '';
    show('transition', true);
    transitionTimer = window.setTimeout(() => { transitionTimer = null; start(item); }, 3000);
  } else {
    start(item);
  }
}

function start(item: Item) {
  show('transition', false);
  currentId = item.videoId;
  endedSent = null;
  nowShownFor = null;
  stalled = false;
  guest = 'loading';
  position = 0;
  duration = item.duration ?? 0;
  ensureView().setAttribute('src', `https://www.youtube.com/watch?v=${encodeURIComponent(item.videoId)}`);
}

function fmt(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function goIdle() {
  if (transitionTimer) { clearTimeout(transitionTimer); transitionTimer = null; }
  currentId = null;
  current = null;
  guest = 'loading';
  view?.setAttribute('src', 'about:blank');
  show('transition', false);
  show('idle', true);
  renderOverlay();
}

function statusName(): string {
  if (!currentId) return 'idle';
  if (stalled) return 'stalled';
  switch (guest) {
    case 'playing': return 'playing';
    case 'paused': return 'paused';
    case 'buffering': return 'buffering';
    default: return 'loading'; // 广告期间也算"加载中"
  }
}

function report() {
  if (!currentId) return;
  socket.emit('player:event', {
    type: 'status', videoId: currentId, status: statusName(),
    position, duration, volume, muted,
  });
}

// ---------------- 浮层 ----------------
function setQr(url: string) {
  if (url === lastQrUrl) return;
  lastQrUrl = url;
  const src = `/qr.svg?u=${encodeURIComponent(url)}`;
  ($('idle-qr') as HTMLImageElement).src = src;
  ($('small-qr') as HTMLImageElement).src = src;
}

function renderOverlay() {
  if (!state) return;
  setQr(state.url);
  $('idle-url').textContent = state.url;
  const q = $('idle-queue');
  q.innerHTML = '';
  state.queue.slice(0, 5).forEach((it, i) => {
    const li = document.createElement('li');
    li.textContent = `${i + 1}. ${it.title}${it.requestedBy ? ' — ' + it.requestedBy : ''}`;
    q.appendChild(li);
  });
  show('resume-hint', state.player.status === 'resume' && !currentId);
  show('corner-qr', !!currentId && state.showQr);
  show('paused', !!currentId && guest === 'paused');
  show('ad', !!currentId && guest === 'ad');

  // 结尾前 15 秒预告下一首
  const next = state.queue[0];
  // 顶部中间滚动显示下一首和点歌人；"刚开始播放"的提示显示时先让开
  const nearEnd = !!currentId && guest !== 'ad' && duration > 20 && duration - position <= 15;
  const showTicker = !!currentId && !!next && $('now').classList.contains('hidden') && $('transition').classList.contains('hidden');
  show('ticker', showTicker);
  $('ticker').classList.toggle('soon', showTicker && nearEnd);
  if (showTicker) setTicker(next, state.queue.length - 1, nearEnd);
}

let tickerKey = '';
function setTicker(next: Item, more: number, soon: boolean) {
  const key = JSON.stringify([next.queueId, next.title, next.requestedBy, more, soon]);
  if (key === tickerKey) return; // 内容没变就不打断正在滚动的动画
  tickerKey = key;
  const el = $('ticker-text');
  el.innerHTML = '';
  const label = document.createElement('b');
  label.textContent = soon ? '马上就是' : '下一首';
  el.appendChild(label);
  el.appendChild(document.createTextNode(next.title));
  if (next.requestedBy) {
    const by = document.createElement('span');
    by.className = 'by';
    by.textContent = `· ${next.requestedBy} 点的`;
    el.appendChild(by);
  }
  if (more > 0) {
    const m = document.createElement('span');
    m.className = 'more';
    m.textContent = `之后还有 ${more} 首`;
    el.appendChild(m);
  }
  // 从右边进、左边出，速度固定（约 12% 屏宽/秒），文字长短不影响速度
  const boxW = $('ticker').clientWidth || window.innerWidth * 0.46;
  const textW = el.scrollWidth;
  const speed = window.innerWidth * 0.12;
  el.style.setProperty('--from', `${boxW}px`);
  el.style.setProperty('--to', `${-textW}px`);
  el.style.setProperty('--dur', `${((boxW + textW) / speed).toFixed(1)}s`);
  el.style.animation = 'none';
  void el.offsetWidth; // 重新开始动画
  el.style.animation = '';
}

function toast(text: string) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 5200);
}

// ---------------- 定时任务 ----------------
setInterval(() => {
  if (currentId && guest === 'buffering' && bufferingSince && Date.now() - bufferingSince > 15_000 && !stalled) {
    stalled = true;
    show('stalled', true);
  }
  report();
  renderOverlay();
}, 1000);

// ---------------- 服务器消息 ----------------
socket.on('connect', () => socket.emit('player:event', { type: 'ready' }));
socket.on('state', (s: State) => {
  state = s;
  if (!currentId) { volume = s.player.volume; muted = s.player.muted; }
  renderOverlay();
});
socket.on('toast', (t: { text: string }) => toast(t.text));
socket.on('player:load', (p: { item: Item; transition: boolean }) => load(p.item, p.transition));
socket.on('player:do', (p: { cmd: string; value?: number }) => {
  if (p.cmd === 'idle') return goIdle();
  if (!currentId) return;
  switch (p.cmd) {
    case 'play': send('play'); break;
    case 'pause': send('pause'); break;
    case 'restart': send('restart'); break;
    case 'volume': volume = Number(p.value) || 0; muted = false; send('volume', { value: volume }); break;
    case 'mute': muted = !muted; send('mute'); break;
  }
  setTimeout(report, 200);
});

// ---------------- 窗口控制 ----------------
declare global {
  interface Window {
    ktvWin?: { toggleFullscreen(): void; minimize(): void; openSettings(): void; onState(cb: (s: { fullscreen: boolean }) => void): void };
  }
}
let hideBarTimer: number | null = null;
function pokeWinbar() {
  show('winbar', true);
  document.body.classList.add('pointer');
  if (hideBarTimer) clearTimeout(hideBarTimer);
  hideBarTimer = window.setTimeout(() => {
    if ($('winbar').matches(':hover')) return pokeWinbar();
    show('winbar', false);
    document.body.classList.remove('pointer');
  }, 3000);
}
if (window.ktvWin) {
  document.addEventListener('mousemove', pokeWinbar);
  $('btn-full').addEventListener('click', () => window.ktvWin?.toggleFullscreen());
  $('btn-min').addEventListener('click', () => window.ktvWin?.minimize());
  $('btn-settings').addEventListener('click', () => window.ktvWin?.openSettings());
  window.ktvWin.onState((s) => { $('btn-full').textContent = s.fullscreen ? '窗口模式' : '全屏'; });
}

ensureView();
show('idle', true);
