import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KtvCore, type Store } from '../services/ktv';
import { parseYouTubeId, formatDuration } from '../shared/youtube';
import { isPrivateIPv4 } from '../services/net';
import type { QueueItem, Video } from '../shared/types';

function memStore(initial: QueueItem[] = []): Store & { saved: QueueItem[]; hist: QueueItem[]; black: string[] } {
  return {
    saved: initial, hist: [], black: [],
    saveQueue(items) { this.saved = items.slice(); },
    loadQueue() { return this.saved.slice(); },
    addHistory(it) { this.hist.push(it); },
    blacklist(id) { this.black.push(id); },
  };
}
const v = (id: string): Video => ({ videoId: id.padEnd(11, 'x'), title: id, channel: 'c', duration: 200, thumb: '' });

test('第一首点歌立即播放，后续排队', () => {
  const core = new KtvCore(memStore());
  const loads: string[] = [];
  core.on('player:load', ({ item }) => loads.push(item.title));
  const r1 = core.add(v('a'), 'u', 'append');
  assert.equal(r1.position, 0);
  assert.deepEqual(loads, ['a']);
  const r2 = core.add(v('b'), 'u', 'append');
  assert.equal(r2.position, 1);
  const r3 = core.add(v('c'), 'u', 'append');
  assert.equal(r3.position, 2);
  assert.equal(core.state().queue.length, 2);
});

test('插歌放到下一首', () => {
  const core = new KtvCore(memStore());
  core.add(v('a'), 'u', 'append');
  core.add(v('b'), 'u', 'append');
  core.add(v('c'), 'u', 'next');
  assert.deepEqual(core.state().queue.map((q) => q.title), ['c', 'b']);
});

test('重复点歌需要确认', () => {
  const core = new KtvCore(memStore());
  core.add(v('a'), 'u', 'append');
  core.add(v('b'), 'u', 'append');
  const dup = core.add(v('b'), 'u', 'append');
  assert.equal(dup.ok, false);
  assert.equal(dup.duplicateAt, 1);
  assert.equal(core.add(v('b'), 'u', 'append', true).ok, true);
});

test('删除、移动', () => {
  const core = new KtvCore(memStore());
  ['a', 'b', 'c', 'd'].forEach((x) => core.add(v(x), 'u', 'append'));
  const q = core.state().queue; // b c d
  core.move(q[2].queueId, 0);
  assert.deepEqual(core.state().queue.map((x) => x.title), ['d', 'b', 'c']);
  core.remove(q[0].queueId);
  assert.deepEqual(core.state().queue.map((x) => x.title), ['d', 'c']);
});

test('播完自动下一首，>30 秒才进历史', () => {
  const store = memStore();
  const core = new KtvCore(store);
  core.add(v('a'), 'u', 'append');
  core.add(v('b'), 'u', 'append');
  core.onPlayerEvent({ type: 'status', status: 'playing', position: 45, videoId: v('a').videoId });
  core.onPlayerEvent({ type: 'ended', videoId: v('a').videoId });
  assert.equal(core.state().nowPlaying?.title, 'b');
  assert.equal(store.hist.length, 1);
  core.onPlayerEvent({ type: 'status', status: 'playing', position: 10, videoId: v('b').videoId });
  core.command('skip');
  assert.equal(store.hist.length, 1);
  assert.equal(core.state().player.status, 'idle');
});

test('禁止嵌入错误：拉黑并跳过', () => {
  const store = memStore();
  const core = new KtvCore(store);
  const toasts: string[] = [];
  core.on('toast', (t) => toasts.push(t));
  core.add(v('a'), 'u', 'append');
  core.add(v('b'), 'u', 'append');
  core.onPlayerEvent({ type: 'error', code: 150, videoId: v('a').videoId });
  assert.deepEqual(store.black, [v('a').videoId]);
  assert.equal(core.state().nowPlaying?.title, 'b');
  assert.equal(toasts.length, 1);
});

test('重启恢复队列，不自动播放', () => {
  const store = memStore();
  const core = new KtvCore(store);
  ['a', 'b', 'c'].forEach((x) => core.add(v(x), 'u', 'append'));
  const core2 = new KtvCore(memStore(store.saved));
  assert.deepEqual(core2.state().queue.map((x) => x.title), ['a', 'b', 'c']);
  assert.equal(core2.state().player.status, 'resume');
  assert.equal(core2.state().nowPlaying, null);
  core2.command('play');
  assert.equal(core2.state().nowPlaying?.title, 'a');
});

test('YouTube 链接解析', () => {
  const id = 'dQw4w9WgXcQ';
  for (const s of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://m.youtube.com/watch?feature=share&v=${id}`,
    `https://youtu.be/${id}?si=abc`,
    `https://youtube.com/shorts/${id}`,
    `https://music.youtube.com/watch?v=${id}&list=RD`,
    `看看这个 https://youtu.be/${id} 好听`,
  ]) assert.equal(parseYouTubeId(s), id, s);
  assert.equal(parseYouTubeId('晴天 周杰伦'), null);
});

test('工具函数', () => {
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.ok(isPrivateIPv4('192.168.1.5'));
  assert.ok(isPrivateIPv4('172.20.0.1'));
  assert.ok(!isPrivateIPv4('8.8.8.8'));
  assert.ok(!isPrivateIPv4('172.32.0.1'));
});
