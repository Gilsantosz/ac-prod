import { defineConfig, devices } from 'playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['line']] : 'line',
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4174/ac-prod/',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    locale: 'pt-BR',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : undefined,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER ? undefined : {
    command: process.env.LEOFLOW_STAGE_BROWSER_DIST
      ? 'node scripts/capacity-test/serve-staging-browser.mjs'
      : 'VITE_APP_BASE=/ac-prod/ npm run dev -- --host 127.0.0.1 --port 4174',
    url: 'http://127.0.0.1:4174/ac-prod/login',
    reuseExistingServer: !process.env.CI && !process.env.LEOFLOW_STAGE_BROWSER_DIST,
    timeout: 120_000,
  },
});
