import { defineConfig } from "vite";

// Screen runtime: one IIFE the server inlines with a nonce into every screen, plus frame.css.
export default defineConfig({
  build: {
    outDir: "dist/runtime",
    emptyOutDir: true,
    lib: {
      entry: "src/runtime/index.ts",
      formats: ["iife"],
      name: "vcRuntime",
      fileName: () => "runtime.js",
      cssFileName: "frame",
    },
    minify: true,
  },
});
