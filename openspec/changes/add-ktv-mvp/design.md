# Design: add-ktv-mvp

## 1. 总体架构

```
┌──────────────────────── 电脑（Electron 主进程）────────────────────────┐
│                                                                      │
│  Express + Socket.IO (0.0.0.0:8080)        SQLite (better-sqlite3)   │
│    ├─ /            → 手机端 SPA（Vite 构建产物）   queue / history /       │
│    ├─ /api/search  → yt-dlp 子进程               favorites / blacklist │
│    ├─ /api/suggest → YouTube 联想词                                    │
│    └─ ws           → 队列 / 遥控 / 状态广播                             │
│                                                                      │
│  QueueService（唯一真相源） ── PlayerBridge(IPC) ──┐                    │
│                                                  ▼                   │
│  ┌──── 播放器窗口（BrowserWindow, 全屏）────┐   ┌── 音频处理窗口（隐藏）──┐  │
│  │ YouTube IFrame Player                │   │ getUserMedia(虚拟声卡) │  │
│  │ 浮层：歌名/下一首/二维码               │   │ → AudioWorklet        │  │
│  │ 音频 → 系统默认输出（= 虚拟声卡）       │   │ → setSinkId(真实音箱)  │  │
│  └──────────────────────────────────────┘   └──────────────────────┘  │
└──────────────────────────────────────────────────────────────────────┘
            ▲  Wi-Fi 局域网
   手机浏览器（扫码）—— 搜索 / Add to Queue / 插歌 / 遥控
```

### 关键决策

| 决策 | 选择 | 理由 |
|---|---|---|
| 桌面框架 | Electron | 同时出 macOS / Windows 包；内置 Chromium 保证 IFrame API 与 setSinkId 可用；Node 可直接跑服务器 |
| 播放 | YouTube IFrame Player API | 合规、无需下载；`onStateChange` / `onError` 足够实现连播与跳过 |
| 搜索 | 内置 yt-dlp（只取元数据） | 不需要 API key，没有每日配额；Data API v3 的免费配额对 KTV 场景不够 |
| 手机页面 | 自绘仿 YouTube UI | youtube.com 不允许被 iframe 嵌入，也无法跨域注入按钮 |
| 实时通信 | Socket.IO | 自带重连、房间、ack；手机浏览器兼容好 |
| 人声消除 | 系统音频层 | iframe 跨域，Web Audio 无法接管其 `<video>` |
| 状态管理 | 服务器为唯一真相源 | 所有客户端只发"意图"，服务器广播完整状态，避免冲突 |

## 2. 目录结构

```
ktv/
├─ apps/
│  ├─ desktop/            # Electron 主进程 + 服务器
│  │  ├─ src/main.ts
│  │  ├─ src/server/      # express, socket, routes
│  │  ├─ src/services/    # QueueService, SearchService, NetService, DbService
│  │  ├─ src/player/      # 播放器窗口 html/ts（IFrame API + 浮层）
│  │  └─ src/audio/       # 音频处理窗口 + vocal-remover.worklet.ts
│  └─ mobile/             # Vite + Vue 3 手机端 SPA
│     （共用类型、事件常量、URL 解析放在 apps/desktop/src/shared，手机端用 @shared 别名引用）
├─ resources/bin/         # yt-dlp (mac universal / win x64)
└─ openspec/
```

## 3. 数据模型（SQLite）

```sql
CREATE TABLE queue (
  queue_id     TEXT PRIMARY KEY,   -- uuid
  position     INTEGER NOT NULL,   -- 0 = 当前播放
  video_id     TEXT NOT NULL,
  title        TEXT, channel TEXT, duration INTEGER, thumb TEXT,
  requested_by TEXT, added_at INTEGER
);
CREATE TABLE history   (id INTEGER PRIMARY KEY, video_id TEXT, title TEXT, channel TEXT,
                        thumb TEXT, requested_by TEXT, played_at INTEGER);
CREATE TABLE favorites (video_id TEXT PRIMARY KEY, title TEXT, channel TEXT, thumb TEXT, added_at INTEGER);
CREATE TABLE blacklist (video_id TEXT PRIMARY KEY, error_code INTEGER, added_at INTEGER);
CREATE TABLE settings  (key TEXT PRIMARY KEY, value TEXT);
```

"常唱 Top 50" = `SELECT video_id, COUNT(*) ... FROM history GROUP BY video_id ORDER BY 2 DESC LIMIT 50`。

## 4. 接口与事件

### HTTP
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/search?q=&page=&ktv=1` | yt-dlp `ytsearch{20*page}:<q>`，服务端切片分页，结果缓存 10 分钟 |
| GET | `/api/suggest?q=` | `suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=` |
| GET | `/api/video/:id` | 粘贴链接后取单个视频元数据（yt-dlp `-J --skip-download`） |
| GET | `/api/history` `/api/favorites` `/api/top` | 列表 |
| POST/DELETE | `/api/favorites/:id` | 收藏 |

yt-dlp 调用：`yt-dlp "ytsearch20:<q>" --flat-playlist -J --no-warnings`，超时 10 秒，最多 2 个并发子进程。

### Socket.IO 事件
客户端 → 服务器（带 ack）：
- `queue:add {video, mode: 'append'|'next'}`
- `queue:remove {queueId}` / `queue:move {queueId, toIndex}`
- `player:cmd {cmd: 'play'|'pause'|'skip'|'restart'|'volume'|'mute', value?}`
- `audio:mode {mode: 'original'|'karaoke'}`
- `ui:qr {visible}`

服务器 → 全部客户端：
- `state {nowPlaying, queue[], player: {status, volume, muted, position}, audio: {available, mode}, version}`
- `toast {text}`（如"已跳过无法播放的视频"）

`version` 每次变更自增，客户端只接受更新的版本。

## 5. 播放器逻辑

```
onReady        → 若队列有歌则 playNext()
onStateChange  ENDED      → 写 history（若已播 >30s）→ 3s 过渡 → playNext()
               PLAYING    → 上报 status
onError        101/150    → blacklist + toast → playNext()
               100/5/2    → toast → playNext()
缓冲停滞 >15s              → 显示"网络连接中断"，恢复后 seekTo(上次位置)
```
播放器窗口与音频窗口从本机 `http://127.0.0.1:<port>/player/`、`/audio/` 加载（YouTube 嵌入需要 http 源，file:// 会报错），
用 Socket.IO 加内部令牌与服务器通信（代替 IPC）；这两个页面只允许本机访问。
浮层用绝对定位的 HTML 叠在 iframe 上，`pointer-events: none`，底部 25% 不放任何元素。

## 6. 人声消除（vocal-removal）

### 信号链
```
YouTube iframe ──(系统默认输出)──▶ 虚拟声卡 ──▶ getUserMedia({deviceId: 虚拟声卡,
                                                    echoCancellation:false,
                                                    noiseSuppression:false,
                                                    autoGainControl:false})
   ──▶ AudioWorkletNode(vocal-remover) ──▶ AudioContext.setSinkId(真实音箱)
```
- 采集必须关闭 echoCancellation / noiseSuppression / autoGainControl，否则音质被破坏。
- `AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })`。

### 算法（AudioWorklet 内）
```
L, R 输入
low  = LPF(200Hz)  (L,R)       # 保留低频立体声
high = HPF(5kHz)   (L,R)       # 保留高频立体声
mid  = BPF(200Hz–5kHz)(L,R)
side = (mid.L - mid.R) / 2     # 去掉居中人声
outL = low.L + side + high.L
outR = low.R - side + high.R
```
- 滤波器用 2 阶 Linkwitz-Riley（两个 Butterworth 串联），相位一致、合成平坦。
- 原唱模式：直接输出 L, R；模式切换时做 20ms 交叉淡化，避免爆音。
- 单声道检测：滑动 2 秒窗口计算 `rms(L-R)/rms(L+R)`，小于 0.02 视为单声道 → 自动回原唱并 toast。

### 播放器声音自动送进虚拟声卡
Electron 主进程可以在跨域的 YouTube iframe 里执行脚本（`WebFrameMain.executeJavaScript`），
对其中的 `<video>` 调用 `setSinkId(<CABLE Input / BlackHole>)`。这样不用改系统默认输出，
其他程序的声音也不受影响。失败时才退回下面的手动设置。
处理后的声音总是 `setSinkId` 到一个**明确的真实设备**，避免绕回虚拟声卡形成回路；
播放器声音没进虚拟声卡时，处理链路输出静音，避免两路声音同时出。

### 平台差异
| | macOS | Windows |
|---|---|---|
| 虚拟声卡 | BlackHole 2ch（用户安装） | VB-Cable（用户安装） |
| 让播放器声音进虚拟声卡 | 系统输出设为 BlackHole（程序检测并提示） | "应用音量和设备首选项"里把本程序输出设为 CABLE Input |
| 处理后输出 | `setSinkId(真实音箱)` | 同左 |
| 权限 | 首次 getUserMedia 需麦克风权限（Info.plist `NSMicrophoneUsageDescription`） | 无 |

注意：仅在自动路由失败、需要手动设置时：macOS 上系统输出改为 BlackHole 后，其他程序的声音也会进入处理链。MVP 接受这一点，在设置页说明；关闭人声消除时提示用户把系统输出改回来。

## 7. 网络与安全
- 仅监听局域网；启动时检测，若 IP 不属于私有网段则拒绝启动服务并提示。
- 可选 4 位 PIN：二维码 URL 带 `?pin=`，校验后发放 session token（内存保存，重启失效）。
- 手机端所有输入（关键词、昵称）在服务器转义；yt-dlp 参数用数组传参，不经过 shell，避免命令注入。
- 昵称最长 16 字符。

## 8. 打包
- electron-builder：macOS `dmg`（universal, 已签名 + 公证），Windows `nsis` x64。
- yt-dlp 二进制放在 `resources/bin`；设置页提供"更新 yt-dlp"按钮（`yt-dlp -U`），YouTube 改版导致搜索失效时可自救。

## 9. 风险与对策
| 风险 | 对策 |
|---|---|
| YouTube 改版导致 yt-dlp 搜索失效 | 一键更新 yt-dlp；预留切换到 Data API v3 的接口（SearchService 抽象） |
| 大量 KTV 视频禁止嵌入 | 默认追加 "karaoke" 关键词；黑名单；搜索结果标记 |
| 嵌入播放出现广告 | 播放器窗口可登录 YouTube（Premium 用户无广告）；登录 cookie 存在 Electron session 中 |
| 人声消除效果因混音而异 | 分频点可调；明确说明为"中置消除"；AI 分离留给后续 change |
| 防火墙阻止手机访问 | 首次启动引导；连接失败时在屏幕显示排查提示（同一 Wi-Fi、访客网络隔离等） |

## 10. 后续 change（不在本次范围）
- `add-ai-vocal-separation`：GPU 实时人声分离（目标延迟 < 300ms）
- `add-lyrics-sync`：歌词同步显示
- `add-mic-mixing`：麦克风混响与打分
