// KTV 待机页：把服务器地址和本次启动的令牌交给后台，然后显示待机画面
const token = new URLSearchParams(location.search).get('token');
if (token) {
  document.documentElement.dataset.ktvExt = '1';
  const ov = createKtvOverlay();
  ov.update({ home: true });
  chrome.runtime.onMessage.addListener((m) => ov.onMessage(m));
  chrome.runtime.sendMessage({ type: 'connect', origin: location.origin, token }).then((s) => s && ov.update(s)).catch(() => {});
  // 第一次装扩展时这个标签页还在后台：等用户切回来再摆放窗口 / 全屏
  const seen = () => { if (!document.hidden) chrome.runtime.sendMessage({ type: 'visible' }).catch(() => {}); };
  document.addEventListener('visibilitychange', seen);
  seen();
}
