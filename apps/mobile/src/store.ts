import { reactive } from 'vue';
import { io } from 'socket.io-client';
import { EV } from '@shared/events';
import type { AddResult, AudioMode, KtvState, PlayerCmd, SettingsView, Video } from '@shared/types';

// ---------- 本地存储（隐私模式下可能不可用，失败时退回内存） ----------
const mem = new Map<string, string>();
export const local = {
  get(k: string): string | null {
    try { return localStorage.getItem(k); } catch { return mem.get(k) ?? null; }
  },
  set(k: string, v: string) {
    mem.set(k, v);
    try { localStorage.setItem(k, v); } catch { /* 内存里还有 */ }
  },
};

// 二维码链接里带的 PIN
const urlPin = new URLSearchParams(location.search).get('pin');
if (urlPin) {
  local.set('ktv.pin', urlPin);
  history.replaceState(null, '', location.pathname);
}

export const store = reactive({
  state: null as KtvState | null,
  connected: false,
  needPin: false,
  nickname: local.get('ktv.nickname') ?? '',
  ktvOnly: local.get('ktv.ktvOnly') !== '0',
  toasts: [] as { id: number; text: string }[],
  settingsTick: 0,
});

const socket = io({
  auth: (cb: (a: object) => void) => cb({ nickname: store.nickname, pin: local.get('ktv.pin') ?? '' }),
  reconnectionDelay: 500,
  reconnectionDelayMax: 10_000, // 指数退避，最长 10 秒
});

let fresh = true; // 重连后第一份状态无条件接受（电脑端重启后 version 会从 0 开始）
socket.on('connect', () => { store.connected = true; fresh = true; });
socket.on('disconnect', () => { store.connected = false; });
socket.on(EV.STATE, (s: KtvState) => {
  if (fresh || !store.state || s.version >= store.state.version) store.state = s;
  fresh = false;
});
socket.on(EV.AUTH, (a: { needPin: boolean }) => { store.needPin = a.needPin; });
socket.on(EV.TOAST, (t: { text: string }) => toast(t.text));
socket.on(EV.SETTINGS, () => { store.settingsTick++; });

// 手机锁屏回来时立即重连
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !socket.connected) socket.connect();
});

let toastId = 0;
export function toast(text: string) {
  const id = ++toastId;
  store.toasts.push({ id, text });
  setTimeout(() => { store.toasts = store.toasts.filter((t) => t.id !== id); }, 3000);
}

function call<T = any>(event: string, payload?: unknown): Promise<T> {
  return socket.timeout(8000).emitWithAck(event, payload ?? {}).catch(() => ({ ok: false, error: '连接超时' } as T));
}

// ---------- 动作 ----------
export function setNickname(name: string) {
  store.nickname = name.trim().slice(0, 16);
  local.set('ktv.nickname', store.nickname);
  socket.emit(EV.AUTH, { nickname: store.nickname });
}

export function setKtvOnly(v: boolean) {
  store.ktvOnly = v;
  local.set('ktv.ktvOnly', v ? '1' : '0');
}

export async function submitPin(pin: string): Promise<boolean> {
  local.set('ktv.pin', pin);
  const r = await call<{ ok: boolean }>(EV.AUTH, { pin });
  store.needPin = !r.ok;
  return r.ok;
}

export async function addToQueue(video: Video, mode: 'append' | 'next'): Promise<void> {
  let r = await call<AddResult>(EV.QUEUE_ADD, { video, mode, nickname: store.nickname });
  if (!r.ok && r.duplicateAt) {
    if (!confirm(`《${video.title}》已在队列第 ${r.duplicateAt} 位，仍要再点一次吗？`)) return;
    r = await call<AddResult>(EV.QUEUE_ADD, { video, mode, nickname: store.nickname, force: true });
  }
  if (!r.ok) return toast(r.error ?? '点歌失败');
  if (mode === 'next') toast(r.position === 0 ? `开始播放：${video.title}` : `插歌成功：${video.title}（下一首）`);
  else toast(r.position === 0 ? `开始播放：${video.title}` : `已点：${video.title}，前面还有 ${r.position} 首`);
}

export const removeItem = (queueId: string) => call(EV.QUEUE_REMOVE, { queueId });
export const moveItem = (queueId: string, toIndex: number) => call(EV.QUEUE_MOVE, { queueId, toIndex });
export async function cmd(c: PlayerCmd, value?: number) {
  const r = await call(EV.PLAYER_CMD, { cmd: c, value });
  if (!r.ok && r.error) toast(r.error);
}
export async function setAudioMode(mode: AudioMode) {
  const r = await call(EV.AUDIO_MODE, { mode });
  if (!r.ok && r.error) toast(r.error);
}
export const setShowQr = (visible: boolean) => call(EV.UI_QR, { visible });
export const toggleFav = (video: Video) => call<{ ok: boolean; favorite: boolean }>(EV.FAV_TOGGLE, { video });
export const getSettings = () => call<SettingsView>(EV.SETTINGS_GET);
export async function updateSettings(p: Partial<SettingsView>) {
  const r = await call(EV.SETTINGS_UPDATE, p);
  if (!r.ok) toast(r.error ?? '保存失败');
  if (p.pin) local.set('ktv.pin', p.pin);
  return r.ok as boolean;
}
export const updateYtDlp = () => call<{ ok: boolean; error?: string }>('ytdlp:update');

// ---------- HTTP ----------
export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error ?? `HTTP ${res.status}`);
  return j as T;
}
