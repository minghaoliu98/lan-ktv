// 电脑端与手机端共用的类型定义（手机端通过 @shared 别名引用）

export interface Video {
  videoId: string;
  title: string;
  channel: string;
  duration: number | null; // 秒
  thumb: string;
  playable?: boolean; // false = 在黑名单（无法播放）
}

export interface QueueItem extends Video {
  queueId: string;
  requestedBy: string;
  addedAt: number;
}

export type PlayerStatus = 'idle' | 'resume' | 'loading' | 'playing' | 'paused' | 'buffering' | 'stalled';

export interface KtvState {
  version: number;
  nowPlaying: QueueItem | null;
  queue: QueueItem[];
  player: {
    status: PlayerStatus;
    position: number;
    duration: number;
    volume: number;
    muted: boolean;
  };
  showQr: boolean;
  url: string;
}

export interface SettingsView {
  ktvKeyword: boolean;
  pinEnabled: boolean;
  pin: string;
  ip: string;
  ipCandidates: { name: string; address: string }[];
  displayId: number | null;
  displays: { id: number; label: string }[];
  adBlock: boolean;      // 自动跳过 YouTube 广告
  ytLoggedIn: boolean;   // KTV 专用浏览器已登录 YouTube 账号
  browser: string;       // 正在用的浏览器：Chrome / Edge
}

export type PlayerCmd = 'play' | 'pause' | 'toggle' | 'skip' | 'restart' | 'volume' | 'mute';

export interface AddResult {
  ok: boolean;
  position?: number;     // 前面还有几首
  duplicateAt?: number;  // 已在队列第几位（1 开始），需要确认
  error?: string;
}

export interface Ack { ok: boolean; error?: string }
