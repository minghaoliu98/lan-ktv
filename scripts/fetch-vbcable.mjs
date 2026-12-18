// 下载 VB-Audio 官方的 VB-Cable 驱动包，原样解压到 apps/desktop/resources/vbcable，打包时随安装程序分发。
// VB-Cable 是 VB-Audio 的捐赠软件（https://vb-cable.com），官方允许把驱动包原样随软件分发，
// 条件是让用户知道它的出处和捐赠方式（安装程序和设置窗口里都写明了）。
// 用法：npm run fetch:vbcable
import { mkdir, rm, writeFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const PACK = 'VBCABLE_Driver_Pack46.zip';
const URL_ = `https://download.vb-audio.com/Download_CABLE/${PACK}`;

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, 'apps', 'desktop', 'resources', 'vbcable');

process.stdout.write(`下载 ${URL_} ... `);
const res = await fetch(URL_, { redirect: 'follow' });
if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
console.log(`完成 (${(buf.length / 1e6).toFixed(2)} MB)`);

const zip = join(tmpdir(), `lan-ktv-${Date.now()}-${PACK}`);
await writeFile(zip, buf);
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
// Windows 10+ 和 macOS 自带的 tar（bsdtar）都能解 zip。
// Windows 上要指定系统的 tar.exe：Git Bash 里的 GNU tar 会把 "C:" 当成远程主机名
const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
execFileSync(tar, ['-xf', zip, '-C', outDir], { stdio: 'inherit' });
await rm(zip, { force: true });

const files = await readdir(outDir);
if (!files.includes('VBCABLE_Setup_x64.exe')) throw new Error(`驱动包里没有 VBCABLE_Setup_x64.exe：${files.join(', ')}`);
console.log(`已解压到 ${outDir}：${files.join(', ')}`);
