import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const api = process.env.BUHTA_API ?? "http://localhost:3000";

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        viewer: fileURLToPath(new URL("./viewer.html", import.meta.url)),
      },
    },
  },
  server: {
    proxy: {
      "/auth": api,
      "/me": api,
      "/health": api,
      "/world": api,
      // Обратная связь закрытого теста (этап 1.11): без этих путей опрос и жалоба на локальном
      // стенде отвечают 404 от dev-сервера, и проверить их до выкладки нечем.
      "/feedback": api,
      "/analytics": api,
      "/tutorial": api,
    },
  },
});
