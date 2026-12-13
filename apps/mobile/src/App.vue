<script setup lang="ts">
import { computed, ref } from 'vue';
import { store, setNickname, submitPin } from './store';
import SearchView from './views/SearchView.vue';
import QueueView from './views/QueueView.vue';
import RemoteView from './views/RemoteView.vue';
import MoreView from './views/MoreView.vue';

type Tab = 'search' | 'queue' | 'remote' | 'more';
const tab = ref<Tab>('search');
const queueCount = computed(() => store.state?.queue.length ?? 0);

// 昵称（首次进入）
const askName = ref(!store.nickname);
const nameInput = ref('');
function saveName(skip = false) {
  const n = skip || !nameInput.value.trim() ? `访客 ${Math.floor(Math.random() * 90 + 10)}` : nameInput.value;
  setNickname(n);
  askName.value = false;
}

// PIN
const pinInput = ref('');
const pinError = ref(false);
async function sendPin() {
  pinError.value = !(await submitPin(pinInput.value.trim()));
}
</script>

<template>
  <div class="app">
    <div v-if="!store.connected" class="offline">正在连接电脑…</div>

    <KeepAlive>
      <SearchView v-if="tab === 'search'" />
      <QueueView v-else-if="tab === 'queue'" />
      <RemoteView v-else-if="tab === 'remote'" />
      <MoreView v-else />
    </KeepAlive>

    <nav class="nav">
      <button :class="{ on: tab === 'search' }" @click="tab = 'search'">
        <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
        <span>点歌</span>
      </button>
      <button :class="{ on: tab === 'queue' }" @click="tab = 'queue'">
        <svg viewBox="0 0 24 24"><path d="M3 6h12v2H3zm0 5h12v2H3zm0 5h8v2H3zm14-5v8l5-4z"/></svg>
        <span>已点</span>
        <i v-if="queueCount" class="badge">{{ queueCount > 99 ? '99+' : queueCount }}</i>
      </button>
      <button :class="{ on: tab === 'remote' }" @click="tab = 'remote'">
        <svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-2 13V8l6 4z"/></svg>
        <span>遥控</span>
      </button>
      <button :class="{ on: tab === 'more' }" @click="tab = 'more'">
        <svg viewBox="0 0 24 24"><path d="M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm12 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm-6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>
        <span>更多</span>
      </button>
    </nav>

    <div class="toasts">
      <div v-for="t in store.toasts" :key="t.id" class="toast">{{ t.text }}</div>
    </div>

    <div v-if="askName" class="modal-bg">
      <div class="modal">
        <h3>你的昵称</h3>
        <p class="muted" style="margin-top:0">会显示在你点的歌上</p>
        <input v-model="nameInput" class="input" maxlength="16" placeholder="比如：小明" @keyup.enter="saveName()" />
        <div class="row" style="justify-content:flex-end;margin-top:16px">
          <button class="btn" @click="saveName(true)">跳过</button>
          <button class="btn primary" @click="saveName()">好的</button>
        </div>
      </div>
    </div>

    <div v-else-if="store.needPin" class="modal-bg">
      <div class="modal">
        <h3>输入房间 PIN</h3>
        <p class="muted" style="margin-top:0">4 位数字，在电脑屏幕的二维码里已包含；直接输入地址进入时需要填写。</p>
        <input v-model="pinInput" class="input" inputmode="numeric" maxlength="4" @keyup.enter="sendPin" />
        <p v-if="pinError" style="color:var(--accent)">PIN 不正确</p>
        <div class="row" style="justify-content:flex-end;margin-top:16px">
          <button class="btn primary" @click="sendPin">确定</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.offline { position: sticky; top: 0; z-index: 40; background: var(--accent2); color: #fff; text-align: center; padding: 6px; font-size: 13px; }
.nav { position: fixed; left: 0; right: 0; bottom: 0; z-index: 30; display: flex; background: var(--bg);
  border-top: 1px solid var(--line); padding-bottom: var(--safe-b); }
.nav button { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  height: 56px; font-size: 11px; color: var(--fg2); position: relative; }
.nav button.on { color: var(--fg); font-weight: 600; }
.nav svg { width: 24px; height: 24px; fill: currentColor; }
.badge { position: absolute; top: 4px; left: calc(50% + 6px); background: var(--accent); color: #fff; font-style: normal;
  font-size: 10px; min-width: 16px; height: 16px; border-radius: 8px; padding: 0 4px; line-height: 16px; }
</style>
