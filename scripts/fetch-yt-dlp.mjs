// 下载最新 yt-dlp 二进制到 apps/desktop/resources/bin
// 用法：npm run fetch:ytdlp            （当前平台）
//       npm run fetch:ytdlp -- all      （win + mac 都下载，用于打包）
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const binDir = join(root, 'apps', 'desktop', 'resources', 'bin');
const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';

const targets = {
  win32: { asset: 'yt-dlp.exe', out: 'yt-dlp.exe' },
  darwin: { asset: 'yt-dlp_macos', out: 'yt-dlp' },
  linux: { asset: 'yt-dlp_linux', out: 'yt-dlp' },
};

const wantAll = process.argv.includes('all');
const list = wantAll ? ['win32', 'darwin'] : [process.platform];

await mkdir(binDir, { recursive: true });
for (const p of list) {
  const t = targets[p];
  if (!t) { console.warn(`跳过不支持的平台: ${p}`); continue; }
  const url = base + t.asset;
  process.stdout.write(`下载 ${url} ... `);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const outName = wantAll && p === 'darwin' ? 'yt-dlp' : t.out;
  const out = join(binDir, outName);
  await writeFile(out, buf);
  if (p !== 'win32') await chmod(out, 0o755);
  console.log(`完成 (${(buf.length / 1e6).toFixed(1)} MB) → ${out}`);
}
