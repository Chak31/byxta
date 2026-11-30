import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.integration.test.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 15000,
    // .env читаем так же, как сервер при старте: локально без экспортированных
    // переменных иначе падает loadConfig с «DATABASE_URL is required».
    setupFiles: ["tests/env.setup.ts"],
  },
});
