// KTV 专用浏览器打开的第一个页面。扩展装好后待机画面由扩展显示；没装时这里显示安装说明。
export {};

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const connected = () => !!document.documentElement.dataset.ktvExt;

async function showSetup() {
  const res = await fetch(`/player-info${location.search}`);
  if (!res.ok) return;
  const info = await res.json() as { browser: string; extensionsUrl: string; extensionDir: string };
  document.querySelectorAll('.browser').forEach((e) => { e.textContent = info.browser; });
  $('ext-url').textContent = info.extensionsUrl;
  $('ext-dir').textContent = info.extensionDir;
  $('app-note').classList.toggle('hidden', !matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches);
  $('setup').classList.remove('hidden');
  // 装完扩展切回来时刷新，让扩展接管
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !connected()) location.reload(); });
}

$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('ext-dir').textContent ?? '');
  $('copy').textContent = '已复制';
});
$('reopen').addEventListener('click', () => fetch(`/player-setup${location.search}`, { method: 'POST' }));
setTimeout(() => {
  if (connected()) return;
  // 浏览器刚启动时页面可能比扩展先加载好：先自动刷新两次再判断
  const n = Number(sessionStorage.getItem('ktv-reload') ?? 0);
  if (n < 2) { sessionStorage.setItem('ktv-reload', String(n + 1)); location.reload(); } else showSetup();
}, 1000);
