import { defineConfig } from 'vitest/config';

// better-sqlite3 — нативный модуль; forks надёжнее, чем worker-потоки.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    pool: 'forks',
    restoreMocks: true,
  },
});
