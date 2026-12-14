import { defineConfig } from 'vite';

/** Builds the standalone drop-in ES module (`dist/minifarm.js`) with full named exports + `<mini-farm>` tag */
export default defineConfig({
  base: './',
  publicDir: false,
  build: {
    target: 'es2022',
    emptyOutDir: false,
    minify: 'esbuild',
    chunkSizeWarningLimit: 800,
    lib: {
      entry: 'src/main.ts',
      formats: ['es'],
      fileName: () => 'minifarm.js',
    },
  },
  esbuild: {
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: true,
  },
});
