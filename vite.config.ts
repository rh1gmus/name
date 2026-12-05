import { defineConfig } from 'vitest/config';

// The client lives in src/client. In dev, Vite proxies API and workspace
// requests to the local server started by `npm run dev`.
export default defineConfig({
  root: 'src/client',
  build: { outDir: '../../dist/client', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4317',
      '/ws': 'http://127.0.0.1:4317',
      '/auth': 'http://127.0.0.1:4317',
    },
  },
  test: {
    root: '.',
    include: ['test/**/*.test.ts'],
    environment: 'jsdom',
  },
});
