## ADDED Requirements

### Requirement: 关键词搜索
服务器 SHALL 提供 `GET /api/search?q=<关键词>&page=<n>` 接口，通过内置 yt-dlp（`ytsearchN:`，`--flat-playlist`）返回视频列表；每条结果 MUST 包含 videoId、标题、频道名、时长、缩略图 URL。

#### Scenario: 正常搜索
- **WHEN** 手机端搜索"周杰伦 晴天"
- **THEN** 3 秒内返回最多 20 条结果，按 YouTube 搜索相关度排序

#### Scenario: 加载更多
- **WHEN** 用户滚动到结果底部
- **THEN** 手机端请求下一页，追加不重复的结果

#### Scenario: 搜索失败
- **WHEN** yt-dlp 进程超时（>10 秒）或返回错误
- **THEN** 接口返回错误码，手机端提示"搜索失败，请重试"，服务器保持可用

### Requirement: KTV 关键词增强
系统 SHALL 提供"只找 KTV/伴奏版"开关（默认开启）；开启时 MUST 在用户关键词后追加 "karaoke" 再搜索。

#### Scenario: 开关开启
- **WHEN** 开关开启且用户搜索"晴天"
- **THEN** 实际搜索词为"晴天 karaoke"

#### Scenario: 开关关闭
- **WHEN** 用户关闭开关后搜索"晴天"
- **THEN** 按原关键词搜索

### Requirement: 搜索联想词
服务器 SHALL 提供 `GET /api/suggest?q=` 接口，返回 YouTube 搜索联想词；联想失败 MUST 静默返回空列表，不影响搜索。

#### Scenario: 输入时联想
- **WHEN** 用户在搜索框输入并停顿 300ms
- **THEN** 下拉显示最多 8 条联想词，点击即搜索

### Requirement: YouTube 链接解析
系统 SHALL 从用户粘贴的文本中识别 YouTube 视频链接，支持 `youtube.com/watch?v=`、`youtu.be/`、`youtube.com/shorts/`、`m.youtube.com`、`music.youtube.com` 格式。

#### Scenario: 粘贴分享链接
- **WHEN** 用户在 YouTube App 点"分享 → 复制链接"后粘贴到点歌页
- **THEN** 页面解析出 videoId，显示该视频卡片及 Add to Queue / 插歌 按钮

#### Scenario: 无效文本
- **WHEN** 粘贴内容不包含可识别的 YouTube 链接
- **THEN** 提示"没有识别到 YouTube 链接"

### Requirement: 不可嵌入视频过滤
系统 SHALL 将播放时报嵌入错误（IFrame 错误码 101 / 150）的 videoId 记入黑名单；之后的搜索结果中 MUST 将这些视频标记为"无法播放"并排在最后。

#### Scenario: 再次搜到黑名单视频
- **WHEN** 搜索结果包含黑名单中的 videoId
- **THEN** 该结果显示灰色"无法播放"标记，Add to Queue 按钮禁用
