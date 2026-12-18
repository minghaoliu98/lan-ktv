<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { cmd, setAudioMode, setShowQr, store } from '../store';

const st = computed(() => store.state);
const playing = computed(() => st.value?.player.status === 'playing');
const hasSong = computed(() => !!st.value?.nowPlaying || (st.value?.queue.length ?? 0) > 0);
const audio = computed(() => st.value?.audio);

// 音量：拖动时本地显示，松手/停顿后发送
const vol = ref(80);
let dragging = false;
watch(() => st.value?.player.volume, (v) => { if (!dragging && typeof v === 'number') vol.value = v; }, { immediate: true });
let volTimer: number | undefined;
function onVol() {
  dragging = true;
  clearTimeout(volTimer);
  volTimer = window.setTimeout(() => { cmd('volume', vol.value); dragging = false; }, 150);
}

function toggleKaraoke() {
  if (!audio.value?.available) return;
  setAudioMode(audio.value.mode === 'karaoke' ? 'original' : 'karaoke');
}
</script>

<template>
  <div class="page">
    <h2 class="section-title">遥控</h2>
    <div class="card np">
      <template v-if="st?.nowPlaying">
        <strong>{{ st.nowPlaying.title }}</strong>
        <span class="muted">{{ st.nowPlaying.requestedBy }}</span>
      </template>
      <span v-else class="muted">{{ st?.player.status === 'resume' ? '上次的歌单已恢复，按 ▶ 继续' : '没有歌在播放' }}</span>
    </div>

    <div class="pad">
      <button class="big" :disabled="!hasSong" aria-label="重唱" @click="cmd('restart')">
        <svg viewBox="0 0 24 24"><path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/></svg>
        <span>重唱</span>
      </button>
      <button class="big main" :disabled="!hasSong" :aria-label="playing ? '暂停' : '播放'" @click="cmd('toggle')">
        <svg v-if="playing" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
        <svg v-else viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
      </button>
      <button class="big" :disabled="!hasSong" aria-label="切歌" @click="cmd('skip')">
        <svg viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>
        <span>切歌</span>
      </button>
    </div>

    <div class="card">
      <div class="row">
        <button class="mute" :aria-label="st?.player.muted ? '取消静音' : '静音'" @click="cmd('mute')">{{ st?.player.muted ? '🔇' : '🔊' }}</button>
        <input v-model.number="vol" type="range" min="0" max="100" step="1" class="slider" @input="onVol" />
        <span class="val">{{ vol }}</span>
      </div>
    </div>

    <div class="card">
      <div class="row between">
        <div>
          <strong>伴唱（消除人声）</strong>
          <p class="muted desc">
            <template v-if="!audio?.available">{{ audio?.message || '电脑端未启用人声消除' }}</template>
            <template v-else-if="!audio.routed">{{ audio.message || '播放器声音没有接到虚拟声卡' }}</template>
            <template v-else>{{ audio.mode === 'karaoke' ? '已开启 · 主唱人声减弱' : '原唱' }}<template v-if="audio.latencyMs != null"> · 延迟 {{ audio.latencyMs }}ms</template></template>
          </p>
        </div>
        <button class="switch" :class="{ on: audio?.mode === 'karaoke' }" :disabled="!audio?.available" @click="toggleKaraoke" aria-label="伴唱开关"><i></i></button>
      </div>
    </div>

    <div class="card">
      <div class="row between">
        <div>
          <strong>大屏显示二维码</strong>
          <p class="muted desc">播放时在角落显示（待机画面总会显示）</p>
        </div>
        <button class="switch" :class="{ on: st?.showQr }" @click="setShowQr(!st?.showQr)" aria-label="二维码开关"><i></i></button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.np { display: flex; flex-direction: column; gap: 4px; min-height: 64px; justify-content: center; }
.np strong { font-weight: 500; }
.pad { display: flex; align-items: center; justify-content: center; gap: 28px; margin: 24px 0; }
.big { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 12px; color: var(--fg2); }
.big svg { width: 36px; height: 36px; fill: var(--fg); }
.big.main { width: 84px; height: 84px; border-radius: 50%; background: var(--accent); justify-content: center; gap: 0; padding: 0; flex-shrink: 0; }
.big.main svg { width: 48px; height: 48px; fill: #fff; }
.big:disabled { opacity: .35; }
.slider { flex: 1; accent-color: var(--accent); height: 44px; }
.val { width: 32px; text-align: right; font-variant-numeric: tabular-nums; }
.mute { font-size: 22px; }
.between { justify-content: space-between; }
.desc { margin: 4px 0 0; font-size: 12.5px; line-height: 1.5; }
.switch { position: relative; width: 52px; height: 32px; min-height: 32px; border-radius: 16px; background: var(--line); flex-shrink: 0; transition: background .2s; }
.switch i { position: absolute; top: 3px; left: 3px; width: 26px; height: 26px; border-radius: 50%; background: #fff; transition: transform .2s; box-shadow: 0 1px 3px rgba(0,0,0,.3); }
.switch.on { background: var(--accent); }
.switch.on i { transform: translateX(20px); }
.switch:disabled { opacity: .4; }
</style>
