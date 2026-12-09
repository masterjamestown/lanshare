import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// In development the UI runs on :5173 and proxies /api to the backend. In production the backend serves the
// built files itself, so the browser always talks to the same origin it loaded the page from (no hardcoded IPs).
const backend = process.env.LANSHARE_DEV_BACKEND ?? 'http://127.0.0.1:8080';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: '0.0.0.0', port: 5173, proxy: { '/api': { target: backend, changeOrigin: false } } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 600 },
});
