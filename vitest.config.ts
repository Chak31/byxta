import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // .unit. — то, что не требует движка: серверные интеграционные тесты
    // поднимают PostgreSQL и Redis и запускаются отдельной командой.
    include: [
      "shared/tests/**/*.test.ts",
      "client/tests/**/*.test.ts",
      "server/tests/**/*.unit.test.ts",
    ],
    environment: "node",
  },
});
