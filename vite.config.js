import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The dev template is dev.html; the ROOT index.html is a generated build
// artifact (scripts/build-standalone.mjs overwrites it with the inlined
// single-file build), so it must not be treated as a source entry.
export default defineConfig({
  build: {
    rollupOptions: {
      input: resolve(import.meta.dirname, 'dev.html'),
    },
  },
  test: {
    isolate: false,
  },
});
