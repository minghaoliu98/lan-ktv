# Tasks: add-ktv-mvp

## 1. 项目骨架
- [x] 1.1 建立 monorepo（npm workspaces）：apps/desktop、apps/mobile、packages/shared
- [x] 1.2 Electron + TypeScript 主进程骨架，开发模式热重载
- [x] 1.3 Vite + Vue 3 手机端骨架，构建产物由 Express 静态托管
- [x] 1.4 shared 包：类型定义（Video、QueueItem、State）、Socket 事件常量
- [x] 1.5 DbService：better-sqlite3 初始化、建表与迁移

## 2. 局域网服务（lan-server）
- [x] 2.1 Express + Socket.IO 启动，端口 8080 → 8081–8099 回退
- [x] 2.2 NetService：私有 IPv4 识别，排除虚拟网卡，多网卡优先有线
- [x] 2.3 二维码生成（qrcode），IP / 端口变化时刷新
- [x] 2.4 可选 PIN：设置项、URL 参数校验、session token
- [x] 2.5 非私有网段拒绝启动 + 防火墙排查提示

## 3. 搜索（song-search）
- [x] 3.1 yt-dlp 下载脚本（npm run fetch:ytdlp）+ 运行时定位路径
- [x] 3.2 SearchService：spawn 数组传参、10s 超时、最多 2 并发、10 分钟结果缓存
- [x] 3.3 `/api/search` 分页 + "karaoke" 关键词增强开关
- [x] 3.4 `/api/suggest` 联想词，失败静默返回空
- [x] 3.5 shared：YouTube URL 解析（watch / youtu.be / shorts / m. / music.）+ 单元测试
- [x] 3.6 `/api/video/:id` 单视频元数据
- [x] 3.7 黑名单标记：搜索结果附带 `playable: false`

## 4. 队列（song-queue）
- [x] 4.1 QueueService：append / next(插歌) / remove / move，version 自增
- [x] 4.2 重复点歌检测（返回位置，客户端二次确认）
- [x] 4.3 每次变更写 SQLite + 广播完整 state
- [x] 4.4 启动时恢复队列，播放器进入"按播放键继续"
- [x] 4.5 历史（播放 >30s 才记录）、收藏、Top 50 接口
- [x] 4.6 QueueService 单元测试（含并发顺序）

## 5. 播放器（ktv-player）
- [x] 5.1 播放器窗口：加载 IFrame API，全屏
- [x] 5.2 播放器 ↔ 服务器：Socket.IO + 内部令牌（代替 IPC）
- [x] 5.3 自动连播 + 3 秒"下一首"过渡
- [x] 5.4 onError 处理：101/150 进黑名单，100/5/2 跳过，toast 广播
- [x] 5.5 缓冲停滞 >15s 提示，恢复后续播
- [x] 5.6 遥控指令：play / pause / skip / restart / volume / mute
- [x] 5.7 浮层：歌名 + 点歌人（5s）、下一首预告（结尾前 15s）、角落二维码，底部 25% 留空
- [x] 5.8 待机画面（大二维码 + 地址）
- [x] 5.9 多显示器选择 + 记住上次选择

## 6. 手机端（mobile-remote）
- [x] 6.1 Socket 客户端：自动重连（指数退避，最长 10s）、重连后拉全量 state
- [x] 6.2 昵称弹窗 + localStorage（try/catch 回退为内存）
- [x] 6.3 搜索页：搜索栏、联想下拉、视频卡片列表、无限滚动
- [x] 6.4 卡片按钮：Add to Queue / 插歌，toast "前面还有 N 首"，重复确认
- [x] 6.5 粘贴链接点歌（搜索框自动识别链接）
- [x] 6.6 已点页：正在播放、队列、拖动排序、删除按钮、置顶、自己点的高亮
- [x] 6.7 遥控页：播放/暂停、切歌、重唱、音量、原唱/伴唱、二维码显示开关
- [x] 6.8 更多页：已唱、收藏、常唱、设置（KTV 关键词开关）
- [ ] 6.9 深色模式、44px 点击区域、iOS Safari / Android Chrome 实机测试

## 7. 人声消除（vocal-removal）
- [x] 7.1 设备枚举：检测 BlackHole / VB-Cable，列出真实输出设备
- [x] 7.2 隐藏音频处理窗口：getUserMedia（关闭 EC/NS/AGC）→ AudioContext → setSinkId
- [x] 7.3 vocal-remover AudioWorklet：LR4 分频 + 中频 L−R，原唱直通，20ms 交叉淡化
- [x] 7.4 分频点设置（默认 200Hz / 5kHz）
- [x] 7.5 单声道检测 → 自动回原唱 + toast
- [ ] 7.6 延迟测试工具（目标 ≤ 50ms）
- [ ] 7.7 平台引导：macOS 系统输出检测 + 麦克风权限；Windows 按应用输出设置说明
- [x] 7.8 未安装虚拟声卡时的降级（直出 + 开关置灰 + 安装指引）

## 8. 打包与发布
- [x] 8.1 electron-builder 配置：mac dmg（universal，签名 + 公证），win nsis x64
- [x] 8.2 Info.plist 麦克风权限说明
- [x] 8.3 设置页"更新 yt-dlp"
- [ ] 8.4 首次启动向导：防火墙授权、选择显示器、（可选）配置人声消除

## 9. 验收
- [ ] 9.1 `openspec validate add-ktv-mvp` 通过
- [ ] 9.2 3 台手机（iOS + Android）同时点歌、遥控，状态一致
- [ ] 9.3 连续播放 2 小时无内存泄漏、无卡死
- [ ] 9.4 拔网 / 程序强退后恢复验证
- [ ] 9.5 Mac 与 Windows 各完整走一遍：扫码 → 搜索 → 点歌 → 连播 → 伴唱切换
