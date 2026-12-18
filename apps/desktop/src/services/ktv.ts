import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { AddResult, AudioMode, AudioState, KtvState, PlayerCmd, PlayerStatus, QueueItem, Video } from '../shared/types';

/** 持久化接口（Db 实现；测试可传内存实现） */
export interface Store {
  saveQueue(items: QueueItem[]): void;
  loadQueue(): QueueItem[];
  addHistory(it: QueueItem): void;
  blacklist(videoId: string, code: number): void;
}

export interface PlayerEvent {
  type: 'ready' | 'status' | 'ended' | 'error';
  videoId?: string;
  status?: PlayerStatus;
  position?: number;
  duration?: number;
  volume?: number;
  muted?: boolean;
  code?: number;
  message?: string; // YouTube 页面显示的原因（如"此视频不可用"、"需要登录确认年龄"）
}

const HISTORY_MIN_SEC = 30;
const EMBED_ERRORS = new Set([101, 150]);

/**
 * 队列 + 播放状态的唯一真相源。
 * 事件：
 *  'state'        (KtvState)            广播给所有客户端
 *  'toast'        (text)                提示所有手机
 *  'player:load'  ({item, transition})  让播放器加载某首
 *  'player:do'    ({cmd, value})        让播放器执行指令
 *  'player:idle'  ()                    播放器进入待机
 *  'audio:mode'   (mode)                音频模式变化
 */
export class KtvCore extends EventEmitter {
  private queue: QueueItem[] = [];
  private nowPlaying: QueueItem | null = null;
  private version = 0;
  private player: KtvState['player'] = { status: 'idle', position: 0, duration: 0, volume: 80, muted: false };
  private lastPosition = 0;
  audio: AudioState = { available: false, routed: false, mode: 'original', mono: false, latencyMs: null, message: null };
  showQr = true;
  url = '';

  constructor(private store: Store) {
    super();
    // 重启恢复：上次正在播放的歌（position 0）回到队列第一位
    this.queue = store.loadQueue();
    if (this.queue.length) this.player.status = 'resume';
  }

  // ---------------- 读 ----------------
  state(): KtvState {
    return {
      version: this.version,
      nowPlaying: this.nowPlaying,
      queue: this.queue.slice(),
      player: { ...this.player },
      audio: { ...this.audio },
      showQr: this.showQr,
      url: this.url,
    };
  }

  private changed(persist = true): void {
    this.version++;
    if (persist) this.store.saveQueue(this.nowPlaying ? [this.nowPlaying, ...this.queue] : this.queue);
    this.emit('state', this.state());
  }

  // ---------------- 队列操作 ----------------
  add(video: Video, requestedBy: string, mode: 'append' | 'next', force = false): AddResult {
    if (!video?.videoId) return { ok: false, error: '无效的视频' };
    if (video.playable === false) return { ok: false, error: '该视频无法播放' };
    const dupIdx = this.queue.findIndex((q) => q.videoId === video.videoId);
    if (dupIdx >= 0 && !force) return { ok: false, duplicateAt: dupIdx + 1 };

    const item: QueueItem = {
      videoId: video.videoId,
      title: String(video.title ?? '').slice(0, 300),
      channel: String(video.channel ?? '').slice(0, 120),
      duration: typeof video.duration === 'number' ? video.duration : null,
      thumb: String(video.thumb ?? ''),
      queueId: randomUUID(),
      requestedBy: String(requestedBy || '访客').slice(0, 16),
      addedAt: Date.now(),
    };
    if (mode === 'next') this.queue.unshift(item);
    else this.queue.push(item);
    this.changed();
    if (!this.nowPlaying && this.player.status === 'idle') this.playNext(false);
    const idx = this.queue.findIndex((q) => q.queueId === item.queueId);
    // 前面还有几首（含正在播放的）
    return { ok: true, position: idx < 0 ? 0 : idx + (this.nowPlaying ? 1 : 0) };
  }

  remove(queueId: string): boolean {
    const i = this.queue.findIndex((q) => q.queueId === queueId);
    if (i < 0) return false;
    this.queue.splice(i, 1);
    this.changed();
    return true;
  }

  move(queueId: string, toIndex: number): boolean {
    const i = this.queue.findIndex((q) => q.queueId === queueId);
    if (i < 0) return false;
    const to = Math.max(0, Math.min(this.queue.length - 1, Math.floor(toIndex)));
    const [it] = this.queue.splice(i, 1);
    this.queue.splice(to, 0, it);
    this.changed();
    return true;
  }

  // ---------------- 播放流程 ----------------
  private finishCurrent(): void {
    if (this.nowPlaying && this.lastPosition >= HISTORY_MIN_SEC) this.store.addHistory(this.nowPlaying);
    this.lastPosition = 0;
  }

  playNext(transition: boolean): void {
    this.finishCurrent();
    const next = this.queue.shift() ?? null;
    this.nowPlaying = next;
    if (next) {
      this.player = { ...this.player, status: 'loading', position: 0, duration: next.duration ?? 0 };
      this.emit('player:load', { item: next, transition });
    } else {
      this.player = { ...this.player, status: 'idle', position: 0, duration: 0 };
      this.emit('player:idle');
    }
    this.changed();
  }

  command(cmd: PlayerCmd, value?: number): void {
    switch (cmd) {
      case 'play':
        if (!this.nowPlaying) { if (this.queue.length) this.playNext(false); return; }
        this.emit('player:do', { cmd: 'play' });
        return;
      case 'toggle':
        if (!this.nowPlaying) { if (this.queue.length) this.playNext(false); return; }
        this.emit('player:do', { cmd: this.player.status === 'playing' ? 'pause' : 'play' });
        return;
      case 'skip':
        if (this.nowPlaying || this.queue.length) this.playNext(false);
        return;
      case 'volume': {
        const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        this.player.volume = v;
        this.emit('player:do', { cmd: 'volume', value: v });
        this.changed(false);
        return;
      }
      default:
        this.emit('player:do', { cmd });
    }
  }

  /** 来自播放器窗口的事件 */
  onPlayerEvent(e: PlayerEvent): void {
    const cur = this.nowPlaying;
    if (e.type === 'ready') {
      // 播放器窗口（重新）加载：把当前歌重新发过去
      if (cur) this.emit('player:load', { item: cur, transition: false });
      else this.emit('player:idle');
      return;
    }
    if (e.videoId && cur && e.videoId !== cur.videoId) return; // 过期事件

    if (e.type === 'status') {
      if (typeof e.position === 'number') { this.player.position = e.position; this.lastPosition = Math.max(this.lastPosition, e.position); }
      if (typeof e.duration === 'number' && e.duration > 0) {
        this.player.duration = e.duration;
        if (cur && !cur.duration) cur.duration = Math.round(e.duration);
      }
      if (typeof e.volume === 'number') this.player.volume = e.volume;
      if (typeof e.muted === 'boolean') this.player.muted = e.muted;
      const statusChanged = e.status && e.status !== this.player.status;
      if (e.status) this.player.status = e.status;
      this.version++;
      // 位置更新很频繁：只在状态变化时持久化
      this.emit('state', this.state());
      if (statusChanged) this.emit('player:status', this.player.status);
      return;
    }
    if (e.type === 'ended') {
      this.playNext(true);
      return;
    }
    if (e.type === 'error' && cur) {
      const code = e.code ?? 0;
      if (EMBED_ERRORS.has(code)) {
        this.store.blacklist(cur.videoId, code);
        this.emit('toast', `《${cur.title}》无法在外部播放，已跳过`);
      } else if (e.message) {
        this.emit('toast', `《${cur.title}》无法播放：${String(e.message).slice(0, 60)}，已跳过`);
      } else if (code === 100) {
        this.emit('toast', `《${cur.title}》视频不存在或已删除，已跳过`);
      } else {
        this.emit('toast', `《${cur.title}》播放出错（${code}），已跳过`);
      }
      this.lastPosition = 0; // 出错不计入历史
      this.playNext(false);
    }
  }

  // ---------------- 其他 ----------------
  setAudio(patch: Partial<AudioState>): void {
    this.audio = { ...this.audio, ...patch };
    this.changed(false);
  }

  setAudioMode(mode: AudioMode): void {
    if (mode !== 'original' && mode !== 'karaoke') return;
    this.audio.mode = mode;
    this.emit('audio:mode', mode);
    this.changed(false);
  }

  setShowQr(v: boolean): void { this.showQr = !!v; this.changed(false); }
  setUrl(url: string): void { this.url = url; this.changed(false); }
}
