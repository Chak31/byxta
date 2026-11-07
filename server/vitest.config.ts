import { defineConfig } from "vitest/config";

/**
 * Юнит-тесты сервера: чистая логика без базы.
 * Интеграционные тесты требуют PostgreSQL и Redis и живут в
 * vitest.integration.config.ts — их запускает test:integration.
 */
export default defineConfig({
  test: {
    include: ["tests/**/*.unit.test.ts"],
    environment: "node",
  },
});
