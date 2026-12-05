import { defineConfig } from "vite";

// The MCP App View for `vc mcp` cards: one IIFE plus its bar CSS, into dist/runtime beside the runtime
// (built first: vite.runtime.config.ts empties the folder).
export default defineConfig({
  build: {
    outDir: "dist/runtime",
    emptyOutDir: false,
    lib: {
      entry: "src/runtime/mcp-app.ts",
      formats: ["iife"],
      name: "vcMcpApp",
      fileName: () => "mcp-app.js",
      cssFileName: "mcp-app",
    },
    minify: true,
  },
});
