import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/ui',
  publicDir: '../../public',
  plugins: [react()],
  worker: { format: 'es' },
  build: { outDir: '../../dist/ui', emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
});
