import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The editor as it runs inside VS Code (src/client/vscode.ts), built to fixed
// file names that the extension loads into its webview.
export default defineConfig({
  root: 'src/client',
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: '../../extension/dist/webview',
    emptyOutDir: true,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: resolve('src/client/vscode.ts'),
      output: {
        entryFileNames: 'webview.js',
        chunkFileNames: 'webview-[name].js',
        assetFileNames: 'webview[extname]',
      },
    },
  },
});
