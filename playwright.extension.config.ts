import { defineConfig } from '@playwright/test'

// End-to-end tests against the built extension (run `npm run build` first)
export default defineConfig({
  testDir: './src/test/extension',
  timeout: 30_000,
  expect: { timeout: 7_500 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { trace: 'retain-on-failure' },
})
