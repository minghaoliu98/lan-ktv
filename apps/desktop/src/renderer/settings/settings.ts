// 电脑上的设置窗口：用管理员身份连服务器，读写电脑相关设置。
export {};

declare const io: any;

interface Settings {
  ktvKeyword: boolean; pinEnabled: boolean; pin: string;
  ip: string; ipCandidates: { name: string; address: string }[];
  displayId: number | null; displays: { id: number; label: string }[];
  adBlock: boolean; ytLoggedIn: boolean; browser: string;
}
interface Ack { ok: boolean; error?: string }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const token = new URLSearchParams(location.search).get('token') ?? '';
const socket = io({ auth: { role: 'admin', token, nickname: '电脑' } });

let s: Settings | null = null;
let toastTimer: number | null = null;

function toast(text: string) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add('hidden'), 3000);
}

const call = (event: string, payload: unknown = {}): Promise<Ack> =>
  socket.timeout(15000).emitWithAck(event, payload).catch(() => ({ ok: false, error: '连接超时' }));

async function save(p: Partial<Settings>, msg = '已保存') {
  const r = await call('settings:update', p);
  toast(r.ok ? msg : r.error ?? '保存失败');
  await load();
}

function options(sel: HTMLSelectElement, items: { value: string; label: string }[], value: string) {
  sel.innerHTML = '';
  for (const it of items) {
    const o = document.createElement('option');
    o.value = it.value;
    o.textContent = it.label;
    sel.appendChild(o);
  }
  sel.value = value;
}

function render() {
  if (!s) return;
  $('main').classList.remove('hidden');

  options($('display') as HTMLSelectElement,
    s.displays.map((d) => ({ value: String(d.id), label: d.label })),
    String(s.displayId ?? s.displays.find((d) => d.label.includes('主屏'))?.id ?? ''));

  const ips = s.ipCandidates.length ? s.ipCandidates : [{ name: '当前', address: s.ip }];
  options($('ip') as HTMLSelectElement, ips.map((c) => ({ value: c.address, label: `${c.address}（${c.name}）` })), s.ip);

  $('pin-on').classList.toggle('on', s.pinEnabled);
  $('pin-row').classList.toggle('hidden', !s.pinEnabled);
  if (document.activeElement !== $('pin')) ($('pin') as HTMLInputElement).value = s.pin;
  $('ktv').classList.toggle('on', s.ktvKeyword);

  $('yt-status').textContent = s.ytLoggedIn
    ? `已在 KTV 专用的 ${s.browser} 里登录。要退出或换账号，点右边打开 YouTube 操作`
    : `未登录（也能播放；登录后 Premium 无广告、可播年龄限制视频）`;
  $('yt-btn').textContent = s.ytLoggedIn ? '打开 YouTube' : '登录';
  $('yt-btn').classList.toggle('red', !s.ytLoggedIn);
  $('adblock').classList.toggle('on', s.adBlock);
}

async function load() {
  const v = await socket.timeout(8000).emitWithAck('settings:get', {}).catch(() => null);
  if (!v || v.ok === false) return;
  s = v;
  render();
}

// ---------------- 事件 ----------------
$('display').addEventListener('change', (e) => save({ displayId: Number((e.target as HTMLSelectElement).value) }));
$('ip').addEventListener('change', (e) => save({ ip: (e.target as HTMLSelectElement).value }));
$('pin-on').addEventListener('click', () => s && save({ pinEnabled: !s.pinEnabled }));
$('pin-save').addEventListener('click', () => {
  const pin = ($('pin') as HTMLInputElement).value.trim();
  if (!/^\d{4}$/.test(pin)) return toast('PIN 必须是 4 位数字');
  save({ pin });
});
$('ktv').addEventListener('click', () => s && save({ ktvKeyword: !s.ktvKeyword }));
$('adblock').addEventListener('click', () => s && save({ adBlock: !s.adBlock }, s.adBlock ? '已关闭自动跳过广告' : '已开启自动跳过广告'));
$('yt-btn').addEventListener('click', async () => {
  if (!s) return;
  const r = await call('yt:account', {});
  if (!r.ok) toast(r.error ?? '操作失败');
  else toast('已打开 YouTube 窗口，用完关掉它就行');
});
$('ytdlp').addEventListener('click', async () => {
  const btn = $('ytdlp') as HTMLButtonElement;
  btn.disabled = true; btn.textContent = '更新中…';
  const r = await socket.timeout(120000).emitWithAck('ytdlp:update', {}).catch(() => ({ ok: false, error: '超时' }));
  btn.disabled = false; btn.textContent = '更新';
  toast(r.ok ? `yt-dlp：${r.error || '已是最新'}` : `更新失败：${r.error}`);
});

socket.on('connect', () => { $('conn').textContent = ''; load(); });
socket.on('disconnect', () => { $('conn').textContent = '与程序断开，正在重连…'; });
socket.on('settings', load);
