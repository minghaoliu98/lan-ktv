import Database from 'better-sqlite3';
import type { QueueItem, Video } from '../shared/types';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS queue (
  queue_id     TEXT PRIMARY KEY,
  position     INTEGER NOT NULL,
  video_id     TEXT NOT NULL,
  title        TEXT, channel TEXT, duration INTEGER, thumb TEXT,
  requested_by TEXT, added_at INTEGER
);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id TEXT NOT NULL, title TEXT, channel TEXT, duration INTEGER, thumb TEXT,
  requested_by TEXT, played_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_history_video ON history(video_id);
CREATE TABLE IF NOT EXISTS favorites (
  video_id TEXT PRIMARY KEY, title TEXT, channel TEXT, duration INTEGER, thumb TEXT, added_at INTEGER
);
CREATE TABLE IF NOT EXISTS blacklist (
  video_id TEXT PRIMARY KEY, error_code INTEGER, added_at INTEGER
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
`;

type Row = Record<string, any>;

function rowToVideo(r: Row): Video {
  return { videoId: r.video_id, title: r.title ?? '', channel: r.channel ?? '', duration: r.duration ?? null, thumb: r.thumb ?? '' };
}

export class Db {
  private db: Database.Database;
  private blackSet = new Set<string>();

  constructor(file: string) {
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(SCHEMA);
    // 以前因"禁止嵌入"(101/150) 拉黑的视频，现在用完整 YouTube 页面都能放了
    this.db.exec('DELETE FROM blacklist WHERE error_code IN (101, 150)');
    for (const r of this.db.prepare('SELECT video_id FROM blacklist').all() as Row[]) this.blackSet.add(r.video_id);
  }

  // ---------- 队列 ----------
  /** items[0] 若为当前播放，也一起保存（position 0） */
  saveQueue(items: QueueItem[]): void {
    const del = this.db.prepare('DELETE FROM queue');
    const ins = this.db.prepare(`INSERT INTO queue (queue_id, position, video_id, title, channel, duration, thumb, requested_by, added_at)
      VALUES (@queueId, @position, @videoId, @title, @channel, @duration, @thumb, @requestedBy, @addedAt)`);
    this.db.transaction(() => {
      del.run();
      items.forEach((it, i) => ins.run({ ...it, position: i }));
    })();
  }

  loadQueue(): QueueItem[] {
    return (this.db.prepare('SELECT * FROM queue ORDER BY position').all() as Row[]).map((r) => ({
      ...rowToVideo(r), queueId: r.queue_id, requestedBy: r.requested_by ?? '', addedAt: r.added_at ?? 0,
    }));
  }

  // ---------- 历史 / 收藏 / 常唱 ----------
  addHistory(it: QueueItem): void {
    this.db.prepare(`INSERT INTO history (video_id, title, channel, duration, thumb, requested_by, played_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(it.videoId, it.title, it.channel, it.duration, it.thumb, it.requestedBy, Date.now());
  }

  history(limit = 200): (Video & { requestedBy: string; playedAt: number })[] {
    return (this.db.prepare('SELECT * FROM history ORDER BY played_at DESC LIMIT ?').all(limit) as Row[]).map((r) => ({
      ...this.mark(rowToVideo(r)), requestedBy: r.requested_by ?? '', playedAt: r.played_at,
    }));
  }

  top(limit = 50): (Video & { count: number })[] {
    return (this.db.prepare(`SELECT video_id, title, channel, duration, thumb, COUNT(*) AS cnt
      FROM history GROUP BY video_id ORDER BY cnt DESC, MAX(played_at) DESC LIMIT ?`).all(limit) as Row[]).map((r) => ({
      ...this.mark(rowToVideo(r)), count: r.cnt,
    }));
  }

  favorites(): Video[] {
    return (this.db.prepare('SELECT * FROM favorites ORDER BY added_at DESC').all() as Row[]).map((r) => this.mark(rowToVideo(r)));
  }

  isFavorite(videoId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM favorites WHERE video_id = ?').get(videoId);
  }

  toggleFavorite(v: Video): boolean {
    if (this.isFavorite(v.videoId)) {
      this.db.prepare('DELETE FROM favorites WHERE video_id = ?').run(v.videoId);
      return false;
    }
    this.db.prepare('INSERT INTO favorites (video_id, title, channel, duration, thumb, added_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(v.videoId, v.title, v.channel, v.duration, v.thumb, Date.now());
    return true;
  }

  // ---------- 黑名单 ----------
  blacklist(videoId: string, code: number): void {
    this.blackSet.add(videoId);
    this.db.prepare('INSERT OR REPLACE INTO blacklist (video_id, error_code, added_at) VALUES (?, ?, ?)').run(videoId, code, Date.now());
  }

  isBlacklisted(videoId: string): boolean {
    return this.blackSet.has(videoId);
  }

  mark<T extends Video>(v: T): T {
    return { ...v, playable: !this.blackSet.has(v.videoId) };
  }

  // ---------- 设置 ----------
  getSetting<T>(key: string, fallback: T): T {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
    if (!r) return fallback;
    try { return JSON.parse(r.value) as T; } catch { return fallback; }
  }

  setSetting(key: string, value: unknown): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
  }

  close(): void { this.db.close(); }
}
