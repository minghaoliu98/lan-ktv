<script setup lang="ts">
import type { Video } from '@shared/types';
import { addToQueue } from '../store';

const props = defineProps<{ video: Video }>();
const emit = defineEmits<{ close: [] }>();
// 手机上静音预览，不影响大屏
const src = `https://www.youtube-nocookie.com/embed/${props.video.videoId}?autoplay=1&mute=1&playsinline=1&rel=0`;

async function add(mode: 'append' | 'next') {
  await addToQueue(props.video, mode);
  emit('close');
}
</script>

<template>
  <div class="modal-bg" @click.self="emit('close')">
    <div class="pv">
      <iframe :src="src" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
      <div class="body">
        <h4>{{ video.title }}</h4>
        <p class="muted">{{ video.channel }} · 手机静音预览</p>
        <div class="row">
          <button class="btn red" style="flex:1" :disabled="video.playable === false" @click="add('append')">Add to Queue</button>
          <button class="btn" :disabled="video.playable === false" @click="add('next')">插歌</button>
          <button class="btn" @click="emit('close')">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pv { background: var(--bg); border-radius: 16px; overflow: hidden; width: 100%; max-width: 560px; }
iframe { width: 100%; aspect-ratio: 16 / 9; border: 0; display: block; background: #000; }
.body { padding: 12px; }
h4 { margin: 0 0 4px; font-weight: 500; }
p { margin: 0 0 12px; font-size: 13px; }
</style>
