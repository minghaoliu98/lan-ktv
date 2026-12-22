import { spawnSync, execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';

/**
 * Windows：打开程序时把系统默认播放设备切到 CABLE Input，退出时切回原来的设备（比如 NVIDIA 的 HDMI 音频）。
 * 原设备的 id 写进 stateFile，程序崩溃没来得及还原时，下次启动/退出仍能切回去。
 * 用 PowerShell 现场编译一小段 C#（Windows 自带 IMMDeviceEnumerator / IPolicyConfig），不需要额外的程序。
 */

const CS = `
using System;
using System.Runtime.InteropServices;
public static class KtvAudio {
  [StructLayout(LayoutKind.Sequential)] struct PK { public Guid f; public int p; }
  [StructLayout(LayoutKind.Sequential)] struct PV { public ushort vt, r1, r2, r3; public IntPtr a, b; }
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IEnum { int EnumAudioEndpoints(int flow, int mask, out IColl c); int GetDefaultAudioEndpoint(int flow, int role, out IDev d); }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IColl { int GetCount(out uint n); int Item(uint i, out IDev d); }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDev { int Activate(); int OpenPropertyStore(int acc, out IProps p); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); }
  [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IProps { int GetCount(); int GetAt(); int GetValue(ref PK k, out PV v); }
  [Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPolicy {
    int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j();
    int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class CEnum {}
  [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class CPolicy {}
  static string Name(IDev d) {
    IProps p; d.OpenPropertyStore(0, out p);
    PK k = new PK { f = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), p = 14 };
    PV v; p.GetValue(ref k, out v);
    return v.vt == 31 ? Marshal.PtrToStringUni(v.a) : "";
  }
  public static string List() {
    IEnum e = (IEnum)new CEnum();
    IDev def; string defId = "";
    if (e.GetDefaultAudioEndpoint(0, 1, out def) == 0) def.GetId(out defId);
    IColl c; e.EnumAudioEndpoints(0, 1, out c);
    uint n; c.GetCount(out n);
    var sb = new System.Text.StringBuilder();
    for (uint i = 0; i < n; i++) {
      IDev d; c.Item(i, out d); string id; d.GetId(out id);
      sb.Append(id).Append('\\t').Append(Name(d)).Append('\\t').Append(id == defId ? "1" : "0").Append('\\n');
    }
    return sb.ToString();
  }
  public static void Set(string id) {
    IPolicy p = (IPolicy)new CPolicy();
    for (int r = 0; r < 3; r++) Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(id, r));
  }
}`;

interface Device { id: string; name: string; isDefault: boolean }

function psArgs(body: string) {
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -TypeDefinition @'\n${CS}\n'@; ${body}`;
  return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
}

function parse(out: string): Device[] {
  return out.split('\n').map((l) => l.trim().split('\t')).filter((p) => p.length === 3)
    .map(([id, name, d]) => ({ id, name, isDefault: d === '1' }));
}

function listAsync(): Promise<Device[]> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', psArgs('[KtvAudio]::List()'), { windowsHide: true, timeout: 20000 }, (err, stdout) => {
      if (err) reject(err); else resolve(parse(String(stdout)));
    });
  });
}

function setAsync(id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', psArgs(`[KtvAudio]::Set('${id.replace(/'/g, "''")}')`), { windowsHide: true, timeout: 20000 },
      (err) => (err ? reject(err) : resolve()));
  });
}

const isCable = (d: Device) => /CABLE Input/i.test(d.name);

export interface SwitchResult { switched: boolean; previous?: string; error?: string }

/** 切到 CABLE Input；previous 是原来默认设备的名字（伴唱处理后的声音从它播出） */
export async function switchDefaultToCable(stateFile: string): Promise<SwitchResult> {
  if (process.platform !== 'win32') return { switched: false };
  try {
    const devs = await listAsync();
    const cable = devs.find(isCable);
    if (!cable) return { switched: false, error: '没有找到 CABLE Input' };
    const cur = devs.find((d) => d.isDefault);
    let prev: Device | undefined;
    // 上次没正常还原（崩溃/强制结束）：沿用记下的原设备
    if (existsSync(stateFile)) {
      try { const id = JSON.parse(readFileSync(stateFile, 'utf8')).id; prev = devs.find((d) => d.id === id); } catch { /* ignore */ }
    }
    if (!prev && cur && !isCable(cur)) prev = cur;
    if (!prev) prev = devs.find((d) => !isCable(d) && /NVIDIA/i.test(d.name)) ?? devs.find((d) => !isCable(d));
    if (prev) writeFileSync(stateFile, JSON.stringify({ id: prev.id, name: prev.name }));
    if (!cur || cur.id !== cable.id) await setAsync(cable.id);
    return { switched: true, previous: prev?.name };
  } catch (e: any) {
    return { switched: false, error: String(e?.message ?? e) };
  }
}

/** 退出时同步执行（最多等几秒），切回原来的设备 */
export function restoreDefault(stateFile: string): void {
  if (process.platform !== 'win32' || !existsSync(stateFile)) return;
  try {
    const { id } = JSON.parse(readFileSync(stateFile, 'utf8'));
    if (id) {
      const r = spawnSync('powershell.exe', psArgs(`[KtvAudio]::Set('${String(id).replace(/'/g, "''")}')`), { windowsHide: true, timeout: 15000 });
      if (r.status !== 0) return; // 失败就保留 stateFile，下次退出再试
    }
    unlinkSync(stateFile);
  } catch { /* ignore */ }
}
