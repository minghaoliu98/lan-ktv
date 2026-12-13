import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

const desktop = 'http://localhost:8080';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('../desktop/src/shared', import.meta.url)) },
  },
  server: {
    fs: { allow: ['..'] },
    // 开发手机端界面时，接口转发到正在运行的电脑端
    proxy: {
      '/api': desktop,
      '/qr.svg': desktop,
      '/socket.io': { target: desktop, ws: true },
    },
  },
  build: {
    outDir: fileURLToPath(new URL('../desktop/dist/mobile', import.meta.url)),
    emptyOutDir: true,
    target: 'es2019',
  },
});
