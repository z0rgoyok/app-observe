import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    include: ['test-vitest/**/*.test.ts', 'packages/*/test/**/*.test.ts'],
  },
});
