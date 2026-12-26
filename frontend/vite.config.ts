import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // 只拆出静态 CSS 语法数据，避免把入口共享的模块助手也打进分页依赖。
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes("/node_modules/mdn-data/")) return "print-syntax";
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8000",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
  },
});
