// 编译渲染进程脚本（无模块的普通脚本），并复制 html/css 到 dist/renderer
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const src = join(root, 'src', 'renderer');
const out = join(root, 'dist', 'renderer');
mkdirSync(out, { recursive: true });

const require = createRequire(import.meta.url);
const tsc = require.resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '-p', join(src, 'tsconfig.json')], { stdio: 'inherit' });

for (const dir of readdirSync(src, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  cpSync(join(src, dir.name), join(out, dir.name), {
    recursive: true,
    filter: (p) => !p.endsWith('.ts'),
  });
}
console.log('renderer → dist/renderer');

// 浏览器扩展：版本号跟随程序，并带上 Socket.IO 客户端
const ext = join(root, 'dist', 'extension');
cpSync(join(root, 'extension'), ext, { recursive: true });
const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
manifest.version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
writeFileSync(join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2));
const client = join(dirname(require.resolve('socket.io-client/package.json')), 'dist', 'socket.io.esm.min.js');
writeFileSync(join(ext, 'socket.io.esm.min.js'), readFileSync(client, 'utf8').replace(/\n\/\/# sourceMappingURL=.*/, ''));
console.log('extension → dist/extension');
