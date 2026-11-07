import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const api = "http://localhost:3000";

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
    },
  },
});
