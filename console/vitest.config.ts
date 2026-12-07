import { configDefaults, defineConfig } from 'vitest/config';

// Two projects, two runs: "npm test" needs no database, "npm run test:db" starts a throwaway
// PostgreSQL on port 54329. That port takes one cluster, so test files never run at the same time.
export default defineConfig({
  test: {
    fileParallelism: false,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, 'src/**/*.db.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'db',
          include: ['src/**/*.db.test.ts', 'tests/**/*.db.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
