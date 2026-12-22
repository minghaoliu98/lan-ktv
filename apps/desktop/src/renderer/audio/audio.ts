// 隐藏的音频处理窗口：虚拟声卡输入 → AudioWorklet → 真实音箱
export {};
declare const io: any;

interface Config { mode: 'original' | 'karaoke'; lowHz: number; highHz: number; outputDeviceId: string; preferLabel?: string; active: boolean }

const VIRTUAL_IN = /CABLE Output|BlackHole/i;
const VIRTUAL_ANY = /CABLE|BlackHole|VB-Audio/i;

const token = new URLSearchParams(location.search).get('token') ?? '';
const socket = io({ auth: { role: 'audio', token } });
const logEl = document.getElementById('log')!;
const log = (...a: unknown[]) => { logEl.textContent += a.join(' ') + '\n'; console.log(...a); };

let cfg: Config = { mode: 'original', lowHz: 200, highHz: 5000, outputDeviceId: '', active: false };
let ctx: AudioContext | null = null;
let node: AudioWorkletNode | null = null;
let gain: GainNode | null = null;
let stream: MediaStream | null = null;
let mono = false;
let report = {
  available: false,
  outputs: [] as { id: string; label: string }[],
  defaultIsVirtual: false,
  mono: false,
  latencyMs: null as number | null,
  error: null as string | null,
};
let starting = false;

function send() { socket.emit('audio:report', { ...report, mono }); }

async function unlockLabels() {
  const devs = await navigator.mediaDevices.enumerateDevices();
  if (devs.some((d) => d.label)) return devs;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch (e) { log('麦克风权限被拒绝', e); }
  return navigator.mediaDevices.enumerateDevices();
}

let defaultLabel = '';

/** 总是选一个明确的真实设备：避免"按应用输出到虚拟声卡"或默认设备是虚拟声卡时声音绕回去 */
function resolveSink(): string {
  const real = report.outputs;
  if (cfg.outputDeviceId && real.some((d) => d.id === cfg.outputDeviceId)) return cfg.outputDeviceId;
  // 程序把系统默认切到了 CABLE Input：用切换前的默认设备
  const prefer = cfg.preferLabel && real.find((d) => d.label === cfg.preferLabel);
  if (prefer) return prefer.id;
  const plain = defaultLabel.replace(/^(Default|默认值?|預設)\s*[-–]\s*/i, '');
  const same = real.find((d) => d.label === plain);
  return same?.id ?? real[0]?.id ?? '';
}

async function stop() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  try { await ctx?.close(); } catch { /* ignore */ }
  ctx = null; node = null; gain = null;
}

async function start() {
  if (starting) return;
  starting = true;
  try {
    await stop();
    const devs = await unlockLabels();
    const outputs = devs.filter((d) => d.kind === 'audiooutput');
    const defOut = outputs.find((d) => d.deviceId === 'default');
    const defaultIsVirtual = !!defOut && VIRTUAL_ANY.test(defOut.label);
    report.outputs = outputs
      .filter((d) => !VIRTUAL_ANY.test(d.label) && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d) => ({ id: d.deviceId, label: d.label || '未命名设备' }));
    report.defaultIsVirtual = defaultIsVirtual;
    defaultLabel = defOut?.label ?? '';

    const input = devs.find((d) => d.kind === 'audioinput' && VIRTUAL_IN.test(d.label) && d.deviceId !== 'default' && d.deviceId !== 'communications');
    if (!input) {
      report.available = false;
      report.error = null;
      log('未找到虚拟声卡输入');
      return send();
    }

    ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
    await ctx.audioWorklet.addModule('vocal-remover.js');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: input.deviceId },
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        channelCount: 2, sampleRate: 48000,
      } as MediaTrackConstraints,
    });
    const src = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'vocal-remover', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
    });
    node.port.onmessage = (e) => { if (typeof e.data?.mono === 'boolean') { mono = e.data.mono; send(); } };
    gain = ctx.createGain();
    gain.gain.value = cfg.active ? 1 : 0;
    src.connect(node).connect(gain).connect(ctx.destination);

    const sink = resolveSink();
    const anyCtx = ctx as any;
    if (typeof anyCtx.setSinkId !== 'function') throw new Error('当前环境不支持选择输出设备');
    if (!sink) throw new Error('没有找到真实的音箱/耳机输出设备');
    await anyCtx.setSinkId(sink);
    await ctx.resume();

    applyConfig();
    const trackLatency = (stream.getAudioTracks()[0]?.getSettings() as any)?.latency ?? 0;
    report.latencyMs = Math.round(((ctx.baseLatency || 0) + (anyCtx.outputLatency || 0) + trackLatency) * 1000);
    report.available = true;
    report.error = null;
    log('音频链路已启动', input.label, '→', report.outputs.find((o) => o.id === sink)?.label ?? sink, `${report.latencyMs}ms`);
  } catch (e: any) {
    log('启动失败', e);
    report.available = false;
    report.error = `人声消除启动失败：${e?.message ?? e}`;
    await stop();
  } finally {
    starting = false;
    send();
  }
}

function applyConfig() {
  node?.port.postMessage({ mode: cfg.mode, lowHz: cfg.lowHz, highHz: cfg.highHz });
  if (gain && ctx) {
    // 播放器声音没进虚拟声卡时静音输出，避免两路声音同时出
    gain.gain.setTargetAtTime(cfg.active ? 1 : 0, ctx.currentTime, 0.01);
  }
}

socket.on('connect', () => { start(); });
socket.on('audio:config', async (c: Config) => {
  const outChanged = c.outputDeviceId !== cfg.outputDeviceId || (c.preferLabel ?? '') !== (cfg.preferLabel ?? '');
  cfg = { ...cfg, ...c };
  if (outChanged && ctx) {
    const anyCtx = ctx as any;
    const sink = resolveSink();
    try { await anyCtx.setSinkId?.(sink); } catch (e) { log('切换输出设备失败', e); }
  }
  applyConfig();
});

let devTimer: number | null = null;
navigator.mediaDevices.addEventListener('devicechange', () => {
  if (devTimer) clearTimeout(devTimer);
  devTimer = window.setTimeout(start, 1000);
});
