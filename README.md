# LAN KTV

电脑上全屏播放 YouTube KTV 视频，同一局域网的手机扫码点歌、遥控，支持原唱/伴唱切换。
需求、设计和任务见 `openspec/changes/add-ktv-mvp/`。

## 第一次运行（Windows / macOS）

需要 Node.js 20 或更新版本（https://nodejs.org）。先进入本目录（`package.json` 所在目录），再打开终端：

```bash
npm install            # 安装依赖（下载 Electron，并自动为 Electron 编译 SQLite）
npm run fetch:ytdlp    # 下载搜索用的 yt-dlp
npm run dev            # 构建并启动
```

以后只需启动、不用重新构建时，运行 `npm run start -w apps/desktop`。

启动后电脑全屏显示二维码，手机连同一个 Wi-Fi 扫码即可。

- 第一次启动时 Windows 会弹出防火墙提示，请勾选「专用网络」并允许，否则手机连不上。
- macOS 第一次启动会询问「是否允许接受传入网络连接」，请选允许；打开伴唱时会请求麦克风权限
  （用于从 BlackHole 读取声音），也请允许。没有弹窗时到「系统设置 → 隐私与安全性 → 麦克风」打开。
- macOS 编译 SQLite 报错时，先运行 `xcode-select --install` 安装命令行工具，再运行 `npm run rebuild:native`。
- 如果启动时报 SQLite 版本不匹配（`NODE_MODULE_VERSION`），运行 `npm run rebuild:native` 重新编译。
- 快捷键：`F11` 切换全屏，`Esc` 退出全屏，`F12` 打开调试工具。
- 手机连不上时检查：是否同一个 Wi-Fi、路由器是否开了「访客网络 / AP 隔离」。

## 伴唱（消除人声）

浏览器拿不到 YouTube iframe 里的声音，所以在系统音频层处理：

| 系统 | 需要安装 | 
|---|---|
| Windows | VB-Cable（VB-Audio Virtual Cable，免费，https://vb-audio.com/Cable/）：解压后右键 `VBCABLE_Setup_x64.exe` 以管理员身份运行，点 Install Driver，装完重启电脑 |
| macOS | BlackHole 2ch（免费，https://existential.audio/blackhole/ 或 `brew install blackhole-2ch`），装完重启电脑 |

装好后重启 LAN KTV，程序会自动把播放器声音送进虚拟声卡、处理后从真实音箱播出，
在手机「遥控」页打开「伴唱」即可。处理后的输出设备、人声频段可在手机「更多 → 设置」调整。
如果遥控页提示无法自动接入，按提示手动设置系统或应用的输出设备。

**系统默认输出要保持为真实音箱，不要设成 CABLE Input / BlackHole。** 程序只在自己的窗口里切换输出设备，
关闭程序后不会留下任何设置；但 VB-Cable 安装时有时会把自己设为默认输出，导致电脑没声音，装完请检查一次。
按提示手动改过系统输出的，用完 KTV 记得改回来。

原理是中置声道相减（只处理 200 Hz–5 kHz，低频和高频保留），对人声居中的流行歌效果最好；
单声道视频无法消除，程序会自动切回原唱。

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 构建手机端 + 电脑端并启动 |
| `npm run dev:mobile` | 只调试手机界面（Vite 热更新，接口转发到正在运行的电脑端 8080） |
| `npm test` | 运行队列/播放逻辑单元测试 |
| `npm run rebuild:native` | 为 Electron 重新编译 SQLite（`npm install` 会自动运行） |
| `npm run dist` | 打安装包（Windows nsis / macOS dmg，输出在 apps/desktop/release） |

打包前先运行 `npm run fetch:ytdlp -- all` 同时下载 Windows 和 macOS 的 yt-dlp。
macOS 的 dmg 必须在 Mac 上打包；安装包没有苹果签名，第一次打开要在 Finder 里右键 App 选「打开」，
或到「系统设置 → 隐私与安全性」点「仍要打开」。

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
