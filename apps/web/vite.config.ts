import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  build: {
    rollupOptions: { output: { manualChunks(id) {
      // Static content changes on a different cadence from the React shell.
      if (id.includes('/packs/core/')) return id.includes('/jobs/') ? 'core-jobs' : 'core-world';
      if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-runtime';
      if (id.includes('/node_modules/@heroui/react/')) return 'hero-ui';
    } } },
  },
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 5173 },
});
