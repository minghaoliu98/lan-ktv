import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 播放画面用电脑上真正的 Chrome（没有就用 Edge），由随程序附带的扩展遥控。
// 不能用 Electron 自带的浏览器：YouTube 会在播放约 45 秒后中断视频流，Google 也不允许在里面登录。
// 浏览器用 KTV 专用的配置目录，和用户平时用的 Chrome（书签、账号、扩展）完全分开。

export interface Browser { name: 'Chrome' | 'Edge'; path: string; extensionsUrl: string }

export function browserCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Browser[] {
  const list = (name: Browser['name'], paths: string[]) =>
    paths.map((path) => ({ name, path, extensionsUrl: name === 'Chrome' ? 'chrome://extensions' : 'edge://extensions' }));
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return [
      ...list('Chrome', roots.map((r) => join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'))),
      ...list('Edge', roots.map((r) => join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))),
    ];
  }
  if (platform === 'darwin') {
    return [
      ...list('Chrome', ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']),
      ...list('Edge', ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']),
    ];
  }
  return list('Chrome', ['/usr/bin/google-chrome']);
}

export const findBrowser = () => browserCandidates(process.platform, process.env).find((b) => existsSync(b.path)) ?? null;

export class KtvBrowser {
  readonly extensionDir: string;
  private profileDir: string;
  private marker: string;

  /** home：KTV 专用目录；bundledExtension：随程序附带的扩展 */
  constructor(readonly browser: Browser, home: string, bundledExtension: string, private extraArgs: string[] = []) {
    this.extensionDir = join(home, 'extension');
    this.profileDir = join(home, browser.name === 'Chrome' ? 'chrome' : 'edge');
    this.marker = join(this.profileDir, 'ktv-extension-installed');
    mkdirSync(this.profileDir, { recursive: true });
    // 浏览器记住的是扩展文件夹的路径：每次启动复制到固定位置，程序升级或换安装目录后不用重装扩展
    rmSync(this.extensionDir, { recursive: true, force: true });
    cpSync(bundledExtension, this.extensionDir, { recursive: true });
  }

  get extensionInstalled(): boolean { return existsSync(this.marker); }
  markInstalled(): void { if (!this.extensionInstalled) writeFileSync(this.marker, ''); }

  /** app：没有地址栏和标签页的窗口；否则是普通窗口（装扩展、登录时用） */
  args(url: string, app: boolean): string[] {
    return [
      `--user-data-dir=${this.profileDir}`,
      '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--hide-crash-restore-bubble',
      // 自动播放；窗口被挡住时计时器也不能变慢
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      ...this.extraArgs,
      ...(app ? [`--app=${url}`] : ['--new-window', url]),
    ];
  }

  open(url: string, app: boolean): ChildProcess {
    return spawn(this.browser.path, this.args(url, app), { stdio: 'ignore' });
  }
}
