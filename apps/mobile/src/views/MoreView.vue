<script setup lang="ts">
import { onActivated, ref, watch } from 'vue';
import type { SettingsView, Video } from '@shared/types';
import { getJson, getSettings, setNickname, store, toast, updateSettings, updateYtDlp } from '../store';
import VideoCard from '../components/VideoCard.vue';
import PreviewModal from '../components/PreviewModal.vue';

type Sub = 'history' | 'favorites' | 'top' | 'settings';
const sub = ref<Sub>('history');
const list = ref<(Video & { count?: number; requestedBy?: string; playedAt?: number })[]>([]);
const loading = ref(false);
const preview = ref<Video | null>(null);

async function load() {
  if (sub.value === 'settings') return loadSettings();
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

// ---------- 设置 ----------
const s = ref<SettingsView | null>(null);
const nick = ref(store.nickname);
const pin = ref('');
const lowHz = ref(200);
const highHz = ref(5000);
const updating = ref(false);

async function loadSettings() {
  const v = await getSettings();
  if (!v || (v as any).ok === false) return;
  s.value = v;
  pin.value = v.pin;
  lowHz.value = v.lowHz;
  highHz.value = v.highHz;
}
watch(() => store.settingsTick, () => { if (sub.value === 'settings') loadSettings(); });

async function save(p: Partial<SettingsView>) {
  if (await updateSettings(p)) { toast('已保存'); loadSettings(); }
}
function saveNick() { setNickname(nick.value || store.nickname); toast('昵称已更新'); }
async function savePin() {
  if (!/^\d{4}$/.test(pin.value)) return toast('PIN 必须是 4 位数字');
  save({ pin: pin.value });
}
async function doUpdate() {
  updating.value = true;
  const r = await updateYtDlp();
  updating.value = false;
  toast(r.ok ? `yt-dlp：${r.error || '已是最新'}` : `更新失败：${r.error}`);
}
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
      <p v-if="!s" class="empty">加载中…</p>
      <template v-else>
        <div class="card">
          <label class="lbl">我的昵称</label>
          <div class="row"><input v-model="nick" class="input" maxlength="16" /><button class="btn" @click="saveNick">保存</button></div>
        </div>

        <div class="card">
          <div class="row between">
            <label class="lbl" style="margin:0">搜索默认只找 KTV/伴奏版</label>
            <button class="switch" :class="{ on: s.ktvKeyword }" @click="save({ ktvKeyword: !s.ktvKeyword })"><i></i></button>
          </div>
          <p class="muted hint">搜索时自动在关键词后加 "karaoke"，这类视频基本都允许嵌入播放。</p>
        </div>

        <div class="card">
          <div class="row between">
            <label class="lbl" style="margin:0">房间 PIN</label>
            <button class="switch" :class="{ on: s.pinEnabled }" @click="save({ pinEnabled: !s.pinEnabled })"><i></i></button>
          </div>
          <p class="muted hint">开启后，扫二维码的手机自动通过；手动输入地址的需要输入 PIN 才能点歌和遥控。</p>
          <div v-if="s.pinEnabled" class="row"><input v-model="pin" class="input" inputmode="numeric" maxlength="4" /><button class="btn" @click="savePin">保存</button></div>
        </div>

        <div class="card">
          <label class="lbl">局域网地址（二维码）</label>
          <select class="input" :value="s.ip" @change="save({ ip: ($event.target as HTMLSelectElement).value })">
            <option v-for="c in s.ipCandidates" :key="c.address" :value="c.address">{{ c.address }}（{{ c.name }}）</option>
            <option v-if="!s.ipCandidates.length" :value="s.ip">{{ s.ip }}</option>
          </select>
        </div>

        <div class="card">
          <label class="lbl">播放画面输出到</label>
          <select class="input" :value="s.displayId ?? ''" @change="save({ displayId: Number(($event.target as HTMLSelectElement).value) })">
            <option value="" disabled>默认（主屏）</option>
            <option v-for="d in s.displays" :key="d.id" :value="d.id">{{ d.label }}</option>
          </select>
        </div>

        <div class="card">
          <label class="lbl">伴唱：处理后的声音输出到</label>
          <select class="input" :value="s.outputDeviceId" :disabled="!s.outputDevices.length"
            @change="save({ outputDeviceId: ($event.target as HTMLSelectElement).value })">
            <option value="">自动（与系统默认相同的真实设备）</option>
            <option v-for="d in s.outputDevices" :key="d.id" :value="d.id">{{ d.label }}</option>
          </select>
          <label class="lbl" style="margin-top:14px">人声频段：{{ lowHz }} Hz – {{ highHz }} Hz</label>
          <div class="row"><span class="muted small">低</span><input v-model.number="lowHz" type="range" min="80" max="500" step="10" class="slider" /></div>
          <div class="row"><span class="muted small">高</span><input v-model.number="highHz" type="range" min="2000" max="10000" step="100" class="slider" /></div>
          <div class="row" style="justify-content:space-between">
            <span class="muted hint" style="margin:0">低频以下（贝斯、底鼓）和高频以上保留原样</span>
            <button class="btn" @click="save({ lowHz, highHz })">应用</button>
          </div>
          <details class="guide">
            <summary>如何启用伴唱？</summary>
            <template v-if="s.platform === 'darwin'">
              <p>1. 安装 BlackHole 2ch（免费虚拟声卡），重启 LAN KTV。</p>
              <p>2. 程序会自动把播放器的声音送进 BlackHole，处理后从上面选择的音箱播出。</p>
              <p>3. 若遥控页提示"无法送进 BlackHole"，在 系统设置 → 声音 把输出设为 BlackHole 2ch。</p>
            </template>
            <template v-else>
              <p>1. 安装 VB-Cable（VB-Audio Virtual Cable，免费），重启电脑后再打开 LAN KTV。</p>
              <p>2. 程序会自动把播放器的声音送进 CABLE Input，处理后从上面选择的音箱播出。</p>
              <p>3. 若遥控页提示"无法送进 VB-Cable"，在 设置 → 系统 → 声音 → 音量合成器 里把 LAN KTV 的输出设为 CABLE Input。</p>
            </template>
          </details>
        </div>

        <div class="card">
          <div class="row between">
            <div><label class="lbl" style="margin:0">搜索引擎（yt-dlp）</label><p class="muted hint">搜索突然失效时点这里更新</p></div>
            <button class="btn" :disabled="updating" @click="doUpdate">{{ updating ? '更新中…' : '更新' }}</button>
          </div>
        </div>
      </template>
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
