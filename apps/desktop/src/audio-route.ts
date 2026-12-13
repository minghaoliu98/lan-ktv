import type { BrowserWindow, WebFrameMain } from 'electron';

/**
 * 把 YouTube iframe 里的 <video> 声音直接送到虚拟声卡（CABLE Input / BlackHole），
 * 这样不用改系统默认输出，也不会和处理后的声音重复。
 *
 * 浏览器里网页碰不到跨域 iframe，但 Electron 主进程可以在任意 frame 里执行脚本。
 * 失败时返回 ok:false，由上层提示用户手动设置系统/应用输出。
 */
const SCRIPT = (enable: boolean) => `(async (enable) => {
  const want = /CABLE Input|BlackHole/i;
  const vids = () => Array.from(document.querySelectorAll('video'));
  try {
    let sink = '', label = '';
    if (enable) {
      let devs = await navigator.mediaDevices.enumerateDevices();
      if (!devs.some(d => d.kind === 'audiooutput' && d.label)) {
        try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); } catch (e) {}
        devs = await navigator.mediaDevices.enumerateDevices();
      }
      const out = devs.find(d => d.kind === 'audiooutput' && want.test(d.label) && d.deviceId !== 'default' && d.deviceId !== 'communications');
      if (!out) return { ok: false, error: 'no-virtual-output' };
      sink = out.deviceId; label = out.label;
    }
    window.__ktvSink = sink;
    const apply = async (v) => {
      if (typeof v.setSinkId === 'function' && v.sinkId !== window.__ktvSink) await v.setSinkId(window.__ktvSink);
    };
    for (const v of vids()) await apply(v);
    if (!window.__ktvObs) {
      window.__ktvObs = new MutationObserver(() => vids().forEach(v => apply(v).catch(() => {})));
      window.__ktvObs.observe(document.documentElement, { childList: true, subtree: true });
    }
    return { ok: true, label, count: vids().length };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
})(${enable ? 'true' : 'false'})`;

function youtubeFrames(win: BrowserWindow): WebFrameMain[] {
  try {
    return win.webContents.mainFrame.framesInSubtree.filter((f) => /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//.test(f.url));
  } catch {
    return [];
  }
}

export interface RouteResult { ok: boolean; error?: string; label?: string; frames: number }

export async function routeYouTubeAudio(win: BrowserWindow | null, enable: boolean): Promise<RouteResult> {
  if (!win || win.isDestroyed()) return { ok: false, error: 'no-window', frames: 0 };
  const frames = youtubeFrames(win);
  if (!frames.length) return { ok: false, error: 'no-frame', frames: 0 };
  let last: RouteResult = { ok: false, frames: frames.length };
  for (const f of frames) {
    try {
      const r = (await f.executeJavaScript(SCRIPT(enable), true)) as Partial<RouteResult> | null;
      last = { ok: false, ...r, frames: frames.length };
    } catch (e: any) {
      last = { ok: false, error: String(e?.message ?? e), frames: frames.length };
    }
  }
  return last;
}
