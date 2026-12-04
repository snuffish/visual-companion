import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The app page. The screen runtime is a separate IIFE build (vite.runtime.config.ts).
export default defineConfig({
  root: "src/web",
  plugins: [react()],
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    assetsDir: "assets",
    // The server's CSP allows scripts from 'self' only; keep everything in files.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
});
