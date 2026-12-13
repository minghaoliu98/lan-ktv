// AudioWorklet：分频中置声道相减（伴唱）+ 原唱直通 + 单声道检测
export {};

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(); }
declare function registerProcessor(name: string, ctor: unknown): void;

/** RBJ biquad（直接 II 转置型） */
class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private z1 = 0; private z2 = 0;

  set(type: 'lp' | 'hp', freq: number, fs: number) {
    const w0 = (2 * Math.PI * Math.min(freq, fs * 0.45)) / fs;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.SQRT1_2); // Q = 0.7071（Butterworth）
    const a0 = 1 + alpha;
    if (type === 'lp') {
      this.b0 = (1 - cos) / 2 / a0; this.b1 = (1 - cos) / a0; this.b2 = this.b0;
    } else {
      this.b0 = (1 + cos) / 2 / a0; this.b1 = -(1 + cos) / a0; this.b2 = this.b0;
    }
    this.a1 = (-2 * cos) / a0; this.a2 = (1 - alpha) / a0;
  }

  run(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/** Linkwitz-Riley 4 阶 = 两个 Butterworth 2 阶串联 */
class LR4 {
  private s1 = new Biquad(); private s2 = new Biquad();
  set(type: 'lp' | 'hp', f: number, fs: number) { this.s1.set(type, f, fs); this.s2.set(type, f, fs); }
  run(x: number) { return this.s2.run(this.s1.run(x)); }
}

class VocalRemover extends AudioWorkletProcessor {
  private lowL = new LR4(); private lowR = new LR4();
  private highL = new LR4(); private highR = new LR4();
  private mix = 0;       // 0 = 原唱，1 = 伴唱
  private target = 0;
  private step: number;
  // 单声道检测（2 秒窗口）
  private dAcc = 0; private sAcc = 0; private n = 0;
  private mono = false;
  private win: number;

  constructor() {
    super();
    this.step = 1 / (0.02 * sampleRate); // 20ms 交叉淡化
    this.win = Math.round(2 * sampleRate);
    this.setBands(200, 5000);
    this.port.onmessage = (e: MessageEvent) => {
      const d = e.data ?? {};
      if (d.mode) this.target = d.mode === 'karaoke' ? 1 : 0;
      if (d.lowHz || d.highHz) this.setBands(d.lowHz ?? 200, d.highHz ?? 5000);
    };
  }

  private setBands(lo: number, hi: number) {
    this.lowL.set('lp', lo, sampleRate); this.lowR.set('lp', lo, sampleRate);
    this.highL.set('hp', hi, sampleRate); this.highR.set('hp', hi, sampleRate);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) return true;
    const inL = input[0];
    const inR = input[1] ?? input[0];
    const outL = output[0];
    const outR = output[1] ?? output[0];

    for (let i = 0; i < inL.length; i++) {
      const l = inL[i];
      const r = inR[i];

      // 低频 / 高频保持立体声，中频做 L−R
      const lowL = this.lowL.run(l), lowR = this.lowR.run(r);
      const hiL = this.highL.run(l), hiR = this.highR.run(r);
      const midL = l - lowL - hiL;
      const midR = r - lowR - hiR;
      const side = (midL - midR) * 0.5;
      const wetL = lowL + hiL + side;
      const wetR = lowR + hiR - side;

      if (this.mix < this.target) this.mix = Math.min(this.target, this.mix + this.step);
      else if (this.mix > this.target) this.mix = Math.max(this.target, this.mix - this.step);
      const m = this.mix;
      outL[i] = l * (1 - m) + wetL * m;
      outR[i] = r * (1 - m) + wetR * m;

      const d = l - r, s = l + r;
      this.dAcc += d * d; this.sAcc += s * s; this.n++;
    }

    if (this.n >= this.win) {
      const loud = this.sAcc / this.n > 1e-6; // 静音时不判断
      if (loud) {
        const mono = Math.sqrt(this.dAcc / this.sAcc) < 0.02;
        if (mono !== this.mono) { this.mono = mono; this.port.postMessage({ mono }); }
      }
      this.dAcc = 0; this.sAcc = 0; this.n = 0;
    }
    return true;
  }
}

registerProcessor('vocal-remover', VocalRemover);
