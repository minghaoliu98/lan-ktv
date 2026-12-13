<script setup lang="ts">
import { ref } from 'vue';
import type { Video } from '@shared/types';
import { formatDuration } from '@shared/youtube';
import { addToQueue, toggleFav } from '../store';

const props = defineProps<{ video: Video; extra?: string }>();
const emit = defineEmits<{ preview: [Video] }>();
const busy = ref(false);
const fav = ref<boolean | null>(null);

async function add(mode: 'append' | 'next') {
  if (busy.value) return;
  busy.value = true;
  try { await addToQueue(props.video, mode); } finally { busy.value = false; }
}
async function star() {
  const r = await toggleFav(props.video);
  if (r.ok) fav.value = r.favorite;
}
</script>

<template>
  <article class="vc" :class="{ dead: video.playable === false }">
    <button class="thumb" @click="emit('preview', video)" aria-label="预览">
      <img :src="video.thumb" loading="lazy" alt="" />
      <span v-if="video.duration" class="dur">{{ formatDuration(video.duration) }}</span>
      <span v-if="video.playable === false" class="dead-tag">无法播放</span>
    </button>
    <div class="meta">
      <h4>{{ video.title }}</h4>
      <p class="muted">{{ video.channel }}<template v-if="extra"> · {{ extra }}</template></p>
      <div class="actions">
        <button class="btn red" :disabled="busy || video.playable === false" @click="add('append')">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M14 10H3v2h11v-2zm0-4H3v2h11V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM3 16h7v-2H3v2z"/></svg>
          Add to Queue
        </button>
        <button class="btn" :disabled="busy || video.playable === false" @click="add('next')">插歌</button>
        <button class="btn icon" :aria-label="fav ? '取消收藏' : '收藏'" @click="star">{{ fav ? '★' : '☆' }}</button>
      </div>
    </div>
  </article>
</template>

<style scoped>
.vc { margin-bottom: 18px; }
.thumb { display: block; position: relative; width: 100%; aspect-ratio: 16 / 9; padding: 0; background: #000; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.dur { position: absolute; right: 8px; bottom: 8px; background: rgba(0,0,0,.8); color: #fff; font-size: 12px; font-weight: 600; padding: 1px 4px; border-radius: 4px; }
.dead-tag { position: absolute; left: 8px; top: 8px; background: #555; color: #fff; font-size: 12px; padding: 2px 6px; border-radius: 4px; }
.dead .thumb img { filter: grayscale(1) brightness(.6); }
.meta { padding: 10px 12px 0; }
h4 { margin: 0 0 4px; font-size: 15px; font-weight: 500; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
p { margin: 0 0 8px; font-size: 12.5px; }
.actions { display: flex; gap: 8px; }
.actions .btn { height: 36px; min-height: 44px; }
.actions .btn.red { flex: 1; }
.actions .icon { padding: 0; width: 44px; font-size: 18px; }
@media (min-width: 640px) { .vc { display: flex; gap: 12px; padding: 0 12px; } .thumb { width: 45%; flex-shrink: 0; border-radius: 12px; } .meta { padding: 0; flex: 1; } }
</style>
