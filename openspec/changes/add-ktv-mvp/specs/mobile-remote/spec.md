## ADDED Requirements

### Requirement: 仿 YouTube 移动界面
手机端 SHALL 提供与 YouTube 移动版相似的界面：顶部搜索栏、单列视频卡片（缩略图 + 时长角标、标题、频道名）；每张卡片 MUST 带 "Add to Queue" 与 "插歌" 两个按钮。

#### Scenario: 浏览搜索结果
- **WHEN** 用户在 iPhone Safari 或 Android Chrome 打开页面并搜索
- **THEN** 结果以卡片列表展示，按钮最小点击区域 44×44 px，支持深色模式

#### Scenario: 点击缩略图
- **WHEN** 用户点击视频缩略图
- **THEN** 手机端弹出预览（嵌入播放器静音预览），不影响大屏播放

### Requirement: 底部导航
手机端 SHALL 提供底部导航栏：搜索、已点（带数量角标）、遥控、更多（已唱 / 收藏 / 常唱 / 设置）。

#### Scenario: 查看已点
- **WHEN** 用户点击"已点"
- **THEN** 显示正在播放的歌曲及完整队列，自己点的歌高亮

### Requirement: 昵称
手机端首次进入时 SHALL 请用户填写昵称（可跳过，默认"访客 N"），昵称 MUST 保存在本机浏览器中，下次进入自动使用。

#### Scenario: 首次进入
- **WHEN** 新手机第一次扫码进入
- **THEN** 弹出昵称输入框，填写后显示在其点的每首歌上

#### Scenario: 浏览器禁止本地存储
- **WHEN** 浏览器处于隐私模式无法保存昵称
- **THEN** 本次会话内仍使用该昵称，不报错

### Requirement: 遥控面板
手机端 SHALL 提供遥控面板：播放/暂停、切歌、重唱、音量滑块、显示/隐藏二维码；面板 MUST 实时反映大屏当前状态。

#### Scenario: 多人同时遥控
- **WHEN** 一台手机暂停播放
- **THEN** 所有手机的遥控面板 1 秒内都变为"已暂停"状态

### Requirement: 断线重连
手机端 SHALL 在 WebSocket 断开后自动重连（指数退避，最长间隔 10 秒），重连成功后 MUST 重新拉取完整状态。

#### Scenario: 手机锁屏后解锁
- **WHEN** 手机锁屏 5 分钟后解锁回到页面
- **THEN** 页面自动重连并显示最新队列，无需刷新
