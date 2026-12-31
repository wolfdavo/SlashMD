import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 180_000,
    // One editor window at a time: typing needs the focus
    fileParallelism: false,
  },
});
