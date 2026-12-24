import { defineConfig } from "@playwright/test";

const port = Number(process.env.PW_PORT ?? 4173);
// CI uses the runner's own Chrome, so no browser is downloaded. Elsewhere, set
// PW_CHROMIUM_PATH to use another Chromium.
const executablePath = process.env.PW_CHROMIUM_PATH;

/** The built app in a real browser; each test answers /api itself. Run after `npm run build`. */
export default defineConfig({
  testDir: "tests",
  use: {
    // offline.spec.ts turns it on: elsewhere it would answer before the tests' own /api does.
    serviceWorkers: "block",
    baseURL: `http://localhost:${port}`,
    ...(executablePath ? { launchOptions: { executablePath } } : { channel: "chrome" }),
  },
  webServer: { command: `npx vite preview --port ${port} --strictPort`, port },
});
