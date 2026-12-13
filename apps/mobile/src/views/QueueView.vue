<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Sortable from 'sortablejs';
import { formatDuration } from '@shared/youtube';
import { moveItem, removeItem, store } from '../store';

const now = computed(() => store.state?.nowPlaying ?? null);
const queue = computed(() => store.state?.queue ?? []);
const player = computed(() => store.state?.player);
const progress = computed(() => {
  const p = player.value;
  return p && p.duration ? Math.min(100, (p.position / p.duration) * 100) : 0;
});
const statusText = computed(() => ({
  idle: '空闲', resume: '等待继续', loading: '加载中', playing: '正在播放', paused: '已暂停', buffering: '缓冲中', stalled: '网络中断',
}[player.value?.status ?? 'idle']));

const listEl = ref<HTMLElement | null>(null);
let sortable: Sortable | null = null;
let dragging = false;

onMounted(() => {
  if (!listEl.value) return;
  sortable = Sortable.create(listEl.value, {
    handle: '.handle',
    animation: 150,
    delay: 0,
    onStart: () => { dragging = true; },
    onEnd: async (e) => {
      dragging = false;
      const id = (e.item as HTMLElement).dataset.id;
      if (id == null || e.oldIndex === e.newIndex || e.newIndex == null) return;
      // 把 DOM 还原，让 Vue 按服务器状态重新渲染
      const parent = e.from;
      parent.removeChild(e.item);
      parent.insertBefore(e.item, parent.children[e.oldIndex!] ?? null);
      await moveItem(id, e.newIndex);
    },
  });
});
onBeforeUnmount(() => sortable?.destroy());
watch(queue, async () => { if (dragging) await nextTick(); });

function mine(name: string) { return !!store.nickname && name === store.nickname; }
</script>

<template>
  <div class="page">
    <h2 class="section-title">正在播放</h2>
    <div v-if="now" class="now card">
      <img :src="now.thumb" alt="" />
      <div class="info">
        <strong>{{ now.title }}</strong>
        <span class="muted">{{ now.requestedBy }} · {{ statusText }}</span>
        <div class="bar"><i :style="{ width: progress + '%' }"></i></div>
        <span class="muted small">{{ formatDuration(player?.position) }} / {{ formatDuration(player?.duration || now.duration) }}</span>
      </div>
    </div>
    <p v-else class="empty" style="padding:16px">
      {{ store.state?.player.status === 'resume' ? '上次的歌单已恢复，到「遥控」按 ▶ 继续' : '还没有歌在播放' }}
    </p>

    <h2 class="section-title">已点 {{ queue.length }} 首</h2>
    <ol ref="listEl" class="queue">
      <li v-for="(it, i) in queue" :key="it.queueId" :data-id="it.queueId" :class="{ mine: mine(it.requestedBy) }">
        <span class="handle" aria-label="拖动排序">⋮⋮</span>
        <span class="idx">{{ i + 1 }}</span>
        <img :src="it.thumb" alt="" />
        <div class="info">
          <strong>{{ it.title }}</strong>
          <span class="muted">{{ it.requestedBy }}<template v-if="it.duration"> · {{ formatDuration(it.duration) }}</template></span>
        </div>
        <button v-if="i > 0" class="op" aria-label="置顶" @click="moveItem(it.queueId, 0)">⤒</button>
        <button class="op del" aria-label="删除" @click="removeItem(it.queueId)">✕</button>
      </li>
    </ol>
    <p v-if="!queue.length" class="empty">队列是空的，去「点歌」加几首吧</p>
  </div>
</template>

<style scoped>
.now { display: flex; gap: 12px; align-items: center; }
.now img { width: 120px; aspect-ratio: 16/9; object-fit: cover; border-radius: 8px; }
.info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.info strong { font-weight: 500; font-size: 14px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.info .muted { font-size: 12px; }
.small { font-size: 11px !important; }
.bar { height: 3px; background: var(--line); border-radius: 2px; overflow: hidden; margin-top: 4px; }
.bar i { display: block; height: 100%; background: var(--accent); }
.queue { list-style: none; margin: 0; padding: 0; }
.queue li { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 0; border-bottom: 1px solid var(--line); background: var(--bg); }
.queue li.mine { background: color-mix(in srgb, var(--accent) 10%, var(--bg)); }
.handle { width: 32px; text-align: center; color: var(--fg2); font-size: 18px; touch-action: none; cursor: grab; align-self: stretch; display: flex; align-items: center; justify-content: center; }
.idx { width: 18px; text-align: center; color: var(--fg2); font-size: 13px; }
.queue img { width: 80px; aspect-ratio: 16/9; object-fit: cover; border-radius: 6px; }
.op { color: var(--fg2); font-size: 18px; }
.del { color: var(--accent); }
</style>
