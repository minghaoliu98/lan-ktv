import express from 'express';
import QRCode from 'qrcode';
import http from 'node:http';
import { Server as IOServer, type Socket } from 'socket.io';
import type { Db } from './services/db';
import type { KtvCore, PlayerEvent } from './services/ktv';
import type { SearchService } from './services/search';
import { isLoopback } from './services/net';
import { EV } from './shared/events';
import type { Ack, AddResult, AudioMode, PlayerCmd, SettingsView, Video } from './shared/types';
import { parseYouTubeId } from './shared/youtube';

export interface AudioReport {
  available: boolean;
  outputs: { id: string; label: string }[];
  defaultIsVirtual: boolean;
  mono: boolean;
  latencyMs: number | null;
  error: string | null;
}

export interface ServerDeps {
  core: KtvCore;
  db: Db;
  search: SearchService;
  internalToken: string;               // 播放器/音频窗口的身份令牌
  mobileDir: string;                   // 手机端构建产物
  rendererDir: string;                 // player/ audio/ 页面
  getSettings: () => SettingsView;
  updateSettings: (patch: Partial<SettingsView>) => Promise<void> | void;
  onAudioReport: (r: AudioReport) => void;
  onPlayerFrameReady?: () => void;
}

const MOBILE_ROOM = 'mobile';
const PLAYER_ROOM = 'player';
const AUDIO_ROOM = 'audio';

export function createServer(deps: ServerDeps) {
  const { core, db, search } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // ---------- 内部页面：仅本机访问 ----------
  const localOnly: express.RequestHandler = (req, res, next) =>
    isLoopback(req.socket.remoteAddress) ? next() : res.status(403).send('forbidden');
  app.use('/player', localOnly, express.static(`${deps.rendererDir}/player`));
  app.use('/audio', localOnly, (_req, res, next) => {
    // AudioWorklet 模块需要允许跨源加载
    res.setHeader('Access-Control-Allow-Origin', '*');
    next();
  }, express.static(`${deps.rendererDir}/audio`));

  // ---------- API ----------
  const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
    (req, res) => { fn(req, res).catch((e) => res.status(500).json({ error: String(e?.message ?? e) })); };

  app.get('/api/search', wrap(async (req, res) => {
    const q = String(req.query.q ?? '').slice(0, 200);
    const page = Math.max(1, Math.min(10, Number(req.query.page) || 1));
    const ktv = req.query.ktv === undefined ? deps.getSettings().ktvKeyword : req.query.ktv === '1';
    const query = ktv && !/karaoke|ktv|伴奏|卡拉/i.test(q) ? `${q} karaoke` : q;
    const r = await search.search(query, page);
    // 黑名单视频标记为不可播放并排在最后
    const items = r.items.map((v) => db.mark(v)).sort((a, b) => Number(b.playable) - Number(a.playable));
    res.json({ query, items, hasMore: r.hasMore });
  }));

  app.get('/api/suggest', wrap(async (req, res) => {
    res.json(await search.suggest(String(req.query.q ?? '').slice(0, 100)));
  }));

  app.get('/api/video/:id', wrap(async (req, res) => {
    const id = parseYouTubeId(`youtu.be/${req.params.id}`);
    if (!id) return res.status(400).json({ error: '无效的 videoId' });
    const { video, embeddable } = await search.video(id);
    if (!embeddable) db.blacklist(id, 150);
    res.json(db.mark(video));
  }));

  // 二维码（播放器窗口显示）：内容为当前手机入口地址
  app.get('/qr.svg', wrap(async (_req, res) => {
    const url = core.url || 'http://127.0.0.1';
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    res.setHeader('Cache-Control', 'no-store');
    res.type('image/svg+xml').send(svg);
  }));

  app.get('/api/history', (_req, res) => { res.json(db.history()); });
  app.get('/api/favorites', (_req, res) => { res.json(db.favorites()); });
  app.get('/api/top', (_req, res) => { res.json(db.top()); });

  // ---------- 手机端 SPA ----------
  app.use(express.static(deps.mobileDir, { index: 'index.html', maxAge: '1h' }));
  app.get(/^\/(?!api|socket\.io|player|audio|qr\.svg).*/, (_req, res) => res.sendFile(`${deps.mobileDir}/index.html`));

  // ---------- Socket.IO ----------
  const server = http.createServer(app);
  const io = new IOServer(server, { cors: { origin: false }, pingInterval: 10_000, pingTimeout: 8_000 });

  const canWrite = (s: Socket) => !deps.getSettings().pinEnabled || s.data.pinOk === true;
  const guard = (s: Socket, ack?: (a: any) => void): boolean => {
    if (canWrite(s)) return true;
    s.emit(EV.AUTH, { needPin: true });
    ack?.({ ok: false, error: '需要输入房间 PIN' });
    return false;
  };
  const okAck = (ack: unknown, a: Ack | AddResult) => { if (typeof ack === 'function') ack(a); };

  io.on('connection', (socket) => {
    const auth = socket.handshake.auth ?? {};
    const local = isLoopback(socket.handshake.address);

    // 播放器窗口
    if (auth.role === 'player' && auth.token === deps.internalToken && local) {
      socket.join(PLAYER_ROOM);
      socket.emit(EV.STATE, core.state());
      socket.on(EV.PLAYER_EVENT, (e: PlayerEvent) => {
        if (e?.type === 'ready') deps.onPlayerFrameReady?.();
        core.onPlayerEvent(e);
      });
      return;
    }
    // 音频处理窗口
    if (auth.role === 'audio' && auth.token === deps.internalToken && local) {
      socket.join(AUDIO_ROOM);
      socket.on(EV.AUDIO_REPORT, (r: AudioReport) => deps.onAudioReport(r));
      return;
    }

    // 手机（或本机浏览器）
    socket.join(MOBILE_ROOM);
    socket.data.nickname = String(auth.nickname ?? '').slice(0, 16) || '访客';
    const s = deps.getSettings();
    socket.data.pinOk = !s.pinEnabled || String(auth.pin ?? '') === s.pin;
    socket.emit(EV.AUTH, { needPin: !socket.data.pinOk });
    socket.emit(EV.STATE, core.state());

    socket.on(EV.AUTH, (p: { pin?: string; nickname?: string }, ack) => {
      if (p?.nickname) socket.data.nickname = String(p.nickname).slice(0, 16);
      if (p?.pin !== undefined) {
        const cur = deps.getSettings();
        socket.data.pinOk = !cur.pinEnabled || String(p.pin) === cur.pin;
      }
      okAck(ack, { ok: canWrite(socket) });
    });

    socket.on(EV.QUEUE_ADD, (p: { video: Video; mode?: 'append' | 'next'; force?: boolean; nickname?: string }, ack) => {
      if (!guard(socket, ack)) return;
      if (p?.nickname) socket.data.nickname = String(p.nickname).slice(0, 16);
      const v = p?.video;
      if (!v || !parseYouTubeId(`youtu.be/${v.videoId}`)) return okAck(ack, { ok: false, error: '无效的视频' });
      const video = db.mark(v);
      okAck(ack, core.add(video, socket.data.nickname, p.mode === 'next' ? 'next' : 'append', !!p.force));
    });

    socket.on(EV.QUEUE_REMOVE, (p: { queueId: string }, ack) => {
      if (!guard(socket, ack)) return;
      okAck(ack, { ok: core.remove(String(p?.queueId)) });
    });

    socket.on(EV.QUEUE_MOVE, (p: { queueId: string; toIndex: number }, ack) => {
      if (!guard(socket, ack)) return;
      okAck(ack, { ok: core.move(String(p?.queueId), Number(p?.toIndex)) });
    });

    socket.on(EV.PLAYER_CMD, (p: { cmd: PlayerCmd; value?: number }, ack) => {
      if (!guard(socket, ack)) return;
      const allowed: PlayerCmd[] = ['play', 'pause', 'toggle', 'skip', 'restart', 'volume', 'mute'];
      if (!allowed.includes(p?.cmd)) return okAck(ack, { ok: false, error: '未知指令' });
      core.command(p.cmd, p.value);
      okAck(ack, { ok: true });
    });

    socket.on(EV.AUDIO_MODE, (p: { mode: AudioMode }, ack) => {
      if (!guard(socket, ack)) return;
      if (p?.mode === 'karaoke' && !core.audio.available) return okAck(ack, { ok: false, error: '电脑端未启用人声消除' });
      core.setAudioMode(p?.mode);
      okAck(ack, { ok: true });
    });

    socket.on(EV.UI_QR, (p: { visible: boolean }, ack) => {
      if (!guard(socket, ack)) return;
      core.setShowQr(!!p?.visible);
      okAck(ack, { ok: true });
    });

    socket.on(EV.FAV_TOGGLE, (p: { video: Video }, ack) => {
      if (!p?.video?.videoId) return okAck(ack, { ok: false });
      const fav = db.toggleFavorite(p.video);
      if (typeof ack === 'function') ack({ ok: true, favorite: fav });
    });

    socket.on('ytdlp:update', async (_p: unknown, ack) => {
      if (!guard(socket, ack)) return;
      try { okAck(ack, { ok: true, error: await search.update() }); }
      catch (e: any) { okAck(ack, { ok: false, error: String(e?.message ?? e) }); }
    });

    socket.on(EV.SETTINGS_GET, (_p: unknown, ack) => {
      if (typeof ack !== 'function') return;
      const v = deps.getSettings();
      // 未通过 PIN 的设备看不到 PIN
      ack(canWrite(socket) ? v : { ...v, pin: '' });
    });

    socket.on(EV.SETTINGS_UPDATE, async (p: Partial<SettingsView>, ack) => {
      if (!guard(socket, ack)) return;
      try {
        await deps.updateSettings(p ?? {});
        socket.data.pinOk = true; // 自己改的 PIN 自己有效
        okAck(ack, { ok: true });
        io.to(MOBILE_ROOM).emit(EV.SETTINGS);
      } catch (e: any) {
        okAck(ack, { ok: false, error: String(e?.message ?? e) });
      }
    });
  });

  // ---------- 核心事件 → 广播 ----------
  core.on('state', (st) => io.to(MOBILE_ROOM).to(PLAYER_ROOM).emit(EV.STATE, st));
  core.on('toast', (text: string) => io.to(MOBILE_ROOM).to(PLAYER_ROOM).emit(EV.TOAST, { text }));
  core.on('player:load', (p) => io.to(PLAYER_ROOM).emit(EV.PLAYER_LOAD, p));
  core.on('player:do', (p) => io.to(PLAYER_ROOM).emit(EV.PLAYER_DO, p));
  core.on('player:idle', () => io.to(PLAYER_ROOM).emit(EV.PLAYER_DO, { cmd: 'idle' }));

  const sendAudioConfig = (cfg: Record<string, unknown>) => io.to(AUDIO_ROOM).emit(EV.AUDIO_CONFIG, cfg);
  const toast = (text: string) => io.to(MOBILE_ROOM).to(PLAYER_ROOM).emit(EV.TOAST, { text });

  return { app, server, io, sendAudioConfig, toast };
}
