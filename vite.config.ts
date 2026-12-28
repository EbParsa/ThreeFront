import path from "node:path";
import { defineConfig } from "vite";

const r = (p: string) => path.resolve(__dirname, p);

export default defineConfig({
  base: "./",
  resolve: {
    alias: [
      { find: /^@openfront\/engine\/(.+)$/, replacement: `${r("packages/engine/src")}/$1` },
      { find: /^@openfront\/engine-api\/(.+)$/, replacement: `${r("packages/engine-api/src")}/$1` },
      { find: /^@openfront\/engine-lib\/(.+)$/, replacement: `${r("packages/engine-lib/src")}/$1` },
      { find: /^@openfront\/zbin\/(.+)$/, replacement: `${r("packages/zbin/src")}/$1` },
      { find: "@openfront/zbin", replacement: r("packages/zbin/src/index.ts") },
      { find: /^resources\/(.+)$/, replacement: `${r("resources")}/$1` },
    ],
  },
  worker: {
    format: "es",
  },
  build: {
    target: "es2022",
    outDir: "dist",
    sourcemap: false,
  },
  esbuild: {
    tsconfigRaw: {
      compilerOptions: {
        useDefineForClassFields: false,
      },
    },
  },
  server: {
    port: 5173,
    open: false,
  },
});
