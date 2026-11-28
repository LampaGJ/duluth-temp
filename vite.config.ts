import { defineConfig } from 'vitest/config';

// `base: './'` keeps every asset URL relative, so the same build works at
// https://<user>.github.io/<repo>/ and at a domain root.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
