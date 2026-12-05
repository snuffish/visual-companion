// E2 spike: bundles the two Views the spike server inlines into its ui:// resources (out/).
//   npx tsx scripts/spike/build.ts
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { join } from "node:path";

const HERE = import.meta.dirname;
const one = (entry: string, name: string, plugins: unknown[] = []) =>
  build({
    configFile: false,
    logLevel: "warn",
    root: HERE,
    plugins: plugins as never,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: join(HERE, "out"),
      emptyOutDir: false,
      minify: true,
      lib: { entry: join(HERE, entry), formats: ["iife"], name: name.replace(/-/g, "_"), fileName: () => `${name}.js`, cssFileName: name },
    },
  });

await one("card-view.ts", "card-view");
await one("a2ui-view.tsx", "a2ui-view", [react()]);
