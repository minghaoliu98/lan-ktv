# LAN KTV

电脑上全屏播放 YouTube KTV 视频，同一局域网的手机扫码点歌、遥控，支持原唱/伴唱切换。
需求、设计和任务见 `openspec/changes/add-ktv-mvp/`。

## 第一次运行（Windows / macOS）

需要 Node.js 20 或更新版本（https://nodejs.org）。在本目录打开终端：

```bash
npm install            # 安装依赖（会自动为 Electron 编译 SQLite）
npm run fetch:ytdlp    # 下载搜索用的 yt-dlp
npm run dev            # 构建并启动
```

启动后电脑全屏显示二维码，手机连同一个 Wi-Fi 扫码即可。

- 第一次启动时 Windows 会弹出防火墙提示，请勾选「专用网络」并允许，否则手机连不上。
- 快捷键：`F11` 切换全屏，`Esc` 退出全屏，`F12` 打开调试工具。
- 手机连不上时检查：是否同一个 Wi-Fi、路由器是否开了「访客网络 / AP 隔离」。

## 伴唱（消除人声）

浏览器拿不到 YouTube iframe 里的声音，所以在系统音频层处理：

| 系统 | 需要安装 | 
|---|---|
| Windows | VB-Cable（VB-Audio Virtual Cable，免费），装完重启电脑 |
| macOS | BlackHole 2ch（免费） |

装好后重启 LAN KTV，程序会自动把播放器声音送进虚拟声卡、处理后从真实音箱播出，
在手机「遥控」页打开「伴唱」即可。处理后的输出设备、人声频段可在手机「更多 → 设置」调整。
如果遥控页提示无法自动接入，按提示手动设置系统或应用的输出设备。

原理是中置声道相减（只处理 200 Hz–5 kHz，低频和高频保留），对人声居中的流行歌效果最好；
单声道视频无法消除，程序会自动切回原唱。

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 构建手机端 + 电脑端并启动 |
| `npm run dev:mobile` | 只调试手机界面（Vite 热更新，接口转发到正在运行的电脑端 8080） |
| `npm test` | 运行队列/播放逻辑单元测试 |
| `npm run dist` | 打安装包（Windows nsis / macOS dmg，输出在 apps/desktop/release） |

打包前先运行 `npm run fetch:ytdlp -- all` 同时下载 Windows 和 macOS 的 yt-dlp。

## 目录

```
apps/desktop/src/
  main.ts            Electron 入口：窗口、设置、伴唱协调
  server.ts          Express + Socket.IO：API、点歌、遥控
  audio-route.ts     把 YouTube iframe 的声音送进虚拟声卡
  services/          队列核心(ktv)、数据库(db)、搜索(search)、网络(net)
  renderer/player/   全屏播放器（YouTube IFrame API + 浮层）
  renderer/audio/    隐藏音频窗口 + AudioWorklet 人声消除
  shared/            电脑端/手机端共用类型与工具
apps/mobile/src/     手机端（Vue 3）：点歌、已点、遥控、更多
openspec/            需求规格
```

## 已知限制

- 部分视频被上传者禁止嵌入播放：会自动跳过并拉黑，之后搜索结果里显示「无法播放」。
- 嵌入播放器偶尔有广告。
- YouTube 改版可能让搜索失效：手机「更多 → 设置 → 更新 yt-dlp」。
