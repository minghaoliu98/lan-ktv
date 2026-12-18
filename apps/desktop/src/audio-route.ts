import type { WebContents } from 'electron';

/**
 * 把 YouTube 播放页（<webview>）里 <video> 的声音直接送到虚拟声卡（CABLE Input / BlackHole），
 * 这样不用改系统默认输出，也不会和处理后的声音重复。
 *
 * Electron 主进程可以在 webview 页面里执行脚本。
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

export interface RouteResult { ok: boolean; error?: string; label?: string; frames: number }

export async function routeYouTubeAudio(guest: WebContents | null, enable: boolean): Promise<RouteResult> {
  if (!guest || guest.isDestroyed()) return { ok: false, error: 'no-frame', frames: 0 };
  if (!/^https:\/\/(www|m)\.youtube\.com\//.test(guest.getURL())) return { ok: false, error: 'no-frame', frames: 0 };
  try {
    const r = (await guest.mainFrame.executeJavaScript(SCRIPT(enable), true)) as Partial<RouteResult> | null;
    return { ok: false, ...r, frames: 1 };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e), frames: 1 };
  }
}
