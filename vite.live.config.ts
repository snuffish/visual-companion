import { defineConfig } from "vite";

// The live runtime: one IIFE the live port serves at /__vc/live.js and adds to every page of the app
// in the Live pane. Built after the screen runtime, into the same folder.
export default defineConfig({
  build: {
    outDir: "dist/runtime",
    emptyOutDir: false,
    lib: {
      entry: "src/runtime/live.ts",
      formats: ["iife"],
      name: "vcLive",
      fileName: () => "live.js",
    },
    minify: true,
  },
});
