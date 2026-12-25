// 画面上的浮层（待机画面、歌名、下一首、二维码、提示、窗口按钮），待机页和 YouTube 播放页共用。
// 放在 shadow DOM 里，和 YouTube 自己的样式互不影响。
function createKtvOverlay() {
  const host = document.createElement('div');
  host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important;';
  const root = host.attachShadow({ mode: 'closed' });
  const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
  const ids = {};
  const n = (id, tag, cls = '', ...kids) => (ids[id] = h(tag, { id, className: cls }, ...kids));
  root.append(
    h('style', { textContent: CSS_TEXT }),
    n('catcher', 'div'),
    n('idle', 'section', 'screen hidden', h('h1', { textContent: 'LAN KTV' }), n('idleQr', 'img', 'qr big'),
      h('p', { className: 'hint', textContent: '手机连同一个 Wi-Fi，扫码点歌' }), n('idleUrl', 'p', 'url'), n('idleQueue', 'ol'),
      n('resume', 'p', 'resume hidden', '上次的歌单已恢复 · 在手机上按 ▶ 继续')),
    n('transition', 'section', 'screen hidden', h('p', { className: 'label', textContent: '下一首' }), n('trTitle', 'h2'), n('trBy', 'p')),
    h('div', { id: 'overlay' }, n('now', 'div', 'pill hidden'), n('ticker', 'div', 'hidden', n('tickerText', 'span')),
      n('cornerQr', 'div', 'hidden', n('smallQr', 'img', 'qr'), h('span', { textContent: '扫码点歌' })),
      n('stalled', 'div', 'banner hidden', '网络连接中断，正在重试…'), n('paused', 'div', 'banner hidden', '已暂停'),
      n('ad', 'div', 'pill hidden', '广告中，马上开始…'), n('toasts', 'div')),
    n('winbar', 'div', 'hidden', n('full', 'button', '', '全屏'), n('min', 'button', '', '最小化'), n('settings', 'button', '', '设置'),
      h('span', { className: 'keys', textContent: 'F2 设置 · F11 全屏 · Esc 退出全屏' })),
  );
  const mount = () => { if (!host.isConnected) document.documentElement?.append(host); };
  mount();
  setInterval(mount, 1000);

  const show = (id, on) => ids[id].classList.toggle('hidden', !on);
  const st = { state: null, config: {}, fullscreen: false, home: false, transition: null, guest: 'loading', position: 0, duration: 0, stalled: false };
  let nowTimer = null, nowShown = false, tickerKey = '';

  function render() {
    const s = st.state, playing = !st.home;
    ids.full.textContent = st.fullscreen ? '窗口模式' : '全屏';
    show('idle', st.home && !st.transition);
    show('transition', !!st.transition);
    if (st.transition) {
      ids.trTitle.textContent = st.transition.title;
      ids.trBy.textContent = st.transition.requestedBy ? `点歌：${st.transition.requestedBy}` : '';
    }
    // 广告期间放开鼠标，方便点 YouTube 的「跳过」
    ids.catcher.style.pointerEvents = st.guest === 'ad' && playing ? 'none' : 'auto';
    show('paused', playing && st.guest === 'paused');
    show('ad', playing && st.guest === 'ad');
    show('stalled', playing && st.stalled);
    if (!s) return;
    if (st.config.qr) for (const id of ['idleQr', 'smallQr']) if (ids[id].src !== st.config.qr) ids[id].src = st.config.qr;
    ids.idleUrl.textContent = s.url;
    ids.idleQueue.replaceChildren(...s.queue.slice(0, 5).map((it, i) => h('li', { textContent: `${i + 1}. ${it.title}${it.requestedBy ? ' — ' + it.requestedBy : ''}` })));
    show('resume', s.player.status === 'resume');
    show('cornerQr', playing && s.showQr && st.guest !== 'ad');
    if (playing && st.guest === 'playing' && s.nowPlaying && !nowShown) {
      nowShown = true;
      ids.now.textContent = `♪ ${s.nowPlaying.title}${s.nowPlaying.requestedBy ? ' — ' + s.nowPlaying.requestedBy : ''}`;
      show('now', true);
      nowTimer = setTimeout(() => { nowTimer = null; show('now', false); render(); }, 5000);
    }
    // 顶部滚动显示下一首；结尾前 15 秒变成"马上就是"。歌名提示显示时先让开
    const next = s.queue[0];
    const soon = st.guest !== 'ad' && st.duration > 20 && st.duration - st.position <= 15;
    const on = playing && !!next && !nowTimer && !st.transition;
    show('ticker', on);
    ids.ticker.classList.toggle('soon', on && soon);
    if (on) ticker(next, s.queue.length - 1, soon);
  }

  function ticker(next, more, soon) {
    const key = JSON.stringify([next.queueId, next.title, next.requestedBy, more, soon]);
    if (key === tickerKey) return; // 内容没变就不打断正在滚动的动画
    tickerKey = key;
    const el = ids.tickerText;
    el.replaceChildren(h('b', { textContent: soon ? '马上就是' : '下一首' }), next.title);
    if (next.requestedBy) el.append(h('span', { className: 'by', textContent: `· ${next.requestedBy} 点的` }));
    if (more > 0) el.append(h('span', { className: 'more', textContent: `之后还有 ${more} 首` }));
    // 从右边进、左边出，速度固定（约 12% 屏宽/秒）
    const boxW = ids.ticker.clientWidth || innerWidth * 0.46, textW = el.scrollWidth;
    el.style.setProperty('--from', `${boxW}px`);
    el.style.setProperty('--to', `${-textW}px`);
    el.style.setProperty('--dur', `${((boxW + textW) / (innerWidth * 0.12)).toFixed(1)}s`);
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }

  function toast(text) {
    const el = h('div', { className: 'toast', textContent: text });
    ids.toasts.append(el);
    setTimeout(() => el.remove(), 5200);
  }

  // 窗口按钮：鼠标移动时出现，3 秒不动自动隐藏
  let hideTimer = null;
  const win = (cmd) => chrome.runtime.sendMessage({ type: 'win', cmd }).catch(() => {});
  function poke() {
    show('winbar', true);
    ids.catcher.style.cursor = 'default';
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (ids.winbar.matches(':hover')) return poke(); show('winbar', false); ids.catcher.style.cursor = 'none'; }, 3000);
  }
  let lastXY = '';
  addEventListener('mousemove', (e) => { const k = `${e.screenX},${e.screenY}`; if (lastXY && k !== lastXY) poke(); lastXY = k; }, true);
  ids.full.onclick = () => win('fullscreen');
  ids.min.onclick = () => win('minimize');
  ids.settings.onclick = () => win('settings');
  addEventListener('keydown', (e) => {
    if (e.key === 'F2') win('settings');
    else if (e.key === 'F11') win('fullscreen');
    else if (e.key === 'Escape') win('exit-fullscreen');
    else if (st.home || e.ctrlKey || e.altKey || e.metaKey || e.key === 'F12') return;
    // 其余按键不交给 YouTube（否则空格、方向键会绕过点歌程序控制播放）
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  function update(p) {
    Object.assign(st, p, p.config ? { config: { ...st.config, ...p.config } } : {});
    render();
  }
  return { update, toast, onMessage(m) { if (m.type === 'update') { const { type, ...p } = m; update(p); } else if (m.type === 'toast') toast(m.text); } };
}

const CSS_TEXT = `
* { box-sizing: border-box; margin: 0; padding: 0; }
#catcher, .screen, #overlay, #winbar { color: #fff; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif; }
.hidden { display: none !important; }
#catcher { position: absolute; inset: 0; cursor: none; pointer-events: auto; }
.screen { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 2vh; background: radial-gradient(circle at 50% 30%, #2a0d3d, #050208 70%); pointer-events: none; z-index: 5; }
#idle h1 { font-size: 6vh; letter-spacing: .2em; font-weight: 800;
  background: linear-gradient(90deg, #ff3d7f, #ffb13d); -webkit-background-clip: text; color: transparent; }
.qr { background: #fff; padding: 1vh; border-radius: 1.2vh; }
.qr.big { width: 34vh; height: 34vh; }
.hint { font-size: 3vh; opacity: .9; }
.url { font-size: 2.4vh; opacity: .6; font-family: ui-monospace, Consolas, monospace; }
.resume { font-size: 2.6vh; color: #ffb13d; }
#idleQueue { list-style: none; font-size: 2.2vh; opacity: .75; text-align: center; max-width: 70vw; }
#idleQueue li { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

#transition .label { font-size: 3vh; color: #ffb13d; letter-spacing: .3em; }
#transition h2 { font-size: 6vh; max-width: 85vw; text-align: center; line-height: 1.3; }
#transition p { font-size: 3vh; opacity: .75; }

/* 浮层只占上方 75% */
#overlay { position: absolute; left: 0; right: 0; top: 0; height: 75%; pointer-events: none; z-index: 10; }
.pill { position: absolute; left: 3vw; padding: 1.2vh 2vw; border-radius: 99px; background: rgba(0,0,0,.6);
  backdrop-filter: blur(8px); font-size: 2.8vh; max-width: 70vw; white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; transition: opacity .6s; }
#now { top: 3vh; }
#ticker { position: absolute; top: 3vh; left: 50%; transform: translateX(-50%); width: 46vw; height: 5.6vh;
  overflow: hidden; border-radius: 99px; background: rgba(0,0,0,.55); backdrop-filter: blur(8px);
  border: 2px solid transparent; transition: border-color .4s;
  -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 6%, #000 94%, transparent 100%);
          mask-image: linear-gradient(90deg, transparent 0, #000 6%, #000 94%, transparent 100%); }
#ticker.soon { border-color: #ffb13d; }
#tickerText { position: absolute; top: 0; left: 0; height: 100%; display: flex; align-items: center;
  white-space: nowrap; font-size: 2.8vh; will-change: transform;
  animation: ticker var(--dur, 15s) linear infinite; }
#tickerText b { color: #ffb13d; font-weight: 700; margin-right: .6em; }
#tickerText .by { opacity: .75; margin-left: .6em; }
#tickerText .more { opacity: .6; margin-left: 1.4em; }
@keyframes ticker { from { transform: translateX(var(--from, 46vw)); } to { transform: translateX(var(--to, -100%)); } }
#cornerQr { position: absolute; right: 2vw; top: 3vh; display: flex; flex-direction: column; align-items: center;
  gap: .6vh; font-size: 1.6vh; background: rgba(0,0,0,.5); padding: 1vh; border-radius: 1.2vh; }
#smallQr { width: 14vh; height: 14vh; }
.banner { position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); background: rgba(0,0,0,.75);
  padding: 2vh 4vw; border-radius: 2vh; font-size: 3.6vh; }
#toasts { position: absolute; left: 50%; top: 12vh; transform: translateX(-50%); display: flex; flex-direction: column; gap: 1vh; align-items: center; }
.toast { background: rgba(220, 40, 90, .9); padding: 1.2vh 2.4vw; border-radius: 1vh; font-size: 2.4vh; animation: fade 5s forwards; }
@keyframes fade { 0%, 85% { opacity: 1 } 100% { opacity: 0 } }
#ad { top: 3vh; right: 3vw; left: auto; }

#winbar { pointer-events: auto; position: absolute; top: 2vh; left: 50%; transform: translateX(-50%); z-index: 30; display: flex; gap: 10px;
  align-items: center; padding: 8px 10px; border-radius: 12px; background: rgba(0,0,0,.7); backdrop-filter: blur(8px); }
#winbar button { font: inherit; font-size: 15px; color: #fff; background: rgba(255,255,255,.14); border: 0;
  border-radius: 8px; padding: 8px 16px; cursor: pointer; }
#winbar button:hover { background: rgba(255,255,255,.28); }
#winbar .keys { font-size: 13px; opacity: .6; padding: 0 6px; }
`;
