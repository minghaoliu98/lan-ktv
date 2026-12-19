// 电脑上的设置窗口：用管理员身份连服务器，读写电脑相关设置。
export {};

declare const io: any;

interface Settings {
  ktvKeyword: boolean; pinEnabled: boolean; pin: string;
  ip: string; ipCandidates: { name: string; address: string }[];
  displayId: number | null; displays: { id: number; label: string }[];
  lowHz: number; highHz: number;
  outputDeviceId: string; outputDevices: { id: string; label: string }[];
  platform: string; adBlock: boolean; ytLoggedIn: boolean;
  vbcable: { bundled: boolean; installed: boolean };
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
    ? '已登录'
    : '未登录（也能播放；登录后 Premium 无广告、可播年龄限制视频）';
  $('yt-btn').textContent = s.ytLoggedIn ? '退出' : '登录';
  $('yt-btn').classList.toggle('red', !s.ytLoggedIn);
  $('adblock').classList.toggle('on', s.adBlock);

  options($('output') as HTMLSelectElement,
    [{ value: '', label: '自动（与系统默认相同的真实设备）' }, ...s.outputDevices.map((d) => ({ value: d.id, label: d.label }))],
    s.outputDeviceId);
  ($('low') as HTMLInputElement).value = String(s.lowHz);
  ($('high') as HTMLInputElement).value = String(s.highHz);
  bandLabel();

  $('vb-row').classList.toggle('hidden', !s.vbcable.bundled);
  $('vb-status').textContent = s.vbcable.installed
    ? '已安装。VB-Audio 出品的捐赠软件（vb-cable.com），觉得好用可以去官网支持作者。'
    : '伴唱（消除人声）需要它。VB-Audio 出品的捐赠软件（vb-cable.com），可免费使用；装完需重启电脑。';
  $('vb-btn').textContent = s.vbcable.installed ? '重新安装' : '安装';
  $('vb-btn').classList.toggle('red', !s.vbcable.installed);

  $('guide').innerHTML = s.platform === 'darwin'
    ? `<p>1. 安装 BlackHole 2ch（免费虚拟声卡），重启 LAN KTV。</p>
       <p>2. 程序会自动把播放器的声音送进 BlackHole，处理后从上面选择的音箱播出。</p>
       <p>3. 若手机遥控页提示"无法送进 BlackHole"，在 系统设置 → 声音 把输出设为 BlackHole 2ch。</p>`
    : `<p>1. 点上面「虚拟声卡 VB-Cable」的「安装」（或自己从 vb-cable.com 下载安装），装完重启电脑后再打开 LAN KTV。</p>
       <p>2. 程序会自动把播放器的声音送进 CABLE Input，处理后从上面选择的音箱播出。</p>
       <p>3. 若手机遥控页提示"无法送进 VB-Cable"，在 设置 → 系统 → 声音 → 音量合成器 里把 LAN KTV 的输出设为 CABLE Input。</p>`;
}

function bandLabel() {
  $('band-label').textContent = `人声频段：${($('low') as HTMLInputElement).value} Hz – ${($('high') as HTMLInputElement).value} Hz`;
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
  if (s.ytLoggedIn && !confirm('确定退出 YouTube 账号？')) return;
  const r = await call('yt:account', { action: s.ytLoggedIn ? 'logout' : 'login' });
  if (!r.ok) toast(r.error ?? '操作失败');
  else if (!s.ytLoggedIn) toast('已打开登录窗口');
  load();
});
$('ytdlp').addEventListener('click', async () => {
  const btn = $('ytdlp') as HTMLButtonElement;
  btn.disabled = true; btn.textContent = '更新中…';
  const r = await socket.timeout(120000).emitWithAck('ytdlp:update', {}).catch(() => ({ ok: false, error: '超时' }));
  btn.disabled = false; btn.textContent = '更新';
  toast(r.ok ? `yt-dlp：${r.error || '已是最新'}` : `更新失败：${r.error}`);
});
$('vb-btn').addEventListener('click', async () => {
  const r = await socket.timeout(60000).emitWithAck('vbcable:install', {}).catch(() => ({ ok: false, error: '超时' }));
  toast(r.ok ? '已打开 VB-Cable 安装程序：点「Install Driver」，装完重启电脑' : r.error ?? '打开失败');
});
$('output').addEventListener('change', (e) => save({ outputDeviceId: (e.target as HTMLSelectElement).value }));
$('low').addEventListener('input', bandLabel);
$('high').addEventListener('input', bandLabel);
$('band-save').addEventListener('click', () => save({
  lowHz: Number(($('low') as HTMLInputElement).value),
  highHz: Number(($('high') as HTMLInputElement).value),
}));

socket.on('connect', () => { $('conn').textContent = ''; load(); });
socket.on('disconnect', () => { $('conn').textContent = '与程序断开，正在重连…'; });
socket.on('settings', load);
