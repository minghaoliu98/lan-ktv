import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Video } from '../shared/types';
import { thumbUrl } from '../shared/youtube';

const PAGE_SIZE = 20;
const TIMEOUT_MS = 10_000;
const CACHE_MS = 10 * 60_000;
const MAX_CONCURRENT = 2;

/** 找 yt-dlp：打包后在 resources/bin，开发时在 apps/desktop/resources/bin，最后退回 PATH */
export function findYtDlp(resourcesPath: string | undefined, appRoot: string): string {
  const exe = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const candidates = [
    resourcesPath ? join(resourcesPath, 'bin', exe) : '',
    join(appRoot, 'resources', 'bin', exe),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return exe; // PATH
}

class Limiter {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try { return await fn(); } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

export class SearchService {
  private cache = new Map<string, { at: number; items: Video[]; fetched: number; exhausted: boolean }>();
  private limiter = new Limiter(MAX_CONCURRENT);

  constructor(public ytDlpPath: string) {}

  private exec(args: string[], timeoutMs = TIMEOUT_MS): Promise<string> {
    return this.limiter.run(() => new Promise<string>((resolve, reject) => {
      // 参数用数组传入，不经过 shell，避免命令注入
      const p = spawn(this.ytDlpPath, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      const timer = setTimeout(() => { p.kill(); reject(new Error('yt-dlp 超时')); }, timeoutMs);
      p.stdout.on('data', (d: Buffer) => out.push(d));
      p.stderr.on('data', (d: Buffer) => err.push(d));
      p.on('error', (e) => { clearTimeout(timer); reject(new Error(`无法启动 yt-dlp：${e.message}（先运行 npm run fetch:ytdlp）`)); });
      p.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
        else reject(new Error(Buffer.concat(err).toString('utf8').trim().split('\n').pop() || `yt-dlp 退出码 ${code}`));
      });
    }));
  }

  /** page 从 1 开始；一次抓 page*20 条后切片，结果缓存 10 分钟 */
  async search(query: string, page: number): Promise<{ items: Video[]; hasMore: boolean }> {
    const q = query.trim();
    if (!q) return { items: [], hasMore: false };
    const need = page * PAGE_SIZE;
    const key = q.toLowerCase();
    let hit = this.cache.get(key);
    if (!hit || Date.now() - hit.at > CACHE_MS || (hit.fetched < need && !hit.exhausted)) {
      const raw = await this.exec([`ytsearch${need}:${q}`, '--flat-playlist', '-J', '--no-warnings', '--ignore-config']);
      const data = JSON.parse(raw);
      const items: Video[] = [];
      const seen = new Set<string>();
      const entries: any[] = data.entries ?? [];
      for (const e of entries) {
        const id: string | undefined = e?.id;
        if (!id || id.length !== 11 || seen.has(id)) continue; // 跳过频道/播放列表
        seen.add(id);
        items.push({
          videoId: id,
          title: e.title ?? '',
          channel: e.channel ?? e.uploader ?? '',
          duration: typeof e.duration === 'number' ? e.duration : null,
          thumb: thumbUrl(id),
        });
      }
      hit = { at: Date.now(), items, fetched: need, exhausted: entries.length < need };
      this.cache.set(key, hit);
    }
    const slice = hit.items.slice((page - 1) * PAGE_SIZE, need);
    return { items: slice, hasMore: !hit.exhausted && need < 200 };
  }

  /** 单个视频：先用 oEmbed（快；401 表示禁止嵌入），失败再用 yt-dlp */
  async video(videoId: string): Promise<{ video: Video; embeddable: boolean }> {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    try {
      const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
      if (res.status === 401 || res.status === 403) {
        return { video: { videoId, title: '（禁止外部播放的视频）', channel: '', duration: null, thumb: thumbUrl(videoId) }, embeddable: false };
      }
      if (res.ok) {
        const j: any = await res.json();
        return { video: { videoId, title: j.title ?? '', channel: j.author_name ?? '', duration: null, thumb: thumbUrl(videoId) }, embeddable: true };
      }
    } catch { /* 退回 yt-dlp */ }
    const raw = await this.exec([url, '-J', '--skip-download', '--no-playlist', '--no-warnings', '--ignore-config']);
    const j = JSON.parse(raw);
    return {
      video: { videoId, title: j.title ?? '', channel: j.channel ?? j.uploader ?? '', duration: j.duration ?? null, thumb: thumbUrl(videoId) },
      embeddable: j.playable_in_embed !== false,
    };
  }

  async suggest(q: string): Promise<string[]> {
    if (!q.trim()) return [];
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch(
        `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&oe=utf-8&q=${encodeURIComponent(q)}`,
        { signal: ctrl.signal },
      );
      clearTimeout(t);
      if (!res.ok) return [];
      const ct = res.headers.get('content-type') ?? '';
      const charset = /charset=([^;]+)/i.exec(ct)?.[1]?.trim() ?? 'utf-8';
      const text = new TextDecoder(charset).decode(await res.arrayBuffer());
      const j = JSON.parse(text);
      return Array.isArray(j?.[1]) ? (j[1] as string[]).slice(0, 8) : [];
    } catch {
      return []; // 联想失败静默
    }
  }

  async update(): Promise<string> {
    const out = await this.exec(['-U'], 120_000);
    this.cache.clear();
    return out.trim().split('\n').pop() ?? '';
  }
}
