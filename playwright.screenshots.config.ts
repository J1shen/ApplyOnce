import { defineConfig } from '@playwright/test';

// README screenshots (scripts/readme-screenshots.ts), kept apart from the e2e suite
export default defineConfig({
  testDir: 'scripts',
  testMatch: 'readme-screenshots.ts',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results/screenshots',
});
