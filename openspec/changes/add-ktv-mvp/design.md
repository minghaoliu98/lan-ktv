# Design: add-ktv-mvp

> **播放方式已更改**：下文的「YouTube IFrame Player / 播放器窗口」已改为 KTV 专用配置的 Chrome（或 Edge）打开完整的
> YouTube 播放页，由随程序附带的扩展（`apps/desktop/extension`）遥控。队列、服务器和手机端不变。以 README 为准。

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
│  ┌──── 播放器窗口（BrowserWindow, 全屏）────┐                            │
│  │ YouTube IFrame Player                │                            │
│  │ 浮层：歌名/下一首/二维码               │                            │
│  │ 音频 → 系统默认输出                    │                            │
│  └──────────────────────────────────────┘                            │
└──────────────────────────────────────────────────────────────────────┘
            ▲  Wi-Fi 局域网
   手机浏览器（扫码）—— 搜索 / Add to Queue / 插歌 / 遥控
```

### 关键决策

| 决策 | 选择 | 理由 |
|---|---|---|
| 桌面框架 | Electron | 同时出 macOS / Windows 包；内置 Chromium 保证 IFrame API 可用；Node 可直接跑服务器 |
| 播放 | YouTube IFrame Player API | 合规、无需下载；`onStateChange` / `onError` 足够实现连播与跳过 |
| 搜索 | 内置 yt-dlp（只取元数据） | 不需要 API key，没有每日配额；Data API v3 的免费配额对 KTV 场景不够 |
| 手机页面 | 自绘仿 YouTube UI | youtube.com 不允许被 iframe 嵌入，也无法跨域注入按钮 |
| 实时通信 | Socket.IO | 自带重连、房间、ack；手机浏览器兼容好 |
| 状态管理 | 服务器为唯一真相源 | 所有客户端只发"意图"，服务器广播完整状态，避免冲突 |

## 2. 目录结构

```
ktv/
├─ apps/
│  ├─ desktop/            # Electron 主进程 + 服务器
│  │  ├─ src/main.ts
│  │  ├─ src/server/      # express, socket, routes
│  │  ├─ src/services/    # QueueService, SearchService, NetService, DbService
│  │  └─ src/player/      # 播放器窗口 html/ts（IFrame API + 浮层）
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
- `ui:qr {visible}`

服务器 → 全部客户端：
- `state {nowPlaying, queue[], player: {status, volume, muted, position}, version}`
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
播放器窗口从本机 `http://127.0.0.1:<port>/player/` 加载（YouTube 嵌入需要 http 源，file:// 会报错），
用 Socket.IO 加内部令牌与服务器通信（代替 IPC）；这个页面只允许本机访问。
浮层用绝对定位的 HTML 叠在 iframe 上，`pointer-events: none`，底部 25% 不放任何元素。

## 6. 网络与安全
- 仅监听局域网；启动时检测，若 IP 不属于私有网段则拒绝启动服务并提示。
- 可选 4 位 PIN：二维码 URL 带 `?pin=`，校验后发放 session token（内存保存，重启失效）。
- 手机端所有输入（关键词、昵称）在服务器转义；yt-dlp 参数用数组传参，不经过 shell，避免命令注入。
- 昵称最长 16 字符。

## 7. 打包
- electron-builder：macOS `dmg`（universal, 已签名 + 公证），Windows `nsis` x64。
- yt-dlp 二进制放在 `resources/bin`；设置页提供"更新 yt-dlp"按钮（`yt-dlp -U`），YouTube 改版导致搜索失效时可自救。

## 8. 风险与对策
| 风险 | 对策 |
|---|---|
| YouTube 改版导致 yt-dlp 搜索失效 | 一键更新 yt-dlp；预留切换到 Data API v3 的接口（SearchService 抽象） |
| 大量 KTV 视频禁止嵌入 | 默认追加 "karaoke" 关键词；黑名单；搜索结果标记 |
| 嵌入播放出现广告 | 播放器窗口可登录 YouTube（Premium 用户无广告）；登录 cookie 存在 Electron session 中 |
| 防火墙阻止手机访问 | 首次启动引导；连接失败时在屏幕显示排查提示（同一 Wi-Fi、访客网络隔离等） |

## 9. 后续 change（不在本次范围）
- `add-lyrics-sync`：歌词同步显示
- `add-mic-mixing`：麦克风混响与打分
