import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    // 本地开发时把 API 与上传文件请求代理到 wrangler dev（Worker，默认 8787）
    proxy: {
      '/api': { target: process.env.WORKER_ORIGIN ?? 'http://127.0.0.1:8787', changeOrigin: true },
      '/uploads': { target: process.env.WORKER_ORIGIN ?? 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
})
