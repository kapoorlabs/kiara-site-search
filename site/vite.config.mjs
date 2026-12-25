import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  resolve: {
    alias: {
      "node:path": fileURLToPath(new URL("./shims/path.ts", import.meta.url)),
      "node:fs/promises": fileURLToPath(new URL("./shims/fs.ts", import.meta.url)),
    },
  },
  worker: { format: "es" },
  build: { outDir: "../site-dist", emptyOutDir: true, target: "es2022" },
});
