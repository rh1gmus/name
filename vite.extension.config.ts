import { defineConfig } from 'vite';

// The VS Code extension host code (src/vscode), bundled as CommonJS for
// VS Code's Node runtime. The integration tests are built alongside it.
export default defineConfig({
  logLevel: 'warn',
  build: {
    outDir: 'extension/dist',
    emptyOutDir: false,
    target: 'node20',
    minify: false,
    sourcemap: true,
    lib: {
      entry: {
        extension: 'src/vscode/extension.ts',
        'test/suite': 'src/vscode/test/suite.ts',
        'test/run': 'src/vscode/test/run.ts',
      },
      formats: ['cjs'],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: {
      external: ['vscode', '@vscode/test-electron', /^node:/],
    },
  },
});
