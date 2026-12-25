import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserCandidates, KtvBrowser } from '../services/browser';

test('优先用 Chrome，没有时用 Edge', () => {
  const list = browserCandidates('win32', { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86' });
  assert.equal(list[0].name, 'Chrome');
  assert.ok(list.findIndex((b) => b.name === 'Edge') > list.map((b) => b.name).lastIndexOf('Chrome'));
});

test('KTV 专用浏览器：独立配置目录、扩展复制到固定位置、装过扩展后有标记', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ktv-'));
  const bundled = join(dir, 'bundled');
  mkdirSync(bundled);
  writeFileSync(join(bundled, 'manifest.json'), '{}');
  const b = new KtvBrowser({ name: 'Chrome', path: 'x', extensionsUrl: '' }, join(dir, 'home'), bundled);
  assert.ok(existsSync(join(b.extensionDir, 'manifest.json')));
  assert.equal(b.extensionInstalled, false);
  b.markInstalled();
  assert.equal(b.extensionInstalled, true);
  const app = b.args('http://127.0.0.1:1/', true), normal = b.args('http://127.0.0.1:1/', false);
  assert.ok(app.includes('--app=http://127.0.0.1:1/'));
  assert.ok(!normal.some((a) => a.startsWith('--app=')));
  assert.ok(app[0].startsWith(`--user-data-dir=${join(dir, 'home')}`));
  // 远程调试端口会让 Google 拒绝登录，也不安全：不能加
  assert.ok(!app.some((a) => a.includes('remote-debugging')));
});
