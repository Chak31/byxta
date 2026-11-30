import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * Загружает `.env` в `process.env` на старте сервера.
 *
 * Зачем это нужно отдельным модулем. README обещает, что `cp .env.example .env` достаточно
 * для запуска, но сам сервер читает только `process.env`: без этой загрузки переменные
 * из файла никуда не попадают, и запуск падает с `DATABASE_URL is required`.
 * На Linux/macOS это часто незаметно, потому что переменные экспортируют в шелле,
 * а на Windows с PowerShell файл `.env` — единственный способ их задать.
 *
 * Ищем файл вверх по дереву, а не только рядом с процессом: npm запускает скрипты
 * workspace'а с `cwd = server/`, а `.env` по документации лежит в корне репозитория.
 *
 * Уже выставленные переменные окружения имеют приоритет: `loadEnvFile` не перезаписывает
 * существующие значения. Это важно для CI и для продакшена, где переменные приходят
 * из окружения, а не из файла.
 */
export function loadDotEnv(startDir: string = process.cwd(), levels = 3): string | null {
  let dir = resolve(startDir);
  for (let i = 0; i <= levels; i++) {
    const file = join(dir, ".env");
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return file;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
