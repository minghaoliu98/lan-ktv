# Proposal: add-ktv-mvp

## Why

家庭/朋友聚会想唱 KTV，但商用 KTV 系统贵、曲库封闭。YouTube 上已有海量 KTV/伴奏视频，
缺的是一个"像 KTV 一样"的使用方式：大屏连续播放 + 每个人用自己手机点歌排队 + 原唱/伴唱切换。

## What Changes

- 新增 Electron 桌面程序（macOS / Windows），启动后：
  - 在局域网开启 HTTP + WebSocket 服务器，屏幕显示二维码
  - 打开全屏播放器窗口，用 YouTube 官方 IFrame 播放器按队列自动连播
- 新增手机端网页（扫码进入，无需安装）：
  - 仿 YouTube 的搜索 + 结果网格，每个视频带 **Add to Queue** / **插歌** 按钮
  - 支持粘贴 YouTube 链接直接点歌
  - 已点列表（拖动排序、删除）与遥控（暂停、切歌、重唱、音量、原唱/伴唱）
- 新增搜索服务：内置 yt-dlp 做关键词搜索（只取元数据），附搜索联想词
- 新增系统音频层人声消除：虚拟声卡回采 → 中置声道相减（保留低频）→ 输出到真实音箱
- 新增本地 SQLite：队列持久化、点歌历史、收藏、不可嵌入视频黑名单

## Capabilities

### New Capabilities
- `lan-server`: 局域网服务器、IP 发现、二维码、可选房间 PIN
- `song-search`: 关键词搜索、联想词、链接解析、不可嵌入过滤
- `song-queue`: 点歌队列（增删、插歌、排序、持久化、实时同步）、历史与收藏
- `ktv-player`: 全屏播放器、自动连播、错误跳过、待机画面与浮层信息
- `mobile-remote`: 手机端仿 YouTube 界面、昵称、遥控
- `vocal-removal`: 系统音频层实时人声消除（原唱/伴唱切换）

### Modified Capabilities
- 无（新项目）

## Non-Goals

- 不下载、不缓存 YouTube 视频文件（MVP 全部走官方嵌入播放）
- 不做 AI 人声分离（留给后续 change：`add-ai-vocal-separation`）
- 不做打分、麦克风混音、歌词同步
- 不支持公网访问、多房间、账号体系
- 不做手机原生 App

## Impact

- 依赖：Electron、yt-dlp 二进制（随包分发）、虚拟声卡（BlackHole / VB-Cable，由用户安装，人声消除功能可选）
- 平台：macOS 12+（Apple Silicon + Intel）、Windows 10/11 x64
- 网络：首次运行触发系统防火墙授权；仅监听局域网
- 风险：YouTube 改版可能影响 yt-dlp 搜索（需可更新 yt-dlp）；部分视频禁止嵌入播放
