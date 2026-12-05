import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

// Uses an installed Chrome when Playwright's own browser is not available.
const systemChrome = ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  // One server per run; tests share it, so run them one at a time.
  workers: 1,
  use: {
    headless: true,
    launchOptions: process.env.PW_USE_BUNDLED || !systemChrome ? {} : { executablePath: systemChrome },
  },
});
