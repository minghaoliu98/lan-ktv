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
  UI_QR: 'ui:qr',
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  FAV_TOGGLE: 'fav:toggle',
  YT_ACCOUNT: 'yt:account',

  // 服务器 ↔ 播放器（KTV 专用浏览器里的扩展）
  PLAYER_LOAD: 'player:load',
  PLAYER_DO: 'player:do',
  PLAYER_EVENT: 'player:event',
  PLAYER_CONFIG: 'player:config', // 服务器 → 播放器：跳过广告、二维码、窗口位置
  PLAYER_WIN: 'player:win',       // 播放器 → 服务器：全屏变化、打开设置、窗口关闭、登录状态
} as const;
