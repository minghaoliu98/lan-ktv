<script setup lang="ts">
import { onActivated, ref, watch } from 'vue';
import type { Video } from '@shared/types';
import { getJson, setNickname, store, toast } from '../store';
import VideoCard from '../components/VideoCard.vue';
import PreviewModal from '../components/PreviewModal.vue';

type Sub = 'history' | 'favorites' | 'top' | 'settings';
const sub = ref<Sub>('history');
const list = ref<(Video & { count?: number; requestedBy?: string; playedAt?: number })[]>([]);
const loading = ref(false);
const preview = ref<Video | null>(null);

async function load() {
  if (sub.value === 'settings') return;
  loading.value = true;
  try { list.value = await getJson(`/api/${sub.value}`); }
  catch { list.value = []; toast('读取失败'); }
  finally { loading.value = false; }
}
watch(sub, load);
onActivated(load);

function extra(v: { count?: number; requestedBy?: string; playedAt?: number }) {
  if (sub.value === 'top') return `唱过 ${v.count} 次`;
  if (sub.value === 'history' && v.playedAt) {
    const d = new Date(v.playedAt);
    return `${v.requestedBy ? v.requestedBy + ' · ' : ''}${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return '';
}

// ---------- 设置（手机上只有昵称；其余设置在电脑上） ----------
const nick = ref(store.nickname);
function saveNick() { setNickname(nick.value || store.nickname); toast('昵称已更新'); }
</script>

<template>
  <div class="page">
    <div class="tabs">
      <button class="chip" :class="{ on: sub === 'history' }" @click="sub = 'history'">已唱</button>
      <button class="chip" :class="{ on: sub === 'favorites' }" @click="sub = 'favorites'">收藏</button>
      <button class="chip" :class="{ on: sub === 'top' }" @click="sub = 'top'">常唱 Top 50</button>
      <button class="chip" :class="{ on: sub === 'settings' }" @click="sub = 'settings'">设置</button>
    </div>

    <template v-if="sub !== 'settings'">
      <p v-if="loading" class="empty">加载中…</p>
      <p v-else-if="!list.length" class="empty">这里还没有内容</p>
      <div v-else style="padding-top:8px">
        <VideoCard v-for="(v, i) in list" :key="v.videoId + i" :video="v" :extra="extra(v)" @preview="preview = $event" />
      </div>
    </template>

    <template v-else>
      <div class="card">
        <label class="lbl">我的昵称</label>
        <div class="row"><input v-model="nick" class="input" maxlength="16" /><button class="btn" @click="saveNick">保存</button></div>
      </div>
      <div class="card">
        <label class="lbl">其他设置在电脑上</label>
        <p class="muted hint">画面输出、局域网地址、房间 PIN、YouTube 账号、自动跳过广告、伴唱声音等，
          请在电脑的播放画面上动一下鼠标，点「设置」（或按 F2）。</p>
      </div>
    </template>

    <PreviewModal v-if="preview" :video="preview" @close="preview = null" />
  </div>
</template>

<style scoped>
.tabs { position: sticky; top: 0; z-index: 20; background: var(--bg); display: flex; gap: 8px; overflow-x: auto; padding: 10px 12px; }
.lbl { display: block; font-weight: 600; font-size: 14px; margin-bottom: 8px; }
.hint { font-size: 12.5px; margin: 6px 0 10px; line-height: 1.5; }
.small { font-size: 12px; width: 18px; }
.between { justify-content: space-between; }
.slider { flex: 1; accent-color: var(--accent); height: 40px; }
select.input { appearance: auto; }
.guide { margin-top: 12px; font-size: 13px; line-height: 1.6; }
.guide summary { cursor: pointer; font-weight: 600; }
.guide p { margin: 6px 0; }
.switch { position: relative; width: 52px; height: 32px; min-height: 32px; border-radius: 16px; background: var(--line); flex-shrink: 0; transition: background .2s; }
.switch i { position: absolute; top: 3px; left: 3px; width: 26px; height: 26px; border-radius: 50%; background: #fff; transition: transform .2s; box-shadow: 0 1px 3px rgba(0,0,0,.3); }
.switch.on { background: var(--accent); }
.switch.on i { transform: translateX(20px); }
</style>
