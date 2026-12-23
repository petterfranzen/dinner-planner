import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

/** `vite preview`, which the tests run against, serves the policy nginx does, so a breach fails there and not in production. */
const csp = () => readFileSync("nginx.conf", "utf8").match(/Content-Security-Policy "([^"]+)"/)![1];

// https://vite.dev/config/
export default defineConfig(({ isPreview }) => ({
  plugins: [react()],
  // The CSP allows fonts and images from files, not fonts written into the stylesheet.
  build: { assetsInlineLimit: 0 },
  preview: isPreview ? { headers: { "Content-Security-Policy": csp() } } : {},
  server: {
    proxy: {
      // In local `npm run dev` (outside Docker), proxy API calls to the
      // backend running on :4000. Inside Docker, nginx.conf does the
      // equivalent proxying instead (see that file).
      "/api": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
}));
