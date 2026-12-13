// 播放器窗口：YouTube IFrame Player + 浮层。只听服务器指令，状态回报给服务器。
export {};

declare const io: any;
declare global { interface Window { YT: any; onYouTubeIframeAPIReady: () => void } }

interface Item { queueId: string; videoId: string; title: string; channel: string; requestedBy: string; duration: number | null }
interface State {
  nowPlaying: Item | null; queue: Item[]; showQr: boolean; url: string;
  player: { status: string; volume: number; muted: boolean };
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);

const token = new URLSearchParams(location.search).get('token') ?? '';
const socket = io({ auth: { role: 'player', token } });

let yt: any = null;
let ytReady: Promise<void> | null = null;
let currentId: string | null = null;
let current: Item | null = null;
let state: State | null = null;
let ytState = -1;
let volume = 80;
let bufferingSince = 0;
let stalled = false;
let nowShownFor: string | null = null;
let endedSent: string | null = null;
let transitionTimer: number | null = null;
let lastQrUrl = '';

// ---------------- YouTube API ----------------
function loadApi(): Promise<void> {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  });
  return ytReady;
}

async function ensurePlayer(videoId: string): Promise<boolean> {
  await loadApi();
  if (yt) return false;
  // 自己创建 iframe，才能加 allow="speaker-selection"（供音频路由到虚拟声卡）
  const iframe = document.createElement('iframe');
  iframe.id = 'yt';
  iframe.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture; microphone; speaker-selection';
  const params = new URLSearchParams({
    enablejsapi: '1', autoplay: '1', controls: '0', rel: '0', playsinline: '1',
    iv_load_policy: '3', fs: '0', disablekb: '1', origin: location.origin,
  });
  iframe.src = `https://www.youtube.com/embed/${videoId}?${params}`;
  $('yt-holder').appendChild(iframe);
  await new Promise<void>((resolve) => {
    yt = new window.YT.Player(iframe, {
      events: {
        onReady: () => { yt.setVolume(volume); yt.playVideo(); resolve(); },
        onStateChange: (e: any) => onYtState(e.data),
        onError: (e: any) => onYtError(e.data),
      },
    });
  });
  return true;
}

// ---------------- 播放控制 ----------------
async function load(item: Item, transition: boolean) {
  if (transitionTimer) { clearTimeout(transitionTimer); transitionTimer = null; }
  // 断线重连时服务器会重发当前歌：同一首正在放就不要重头开始
  if (!transition && item.videoId === currentId && (ytState === 1 || ytState === 2 || ytState === 3)) {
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

async function start(item: Item) {
  show('transition', false);
  currentId = item.videoId;
  endedSent = null;
  nowShownFor = null;
  stalled = false;
  const created = await ensurePlayer(item.videoId);
  if (!created) yt.loadVideoById(item.videoId);
}

function goIdle() {
  if (transitionTimer) { clearTimeout(transitionTimer); transitionTimer = null; }
  currentId = null;
  current = null;
  try { yt?.stopVideo(); } catch { /* ignore */ }
  show('transition', false);
  show('idle', true);
  renderOverlay();
}

function onYtState(s: number) {
  ytState = s;
  if (s === 3) { if (!bufferingSince) bufferingSince = Date.now(); }
  else { bufferingSince = 0; if (stalled) { stalled = false; show('stalled', false); } }

  if (s === 1 && current && nowShownFor !== current.videoId) {
    nowShownFor = current.videoId;
    const el = $('now');
    el.textContent = `♪ ${current.title}${current.requestedBy ? ' — ' + current.requestedBy : ''}`;
    show('now', true);
    setTimeout(() => show('now', false), 5000);
  }
  if (s === 0 && currentId && endedSent !== currentId) {
    endedSent = currentId;
    socket.emit('player:event', { type: 'ended', videoId: currentId });
  }
  report();
  renderOverlay();
}

function onYtError(code: number) {
  if (!currentId) return;
  socket.emit('player:event', { type: 'error', code: Number(code), videoId: currentId });
}

function statusName(): string {
  if (!currentId) return 'idle';
  if (stalled) return 'stalled';
  switch (ytState) {
    case 1: return 'playing';
    case 2: return 'paused';
    case 3: return 'buffering';
    default: return 'loading';
  }
}

function report() {
  if (!currentId || !yt?.getCurrentTime) return;
  socket.emit('player:event', {
    type: 'status',
    videoId: currentId,
    status: statusName(),
    position: Math.round(yt.getCurrentTime() || 0),
    duration: Math.round(yt.getDuration() || 0),
    volume: yt.getVolume?.() ?? volume,
    muted: yt.isMuted?.() ?? false,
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
  show('paused', !!currentId && ytState === 2);

  // 结尾前 15 秒预告下一首
  const next = state.queue[0];
  let nearEnd = false;
  if (currentId && yt?.getDuration) {
    const d = yt.getDuration() || 0;
    const t = yt.getCurrentTime() || 0;
    nearEnd = d > 20 && d - t <= 15;
  }
  if (next && nearEnd) {
    $('next').textContent = `下一首：${next.title}${next.requestedBy ? ' — ' + next.requestedBy : ''}`;
    show('next', true);
  } else {
    show('next', false);
  }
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
  if (currentId && ytState === 3 && bufferingSince && Date.now() - bufferingSince > 15_000 && !stalled) {
    stalled = true;
    show('stalled', true);
  }
  report();
  renderOverlay();
}, 1000);

// ---------------- 服务器消息 ----------------
socket.on('connect', () => socket.emit('player:event', { type: 'ready' }));
socket.on('state', (s: State) => { state = s; volume = s.player.volume; renderOverlay(); });
socket.on('toast', (t: { text: string }) => toast(t.text));
socket.on('player:load', (p: { item: Item; transition: boolean }) => load(p.item, p.transition));
socket.on('player:do', (p: { cmd: string; value?: number }) => {
  if (p.cmd === 'idle') return goIdle();
  if (!yt) return;
  switch (p.cmd) {
    case 'play': yt.playVideo(); break;
    case 'pause': yt.pauseVideo(); break;
    case 'restart': yt.seekTo(0, true); yt.playVideo(); break;
    case 'volume': volume = Number(p.value) || 0; yt.setVolume(volume); if (yt.isMuted()) yt.unMute(); break;
    case 'mute': if (yt.isMuted()) yt.unMute(); else yt.mute(); break;
  }
  setTimeout(report, 200);
});

show('idle', true);
loadApi();
