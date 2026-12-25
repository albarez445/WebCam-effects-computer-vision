import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // O carregador wasm do MediaPipe precisa continuar um arquivo separado.
  build: { target: 'es2022', assetsInlineLimit: 0 },
  worker: { format: 'es' },
  optimizeDeps: { include: ['@mediapipe/tasks-vision'] },
});
