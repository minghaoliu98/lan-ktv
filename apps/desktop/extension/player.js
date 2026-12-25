// YouTube 播放页：控制 <video>、回报状态、显示浮层。只处理 LAN KTV 点的歌，自己逛 YouTube 时什么都不做。
(async () => {
  const pageId = new URL(location.href).searchParams.get('v');
  const init = await chrome.runtime.sendMessage({ type: 'hello', videoId: pageId }).catch(() => null);
  if (!init) return;
  const ov = createKtvOverlay();
  ov.update(init);

  const MAX_RETRIES = 2, KEY = `ktv-retry:${pageId}`;
  let { volume, muted } = init;
  let adBlock = !!init.config?.adBlock, stallSince = 0;
  let want = true, started = false, over = false, trouble = 0, lastPos = 0, contentDur = 0, lastAdAt = 0, inAd = false, lastSent = '';
  const send = (m) => chrome.runtime.sendMessage({ videoId: pageId, ...m }).catch(() => {});
  const player = () => document.getElementById('movie_player');
  const video = () => document.querySelector('#movie_player video.html5-main-video');
  const isAd = () => !!player()?.classList.contains('ad-showing');
  const info = () => { const v = video(); return v ? `t=${v.currentTime.toFixed(1)} buf=${v.buffered.length ? v.buffered.end(v.buffered.length - 1).toFixed(1) : '-'} dur=${v.duration} rs=${v.readyState} paused=${v.paused} ad=${isAd()}` : 'no-video'; };

  const css = document.createElement('style');
  css.textContent = `
html, body { background: #000 !important; overflow: hidden !important; }
#masthead-container, ytd-masthead, #secondary, #below, #comments, #chat, #guide, tp-yt-app-drawer, ytd-mini-guide-renderer,
.ytp-chrome-top, .ytp-chrome-bottom, .ytp-gradient-top, .ytp-gradient-bottom, .ytp-pause-overlay, .ytp-ce-element,
.ytp-endscreen-content, .ytp-cards-teaser { display: none !important; }
#movie_player { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483646 !important; background: #000 !important; }
#movie_player .html5-video-container { width: 100% !important; height: 100% !important; }
#movie_player video.html5-main-video { position: absolute !important; left: 0 !important; top: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; }`;
  document.documentElement.appendChild(css);

  // guest：给浮层看的状态；status：给服务器看的状态（广告期间算加载中）
  function report(guest) {
    const v = video(), ok = v && !isAd();
    if (guest === 'buffering') stallSince ||= Date.now(); else stallSince = 0;
    const stalled = !!stallSince && Date.now() - stallSince > 15000;
    const status = stalled ? 'stalled' : guest === 'ad' ? 'loading' : guest;
    const m = { type: 'status', status, position: ok ? Math.round(v.currentTime) : 0, duration: ok && isFinite(v.duration) ? Math.round(v.duration) : 0, volume, muted };
    const k = JSON.stringify(m);
    const ok2 = k + guest;
    if (ok2 !== lastSent) { lastSent = ok2; send(m); ov.update({ guest, stalled, position: m.position, duration: m.duration }); }
  }

  // 自动跳过广告（设置里打开才用）：能跳过的点「跳过」，不能跳过的静音并快进
  function skipAd(v) {
    document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern')?.click();
    v.muted = true;
    if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.2) v.currentTime = v.duration - 0.1;
    v.playbackRate = 16;
  }

  function playabilityError() {
    const shown = (e) => !!e && e.offsetParent !== null;
    const el = player()?.querySelector('.ytp-error');
    if (shown(el)) return el.querySelector('.ytp-error-content-wrap-reason')?.textContent?.trim() || '视频无法播放';
    const page = document.querySelector('yt-playability-error-supported-renderers');
    return shown(page) ? page.textContent.trim().split('\n')[0] || '视频无法播放' : null;
  }

  function fail(reason) {
    if (over) return;
    const n = Number(sessionStorage.getItem(KEY) || 0);
    over = true;
    if (!started || n >= MAX_RETRIES) { sessionStorage.removeItem(KEY); return send({ type: 'error', code: 0, message: reason }); }
    const at = Math.max(0, Math.floor(lastPos) - 2);
    sessionStorage.setItem(KEY, String(n + 1));
    send({ type: 'log', message: `retry at ${at}s: ${reason}` });
    ov.toast(`播放中断（${reason}），正在重新加载…`);
    location.replace(`https://www.youtube.com/watch?v=${encodeURIComponent(pageId)}&t=${at}s`);
  }

  function tick() {
    if (over) return;
    const end = () => { over = true; sessionStorage.removeItem(KEY); send({ type: 'ended' }); };
    if (new URL(location.href).searchParams.get('v') !== pageId) { video()?.pause(); return end(); } // YouTube 自动播了下一个
    const err = playabilityError();
    const v = video();
    const stuck = started && v && !isAd() && !v.paused && v.readyState < 3;
    if (err || stuck) {
      if (!trouble) { trouble = Date.now(); send({ type: 'log', message: `${err ? `page error "${err}"` : 'stuck'} lastPos=${lastPos.toFixed(1)} ${info()}` }); }
      if (Date.now() - trouble > (err ? 3000 : 20000)) return fail(err || '网络卡住');
      return report(started ? 'buffering' : 'loading');
    }
    trouble = 0;
    if (!v) return report('loading');
    document.querySelector('yt-confirm-dialog-renderer #confirm-button button')?.click(); // "视频已暂停，是否继续观看？"
    const ad = isAd();
    if (ad !== inAd) { inAd = ad; send({ type: 'log', message: `${ad ? 'ad start' : 'ad end'} ${info()}` }); }
    if (Math.abs(v.volume - volume / 100) > 0.01) v.volume = volume / 100;
    if (ad) {
      lastAdAt = Date.now();
      if (adBlock) skipAd(v); else if (v.muted !== muted) v.muted = muted;
      return report('ad');
    }
    if (v.muted !== muted) v.muted = muted;
    if (v.playbackRate !== 1) v.playbackRate = 1;
    const d = v.duration;
    if (started && Date.now() - lastAdAt > 1500 && (v.ended || v.paused) && isFinite(d) && d > 0 && v.currentTime >= Math.max(d, contentDur) - 1) return end();
    if (want && v.paused && v.readyState >= 2) v.play().catch(() => {});
    if (!want && !v.paused) v.pause();
    if (v.paused) return report(started ? 'paused' : 'loading');
    if (v.readyState < 3) return report(started ? 'buffering' : 'loading');
    started = true; lastPos = v.currentTime; if (isFinite(d)) contentDur = Math.max(contentDur, d);
    // 重新加载后稳定播放了 15 秒：清掉重试次数
    const from = Number(new URL(location.href).searchParams.get('t')?.replace('s', '') || 0);
    if (from && v.currentTime > from + 15) sessionStorage.removeItem(KEY);
    report('playing');
  }

  chrome.runtime.onMessage.addListener((m) => {
    ov.onMessage(m);
    if (m.type === 'update' && m.config) adBlock = !!m.config.adBlock;
    if (m.type !== 'cmd') return;
    const v = video();
    volume = m.volume; muted = m.muted;
    if (m.cmd === 'play') want = true;
    if (m.cmd === 'pause') want = false;
    if (m.cmd === 'restart') { want = true; if (v && !isAd()) v.currentTime = 0; }
    lastSent = '';
    tick();
  });
  setInterval(tick, 250);
})();
