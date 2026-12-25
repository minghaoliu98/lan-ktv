// 告诉 LAN KTV 这个浏览器有没有登录 YouTube（只报"有/没有"，不读取账号内容）
chrome.runtime.sendMessage({ type: 'account', loggedIn: /(^|; )(SAPISID|__Secure-3PAPISID)=/.test(document.cookie) }).catch(() => {});
