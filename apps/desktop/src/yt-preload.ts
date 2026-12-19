// YouTube 播放页（<webview> 里的 www.youtube.com/watch）的预加载脚本。
// 运行在隔离环境：能操作页面 DOM（<video>、按钮），但碰不到 YouTube 自己的 JS。
// 和播放器页面（宿主）之间：sendToHost('yt', 状态) / on('yt:cmd', 指令)。
import { ipcRenderer, webFrame } from 'electron';

interface Config { adBlock: boolean }

let config: Config = { adBlock: false };
try { config = { ...config, ...(ipcRenderer.sendSync('ktv:yt-config') ?? {}) }; } catch { /* 用默认值 */ }
ipcRenderer.on('ktv:yt-config', (_e, c: Partial<Config>) => { config = { ...config, ...c }; });

// 开关 adBlock = 自动跳过广告（见 skipAd）。
// 注意：不要改写页面的 JSON.parse / Response.json 去删播放数据里的广告字段（adPlacements、playerAds、
// adBreakHeartbeatParams 等）。YouTube 现在的 SABR 视频流会在播放中途依赖这些数据，删掉后
// 播放器会在几十秒后报"出了点问题。请刷新或稍后重试"。

// ---------- 只留全屏视频：隐藏 YouTube 的页面和播放器界面 ----------
webFrame.insertCSS(`
html, body { background: #000 !important; overflow: hidden !important; }
#masthead-container, ytd-masthead, #secondary, #below, #comments, #chat, #guide, tp-yt-app-drawer,
ytd-mini-guide-renderer, ytd-popup-container, tp-yt-iron-overlay-backdrop, ytd-consent-bump-v2-lightbox,
.ytp-chrome-top, .ytp-chrome-bottom, .ytp-gradient-top, .ytp-gradient-bottom, .ytp-pause-overlay,
.ytp-ce-element, .ytp-endscreen-content, .ytp-autonav-endscreen-countdown-overlay, .ytp-paid-content-overlay,
.iv-branding, .branding-img-container, .ytp-spinner, .ytp-contextmenu, .ytp-cards-teaser, .ytp-suggested-action,
.ytp-overlay-top-left, .ytp-overlay-top-right, .ytp-overlay-bottom-right, .ytp-chapter-container,
.ytp-bezel, .ytp-bezel-text-wrapper, .ytp-doubletap-ui-legacy, .ytp-tooltip { display: none !important; }
#movie_player, .html5-video-player {
  position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
  z-index: 2147483646 !important; background: #000 !important;
}
.html5-video-container { width: 100% !important; height: 100% !important; }
#movie_player video.html5-main-video {
  position: absolute !important; left: 0 !important; top: 0 !important;
  width: 100vw !important; height: 100vh !important; object-fit: contain !important;
}
`);

// ---------- 播放控制 ----------
type GuestState = 'loading' | 'ad' | 'playing' | 'paused' | 'buffering' | 'ended';

const pageId = new URL(location.href).searchParams.get('v');
let wantPlaying = true;
let wantVolume: number | null = null; // 0-100，宿主下发前不干预
let wantMuted = false;
let endedSent = false;
let errorSent = false;
let started = false;
let lastSent = '';
let contentDur = 0;     // 正片时长（广告时长不算）
let lastPos = 0;        // 正片最后播放位置，重试时从这里接着放
let lastAdAt = 0;       // 最近一次看到广告的时间
let troubleSince = 0;   // 出错或卡住开始的时间
const RETRY_KEY = `ktv-retry:${pageId}`;
const MAX_RETRIES = 2;

const send = (msg: Record<string, unknown>) => ipcRenderer.sendToHost('yt', msg);
// 调试日志：转发到主进程控制台
let inAd = false;
const dbg = (message: string) => send({ type: 'log', videoId: pageId, message });
function vinfo(): string {
  const v = document.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video') ?? document.querySelector('video');
  if (!v) return 'no-video';
  const b = v.buffered.length ? v.buffered.end(v.buffered.length - 1).toFixed(1) : '-';
  return `t=${v.currentTime.toFixed(1)} buf=${b} dur=${v.duration} rs=${v.readyState} paused=${v.paused} rate=${v.playbackRate} muted=${v.muted} ad=${!!document.getElementById('movie_player')?.classList.contains('ad-showing')} err=${v.error?.code ?? '-'}`;
}
const player = () => document.getElementById('movie_player');
const video = () =>
  (document.querySelector('#movie_player video.html5-main-video') ?? document.querySelector('video')) as HTMLVideoElement | null;
const isAd = () => !!player()?.classList.contains('ad-showing');
const visible = (el: Element | null) => !!el && (el as HTMLElement).offsetParent !== null;

function skipAd(v: HTMLVideoElement) {
  const btn = document.querySelector<HTMLElement>('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern');
  btn?.click();
  v.muted = true;
  if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.2) v.currentTime = v.duration - 0.1;
  v.playbackRate = 16;
}

function playabilityError(): string | null {
  const err = player()?.querySelector('.ytp-error');
  if (visible(err ?? null)) {
    const reason = err?.querySelector('.ytp-error-content-wrap-reason')?.textContent?.trim();
    return reason || '视频无法播放';
  }
  const page = document.querySelector('yt-playability-error-supported-renderers');
  if (visible(page)) return page?.textContent?.trim().split('\n')[0] || '视频无法播放';
  return null;
}

function tick() {
  // YouTube 自动跳到了别的视频（自动播放下一个）：当作这首播完
  const nowId = new URL(location.href).searchParams.get('v');
  if (pageId && nowId !== pageId) {
    if (!endedSent) { endedSent = true; send({ type: 'ended', videoId: pageId }); }
    video()?.pause();
    return;
  }

  const err = playabilityError();
  if (err) {
    // 没开始播就出错（视频不可用、需要登录等）：等 3 秒确认后跳过。
    // 播到一半出错：YouTube 的错误画面不会自己消失，等 3 秒确认不是一闪而过，就从断点重新加载页面。
    if (!troubleSince) {
      troubleSince = Date.now();
      dbg(`page error "${err}" ${vinfo()}`);
      // YouTube 播放器自己的调试信息（含错误码），在页面主环境里读取
      webFrame.executeJavaScript(`(() => { try { const p = document.getElementById('movie_player'); return String(p.getDebugText ? p.getDebugText(true) : 'no getDebugText'); } catch (e) { return 'debug failed: ' + e; } })()`)
        .then((t) => dbg(`yt debug: ${String(t).replace(/\s+/g, ' ').slice(0, 3000)}`)).catch(() => {});
    }
    const waited = Date.now() - troubleSince;
    if (!started) {
      if (waited >= 3000 && !errorSent) { errorSent = true; send({ type: 'error', videoId: pageId, message: err }); }
      return report('loading', null);
    }
    if (waited >= 3000) retryOrFail(err);
    return report('buffering', null);
  }

  const v = video();
  if (!v) return report('loading', null);

  // 播到一半卡住超过 20 秒：从断点重新加载
  if (started && !isAd() && !v.paused && v.readyState < 3) {
    if (!troubleSince) troubleSince = Date.now();
    if (Date.now() - troubleSince >= 20000) retryOrFail('网络卡住');
  } else {
    troubleSince = 0;
  }

  // 偶尔弹出的"视频已暂停，是否继续观看？"
  document.querySelector<HTMLElement>('yt-confirm-dialog-renderer #confirm-button button')?.click();

  const ad = isAd();
  if (ad !== inAd) {
    inAd = ad;
    dbg(ad ? `ad start: t=${v.currentTime.toFixed(1)} dur=${v.duration} skipBtn=${!!document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern')} adBlock=${config.adBlock}`
      : `ad end: t=${v.currentTime.toFixed(1)} dur=${v.duration}`);
  }
  if (ad) {
    lastAdAt = Date.now();
    if (config.adBlock) skipAd(v);
    else v.muted = wantMuted;
    return report('ad', v);
  }

  if (v.playbackRate !== 1) v.playbackRate = 1;
  if (wantVolume !== null && Math.abs(v.volume - wantVolume / 100) > 0.01) v.volume = wantVolume / 100;
  if (v.muted !== wantMuted) v.muted = wantMuted;

  const dur = v.duration;
  // 广告刚结束（包括插在歌曲中间的广告）时 video 可能短暂处于 ended，或 duration 还是广告的：
  // 要求正片播起来过、离开广告超过 1.5 秒，并且确实到了正片结尾
  const atEnd = isFinite(dur) && dur > 0 && v.currentTime >= dur - 0.5
    && (contentDur === 0 || v.currentTime >= contentDur - 3);
  const ended = started && Date.now() - lastAdAt > 1500 && (v.ended || v.paused) && atEnd;
  if (ended) {
    if (!endedSent) { endedSent = true; send({ type: 'ended', videoId: pageId }); }
    return report('ended', v);
  }

  if (wantPlaying && v.paused && v.readyState >= 2) v.play().catch(() => {});
  if (!wantPlaying && !v.paused) v.pause();

  let state: GuestState;
  if (v.paused) state = started ? 'paused' : 'loading';
  else if (v.readyState < 3) state = started ? 'buffering' : 'loading';
  else { state = 'playing'; started = true; }
  if (state === 'playing') {
    if (isFinite(dur) && dur > contentDur) contentDur = dur;
    lastPos = v.currentTime;
    // 重试后稳定播放了 15 秒：清掉重试次数
    if (sessionStorage.getItem(RETRY_KEY) && v.currentTime > retryFrom() + 15) sessionStorage.removeItem(RETRY_KEY);
  }
  report(state, v);
}

function retryFrom(): number {
  return Number(sessionStorage.getItem(RETRY_KEY + ':at') || 0);
}

// 从断点重新加载这首；重试次数用完才告诉宿主"出错了"（宿主会跳到下一首）
function retryOrFail(reason: string) {
  const tries = Number(sessionStorage.getItem(RETRY_KEY) || 0);
  if (tries >= MAX_RETRIES) {
    if (!errorSent) { errorSent = true; send({ type: 'error', videoId: pageId, message: `${reason}（已重试 ${tries} 次）` }); }
    return;
  }
  const at = Math.max(0, Math.floor(lastPos) - 2);
  sessionStorage.setItem(RETRY_KEY, String(tries + 1));
  sessionStorage.setItem(RETRY_KEY + ':at', String(at));
  send({ type: 'retry', videoId: pageId, position: at, message: reason });
  troubleSince = 0;
  location.replace(`https://www.youtube.com/watch?v=${encodeURIComponent(pageId ?? '')}&t=${at}s`);
}

function report(state: GuestState, v: HTMLVideoElement | null) {
  const ad = state === 'ad';
  const msg = {
    type: 'state',
    videoId: pageId,
    state,
    position: v && !ad ? Math.round(v.currentTime || 0) : 0,
    duration: v && !ad && isFinite(v.duration) ? Math.round(v.duration) : 0,
    volume: wantVolume ?? (v ? Math.round(v.volume * 100) : 0),
    muted: wantMuted,
  };
  const key = JSON.stringify(msg);
  if (key === lastSent) return;
  lastSent = key;
  send(msg);
}

ipcRenderer.on('yt:cmd', (_e, c: { cmd: string; value?: number | boolean }) => {
  const v = video();
  switch (c.cmd) {
    case 'init':
      if (typeof (c as any).volume === 'number') wantVolume = (c as any).volume;
      if (typeof (c as any).muted === 'boolean') wantMuted = (c as any).muted;
      break;
    case 'play': wantPlaying = true; if (v && !isAd()) v.play().catch(() => {}); break;
    case 'pause': wantPlaying = false; if (v && !isAd()) v.pause(); break;
    case 'restart':
      wantPlaying = true;
      if (v && !isAd()) { v.currentTime = 0; v.play().catch(() => {}); }
      break;
    case 'volume': wantVolume = Math.max(0, Math.min(100, Number(c.value) || 0)); wantMuted = false; break;
    case 'mute': wantMuted = !wantMuted; break;
  }
  lastSent = '';
  tick();
});

setInterval(tick, 250);
send({ type: 'hello', videoId: pageId });
