## ADDED Requirements

### Requirement: 系统音频层处理链路
系统 SHALL 在系统音频层实现人声消除：播放器音频输出到虚拟声卡（macOS: BlackHole 2ch；Windows: VB-Cable），程序从虚拟声卡输入端采集，经 AudioWorklet 处理后，通过 `AudioContext.setSinkId` 输出到用户选择的真实音箱设备。系统 MUST NOT 尝试从 YouTube iframe 内部获取音频。

#### Scenario: 已安装虚拟声卡
- **WHEN** 程序检测到 BlackHole 或 VB-Cable 设备
- **THEN** 设置页显示"人声消除：可用"，并让用户选择真实输出设备

#### Scenario: 未安装虚拟声卡
- **WHEN** 程序检测不到虚拟声卡
- **THEN** 播放器音频直接输出到默认设备，人声消除功能关闭，设置页给出对应平台的安装指引

### Requirement: 原唱 / 伴唱切换
处理链路 SHALL 提供两种模式：原唱（直通，不改变音频）与伴唱（人声消除）；切换 MUST 在 100ms 内生效且不中断播放。

#### Scenario: 切换到伴唱
- **WHEN** 用户在手机遥控面板打开"伴唱"
- **THEN** 大屏音频在 100ms 内切换为人声消除后的声音，视频不暂停

#### Scenario: 切歌后保持模式
- **WHEN** 伴唱模式下切到下一首
- **THEN** 下一首仍为伴唱模式

### Requirement: 中置声道相减（保留低频）
伴唱模式 SHALL 使用分频的中置声道相减算法：对约 200Hz–5kHz 频段做 L−R 相减以去除居中人声，低于 200Hz 与高于 5kHz 的频段 MUST 保留原始立体声；分频点 MUST 可在设置中调整。

#### Scenario: 典型流行歌曲
- **WHEN** 播放人声居中混音的流行歌曲并开启伴唱
- **THEN** 主唱人声明显减弱，贝斯与底鼓仍然保留

#### Scenario: 单声道视频
- **WHEN** 视频音频左右声道完全相同（单声道）
- **THEN** 系统检测到后提示"该视频为单声道，无法消除人声"，自动回到原唱模式，避免整首静音

### Requirement: 处理延迟
处理链路端到端附加延迟（虚拟声卡采集 → 处理 → 输出）SHALL 不超过 50ms。

#### Scenario: 测量延迟
- **WHEN** 在设置页运行"延迟测试"
- **THEN** 显示测量到的附加延迟，超过 50ms 时给出调小缓冲区的建议

### Requirement: 防止重复出声
启用处理链路时，系统 MUST 确保用户只听到处理后的声音，不同时听到原始声音。

#### Scenario: macOS 输出设置
- **WHEN** macOS 上启用人声消除
- **THEN** 程序引导用户把系统输出设为 BlackHole（或通过多输出设备配置），并在检测到系统输出不是虚拟声卡时提示

#### Scenario: Windows 按应用输出
- **WHEN** Windows 上启用人声消除
- **THEN** 程序引导用户在"应用音量和设备首选项"中把本程序的输出设为 VB-Cable，处理后的声音通过 setSinkId 输出到真实音箱
