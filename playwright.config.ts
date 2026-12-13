import { defineConfig } from '@playwright/test';

const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const base = process.env.VITE_BASE || '/home-dashboard/';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:4173${base}`,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    hasTouch: true,
    locale: 'sv-SE',
    timezoneId: 'Europe/Stockholm',
    serviceWorkers: 'block', // page.route cannot see requests once a SW controls the page
    launchOptions: process.env.CI ? {} : { executablePath: chrome },
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: `http://localhost:4173${base}`,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
