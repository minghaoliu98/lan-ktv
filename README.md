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
- 在播放画面上动一下鼠标，顶部会出现「窗口模式 / 全屏」「最小化」「设置」按钮，3 秒不动自动隐藏；
  下次启动会记住是全屏还是窗口。
- 电脑相关的设置都在电脑上的「设置」窗口里：画面输出、局域网地址、房间 PIN、YouTube 账号、屏蔽广告、
  伴唱声音、更新 yt-dlp。手机的「更多 → 设置」只有昵称。
- 快捷键：`F2` 打开设置，`F11` 切换全屏，`Esc` 退出全屏，`F12` 打开调试工具。
- 播放到一半网络中断时，会先等 YouTube 自己恢复，不行再从断点重新加载（最多 2 次），仍不行才跳到下一首。
  播放器的出错、播完、重试事件会打印在启动程序的终端里（以 `[player]` 开头）。
- 手机连不上时检查：是否同一个 Wi-Fi、路由器是否开了「访客网络 / AP 隔离」。

## 伴唱（消除人声）

播放器里的声音在系统音频层处理：

| 系统 | 需要安装 | 
|---|---|
| Windows | VB-Cable（VB-Audio Virtual Cable，免费，https://vb-audio.com/Cable/）：解压后右键 `VBCABLE_Setup_x64.exe` 以管理员身份运行，点 Install Driver，装完重启电脑 |
| macOS | BlackHole 2ch（免费，https://existential.audio/blackhole/ 或 `brew install blackhole-2ch`），装完重启电脑 |

装好后重启 LAN KTV，程序会自动把播放器声音送进虚拟声卡、处理后从真实音箱播出，
在手机「遥控」页打开「伴唱」即可。处理后的输出设备、人声频段在电脑上的「设置」里调整。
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
| `npm run dist:win` | 下载 yt-dlp 和 VB-Cable 驱动包后打 Windows 安装包 |
| `npm run fetch:vbcable` | 下载 VB-Audio 官方 VB-Cable 驱动包到 apps/desktop/resources/vbcable |

打包前先运行 `npm run fetch:ytdlp -- all` 同时下载 Windows 和 macOS 的 yt-dlp。

Windows 安装包（`npm run dist:win`，生成 `apps/desktop/release/LAN KTV Setup 0.1.0.exe`）里带了 VB-Cable 驱动包：
安装完成时会问要不要装伴唱用的虚拟声卡（已装过则不问，静默安装 `/S` 时也不问），
以后也可以在电脑「设置 → 伴唱 → 虚拟声卡 VB-Cable → 安装」里装。
VB-Cable 由 VB-Audio 出品（https://vb-cable.com），是捐赠软件：VB-Audio 允许把驱动包原样随软件分发，
条件是告诉用户它的出处并让用户可以捐赠（安装提示和设置窗口里都写了）。
在公司、学校等机构里给别人装时，需要按 VB-Audio 的规定购买授权。
安装包没有代码签名，第一次运行时 Windows SmartScreen 可能提示「已保护你的电脑」，点「更多信息 → 仍要运行」。
macOS 的 dmg 必须在 Mac 上打包；安装包没有苹果签名，第一次打开要在 Finder 里右键 App 选「打开」，
或到「系统设置 → 隐私与安全性」点「仍要打开」。

## 目录

```
apps/desktop/src/
  main.ts            Electron 入口：窗口、设置、伴唱协调
  server.ts          Express + Socket.IO：API、点歌、遥控
  audio-route.ts     把 YouTube 播放页的声音送进虚拟声卡
  yt-preload.ts      YouTube 播放页里的控制脚本：播放控制、状态回报、隐藏界面、屏蔽广告
  services/          队列核心(ktv)、数据库(db)、搜索(search)、网络(net)
  player-preload.ts  播放器窗口的窗口控制（全屏/窗口模式、最小化、设置）
  renderer/player/   全屏播放器（<webview> 里的完整 YouTube 播放页 + 浮层）
  renderer/settings/ 电脑上的设置窗口
  renderer/audio/    隐藏音频窗口 + AudioWorklet 人声消除
  shared/            电脑端/手机端共用类型与工具
apps/mobile/src/     手机端（Vue 3）：点歌、已点、遥控、更多
openspec/            需求规格
```

## 已知限制

- 播放器打开的是完整的 YouTube 播放页，所以禁止嵌入的视频也能放。YouTube 网页改版时，隐藏界面或控制播放的脚本可能失效，需要更新 `yt-preload.ts`。
- 没登录或不是 Premium 时会有广告，广告期间屏幕右上角显示「广告中」。可在电脑「设置 → 屏蔽广告」打开屏蔽（违反 YouTube 服务条款，YouTube 发现后可能弹警告或限制播放）。
- 视频需要登录才能播（年龄限制、「确认你不是机器人」）时会提示原因并跳过：在电脑「设置 → YouTube 账号」点「登录」。Google 偶尔会拒绝在本程序里登录，这时只能不登录使用。
- YouTube 改版可能让搜索失效：电脑「设置 → 搜索引擎（yt-dlp）→ 更新」。
