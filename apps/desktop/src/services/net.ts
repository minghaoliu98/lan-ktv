import os from 'node:os';
import net from 'node:net';
import type { Server } from 'node:http';

export interface IpCandidate { name: string; address: string }

const VIRTUAL = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|docker|br-|veth|utun|tun|tap|tailscale|zerotier|vpn|loopback|bridge|awdl|llw/i;
const WIRED = /ethernet|以太网|^eth|^enp|^eno/i;
const WIFI = /wi-?fi|wlan|无线|^wl/i;

export function isPrivateIPv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

/** 列出私有 IPv4 候选，按 有线 > Wi-Fi > 其他 排序，排除虚拟网卡 */
export function lanCandidates(): IpCandidate[] {
  const list: (IpCandidate & { rank: number })[] = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (!addrs || VIRTUAL.test(name)) continue;
    for (const a of addrs) {
      if (a.family !== 'IPv4' || a.internal || !isPrivateIPv4(a.address)) continue;
      const rank = WIRED.test(name) ? 0 : WIFI.test(name) ? 1 : 2;
      list.push({ name, address: a.address, rank });
    }
  }
  return list.sort((a, b) => a.rank - b.rank).map(({ name, address }) => ({ name, address }));
}

export function pickIp(preferred: string | null): string | null {
  const c = lanCandidates();
  if (preferred && c.some((x) => x.address === preferred)) return preferred;
  return c[0]?.address ?? null;
}

/** 依次尝试端口，返回实际监听端口 */
export async function listenWithFallback(server: Server, ports: number[], host = '0.0.0.0'): Promise<number> {
  for (const port of ports) {
    const ok = await new Promise<boolean>((resolve, reject) => {
      const onErr = (e: NodeJS.ErrnoException) => {
        server.off('listening', onOk);
        if (e.code === 'EADDRINUSE' || e.code === 'EACCES') resolve(false);
        else reject(e);
      };
      const onOk = () => { server.off('error', onErr); resolve(true); };
      server.once('error', onErr);
      server.once('listening', onOk);
      server.listen(port, host);
    });
    if (ok) return port;
  }
  throw new Error(`端口 ${ports[0]}–${ports[ports.length - 1]} 都被占用`);
}

export function portRange(preferred: number | null): number[] {
  const base = Array.from({ length: 20 }, (_, i) => 8080 + i);
  return preferred && !base.includes(preferred) ? [preferred, ...base] : preferred ? [preferred, ...base.filter((p) => p !== preferred)] : base;
}

export function isLoopback(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/, '');
  return a === '127.0.0.1' || a === '::1' || net.isIP(a) === 0 && a === 'localhost';
}
