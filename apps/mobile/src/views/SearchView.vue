<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Video } from '@shared/types';
import { parseYouTubeId } from '@shared/youtube';
import { getJson, setKtvOnly, store } from '../store';
import VideoCard from '../components/VideoCard.vue';
import PreviewModal from '../components/PreviewModal.vue';

const q = ref('');
const suggestions = ref<string[]>([]);
const showSuggest = ref(false);
const results = ref<Video[]>([]);
const page = ref(1);
const hasMore = ref(false);
const loading = ref(false);
const error = ref('');
const lastQuery = ref('');
const preview = ref<Video | null>(null);
const sentinel = ref<HTMLElement | null>(null);
const input = ref<HTMLInputElement | null>(null);
let seq = 0;

// ---------- 联想词（停顿 300ms） ----------
let suggestTimer: number | undefined;
watch(q, (v) => {
  clearTimeout(suggestTimer);
  if (!v.trim() || parseYouTubeId(v)) { suggestions.value = []; return; }
  suggestTimer = window.setTimeout(async () => {
    try { suggestions.value = await getJson<string[]>(`/api/suggest?q=${encodeURIComponent(v)}`); }
    catch { suggestions.value = []; }
  }, 300);
});

// ---------- 搜索 / 粘贴链接 ----------
async function run(text?: string) {
  if (text !== undefined) q.value = text;
  const query = q.value.trim();
  showSuggest.value = false;
  input.value?.blur();
  if (!query) return;
  error.value = '';
  const my = ++seq;

  const id = parseYouTubeId(query);
  if (id) {
    loading.value = true;
    results.value = [];
    hasMore.value = false;
    try {
      const v = await getJson<Video>(`/api/video/${id}`);
      if (my === seq) results.value = [v];
    } catch (e: any) {
      if (my === seq) error.value = `读取视频失败：${e.message}`;
    } finally { if (my === seq) loading.value = false; }
    return;
  }
  if (/https?:\/\//i.test(query)) { error.value = '没有识别到 YouTube 链接'; results.value = []; return; }

  lastQuery.value = query;
  page.value = 1;
  results.value = [];
  await fetchPage(my);
}

async function fetchPage(my = seq) {
  loading.value = true;
  try {
    const r = await getJson<{ items: Video[]; hasMore: boolean }>(
      `/api/search?q=${encodeURIComponent(lastQuery.value)}&page=${page.value}&ktv=${store.ktvOnly ? 1 : 0}`,
    );
    if (my !== seq) return;
    const seen = new Set(results.value.map((v) => v.videoId));
    results.value.push(...r.items.filter((v) => !seen.has(v.videoId)));
    hasMore.value = r.hasMore;
  } catch (e: any) {
    if (my === seq) error.value = '搜索失败，请重试' + (e?.message ? `（${e.message}）` : '');
  } finally {
    if (my === seq) loading.value = false;
  }
}

async function more() {
  if (loading.value || !hasMore.value || !lastQuery.value) return;
  page.value++;
  await fetchPage();
}

function toggleKtv() {
  setKtvOnly(!store.ktvOnly);
  if (lastQuery.value) run(lastQuery.value);
}

async function pasteFromClipboard() {
  try {
    const t = await navigator.clipboard.readText();
    if (t) run(t);
  } catch {
    q.value = '';
    await nextTick();
    input.value?.focus();
    error.value = '浏览器不允许读取剪贴板：请长按搜索框粘贴';
  }
}

function hideSuggestSoon() { window.setTimeout(() => { showSuggest.value = false; }, 150); }
function clearQ() { q.value = ''; input.value?.focus(); }

// ---------- 无限滚动 ----------
let io: IntersectionObserver | null = null;
onMounted(() => {
  io = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) more(); }, { rootMargin: '600px' });
  if (sentinel.value) io.observe(sentinel.value);
});
onBeforeUnmount(() => io?.disconnect());
</script>

<template>
  <div class="page">
    <header class="top">
      <form class="search" @submit.prevent="run()">
        <input
          ref="input" v-model="q" type="search" enterkeyhint="search" placeholder="搜索歌曲、歌手，或粘贴 YouTube 链接"
          @focus="showSuggest = true" @blur="hideSuggestSoon"
        />
        <button v-if="q" type="button" class="clear" aria-label="清空" @click="clearQ">✕</button>
        <button type="submit" class="go" aria-label="搜索">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
        </button>
      </form>
      <ul v-if="showSuggest && suggestions.length" class="suggest">
        <li v-for="s in suggestions" :key="s"><button @mousedown.prevent="run(s)">🔍 {{ s }}</button></li>
      </ul>
      <div class="chips">
        <button class="chip" :class="{ on: store.ktvOnly }" @click="toggleKtv">只找 KTV/伴奏版</button>
        <button class="chip" @click="pasteFromClipboard">📋 粘贴链接点歌</button>
      </div>
    </header>

    <div class="list">
      <VideoCard v-for="v in results" :key="v.videoId" :video="v" @preview="preview = $event" />
    </div>

    <p v-if="error" class="empty">{{ error }}</p>
    <p v-else-if="loading" class="empty">搜索中…</p>
    <div v-else-if="!results.length" class="empty">
      <p style="font-size:40px;margin:0">🎤</p>
      <p>搜索想唱的歌<br />或在 YouTube App 里点「分享 → 复制链接」，再回来粘贴</p>
    </div>
    <div ref="sentinel" style="height:1px"></div>

    <PreviewModal v-if="preview" :video="preview" @close="preview = null" />
  </div>
</template>

<style scoped>
.top { position: sticky; top: 0; z-index: 20; background: var(--bg); padding: 8px 12px 4px; }
.search { display: flex; align-items: center; background: var(--bg2); border-radius: 22px; padding-left: 14px; }
.search input { flex: 1; min-width: 0; height: 40px; border: 0; background: transparent; outline: none; font-size: 16px; }
.search input::-webkit-search-cancel-button { display: none; }
.clear { color: var(--fg2); }
.go { border-left: 1px solid var(--line); border-radius: 0 22px 22px 0; width: 56px; }
.suggest { list-style: none; margin: 4px 0 0; padding: 4px 0; background: var(--bg); border: 1px solid var(--line); border-radius: 12px;
  position: absolute; left: 12px; right: 12px; z-index: 25; box-shadow: 0 6px 20px rgba(0,0,0,.15); }
.suggest button { width: 100%; text-align: left; padding: 0 14px; font-size: 15px; }
.chips { display: flex; gap: 8px; overflow-x: auto; padding: 8px 0 4px; }
.list { padding-top: 4px; }
</style>
