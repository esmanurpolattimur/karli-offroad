import { defineConfig } from 'vite';

export default defineConfig({
  // Göreli yollar: GitHub Pages alt klasöründe (/karli-offroad/) ve yerelde aynı paket çalışır
  base: './',
  server: { port: 5173, open: false },
  // rapier3d-compat, WASM'ı base64 olarak paketin içine gömer (~4,4 MB); uyarı sınırı buna göre
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
