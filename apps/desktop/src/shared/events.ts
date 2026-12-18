// Socket.IO 事件名（各端共用）
export const EV = {
  // 服务器 → 客户端
  STATE: 'state',
  TOAST: 'toast',
  SETTINGS: 'settings',
  AUTH: 'auth',

  // 手机 → 服务器
  QUEUE_ADD: 'queue:add',
  QUEUE_REMOVE: 'queue:remove',
  QUEUE_MOVE: 'queue:move',
  PLAYER_CMD: 'player:cmd',
  AUDIO_MODE: 'audio:mode',
  UI_QR: 'ui:qr',
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  FAV_TOGGLE: 'fav:toggle',
  YT_ACCOUNT: 'yt:account',

  // 服务器 ↔ 播放器窗口
  PLAYER_LOAD: 'player:load',
  PLAYER_DO: 'player:do',
  PLAYER_EVENT: 'player:event',

  // 服务器 ↔ 音频处理窗口
  AUDIO_CONFIG: 'audio:config',
  AUDIO_REPORT: 'audio:report',
} as const;
