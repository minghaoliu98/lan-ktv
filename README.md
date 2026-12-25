# LAN KTV

电脑上全屏播放 YouTube KTV 视频，同一局域网的手机扫码点歌、遥控。
需求、设计和任务见 `openspec/changes/add-ktv-mvp/`。

## 第一次运行（Windows / macOS）

需要 Node.js 22 或更新版本（https://nodejs.org），以及 Google Chrome（没有时用 Edge）。先进入本目录（`package.json` 所在目录），再打开终端：

```bash
npm install            # 安装依赖（下载 Electron）
npm run fetch:ytdlp    # 下载搜索用的 yt-dlp
npm run dev            # 构建并启动
```

以后只需启动、不用重新构建时，运行 `npm run start -w apps/desktop`。

播放画面用电脑上真正的 Chrome，由一个小扩展遥控。**第一次启动**会打开一个 KTV 专用的 Chrome 窗口，按页面上的说明装一次扩展：

1. 按 `Ctrl+T`，地址栏输入 `chrome://extensions`，打开「开发者模式」（以后要一直开着，关掉后扩展会停用）。
2. 点「加载未打包的扩展程序」，选择 `用户文件夹\.lan-ktv\extension`。
3. 回到 LAN KTV 标签页，会自动继续。

这个 Chrome 用单独的配置（`用户文件夹\.lan-ktv\chrome`），和平时用的 Chrome 互不影响。要登录 YouTube，在「设置 → YouTube 账号」点「登录」。

之后启动时电脑全屏显示二维码，手机连同一个 Wi-Fi 扫码即可。关掉播放窗口就会退出程序。

- 第一次启动时 Windows 会弹出防火墙提示，请勾选「专用网络」并允许，否则手机连不上。
- macOS 第一次启动会询问「是否允许接受传入网络连接」，请选允许。
- 在播放画面上动一下鼠标，顶部会出现「窗口模式 / 全屏」「最小化」「设置」按钮，3 秒不动自动隐藏；
  下次启动会记住是全屏还是窗口。
- 电脑相关的设置都在电脑上的「设置」窗口里：画面输出、局域网地址、房间 PIN、YouTube 账号、自动跳过广告、
  更新 yt-dlp。手机的「更多 → 设置」只有昵称。
- 快捷键：`F2` 打开设置，`F11` 切换全屏，`Esc` 退出全屏。
- 播放到一半网络中断时，会先等 YouTube 自己恢复，不行再从断点重新加载（最多 2 次），仍不行才跳到下一首。
  播放器的出错、播完、重试事件会打印在启动程序的终端里（以 `[player]` 开头）。
- 手机连不上时检查：是否同一个 Wi-Fi、路由器是否开了「访客网络 / AP 隔离」。

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 构建手机端 + 电脑端并启动 |
| `npm run dev:mobile` | 只调试手机界面（Vite 热更新，接口转发到正在运行的电脑端 8080） |
| `npm test` | 运行队列/播放逻辑单元测试 |
| `npm run dist` | 打安装包（Windows nsis / macOS dmg，输出在 apps/desktop/release） |
| `npm run dist:win` | 下载 yt-dlp 后打 Windows 安装包 |

打包前先运行 `npm run fetch:ytdlp -- all` 同时下载 Windows 和 macOS 的 yt-dlp。

Windows 安装包由 `npm run dist:win` 生成：`apps/desktop/release/LAN KTV Setup 0.2.0.exe`。
安装包没有代码签名，第一次运行时 Windows SmartScreen 可能提示「已保护你的电脑」，点「更多信息 → 仍要运行」。
macOS 的 dmg 必须在 Mac 上打包；安装包没有苹果签名，第一次打开要在 Finder 里右键 App 选「打开」，
或到「系统设置 → 隐私与安全性」点「仍要打开」。

## 目录

```
apps/desktop/src/
  main.ts            Electron 入口：窗口、设置
  server.ts          Express + Socket.IO：API、点歌、遥控
  services/          队列核心(ktv)、数据库(db)、搜索(search)、网络(net)、启动浏览器(browser)
  renderer/player/   KTV 专用浏览器的起始页：第一次使用时显示扩展安装说明
  renderer/settings/ 电脑上的设置窗口
  shared/            电脑端/手机端共用类型与工具
apps/desktop/extension/  浏览器扩展：bg.js 连服务器和管窗口，player.js 控制 YouTube 播放，overlay.js 画浮层
apps/mobile/src/     手机端（Vue 3）：点歌、已点、遥控、更多
openspec/            需求规格
```

## 已知限制

- 不要改回用 Electron 自带的浏览器（`<webview>`）播放：YouTube 会在播放约 45 秒后中断视频流（缓冲停在 60 秒左右，
  报「出了点问题。请刷新或稍后重试」），而且 Google 不允许在里面登录。启动 Chrome 时也不要加远程调试端口，否则同样会被拒绝登录。
- 播放器打开的是完整的 YouTube 播放页，所以禁止嵌入的视频也能放。YouTube 网页改版时，隐藏界面或控制播放的脚本可能失效，需要更新 `apps/desktop/extension/player.js`。
- 没登录或不是 Premium 时会有广告，广告期间屏幕右上角显示「广告中」。可在电脑「设置 → 自动跳过广告」打开自动跳过（违反 YouTube 服务条款，YouTube 发现后可能弹警告或限制播放）。
- 视频需要登录才能播（年龄限制、「确认你不是机器人」）时会提示原因并跳过：在电脑「设置 → YouTube 账号」点「登录」。
- YouTube 改版可能让搜索失效：电脑「设置 → 搜索引擎（yt-dlp）→ 更新」。
