import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDotEnv } from "../src/env";

/*
 * Загрузка .env (этап 2.1, попутная правка запуска).
 *
 * Проверяем ровно те свойства, из-за которых сервер падал с «DATABASE_URL is required»:
 * — файл ищется вверх по дереву, а не только в cwd (npm запускает скрипт в server/);
 * — отсутствие файла не считается ошибкой (CI и прод живут без .env);
 * — переменные, уже выставленные в окружении, не перетираются файлом;
 * — значения из файла действительно попадают в process.env.
 */

const touched = new Set<string>();

const remember = (key: string) => {
  touched.add(key);
  delete process.env[key];
};

describe("загрузка .env", () => {
  let root = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "buhta-env-"));
  });

  afterEach(() => {
    for (const key of touched) delete process.env[key];
    touched.clear();
    rmSync(root, { recursive: true, force: true });
  });

  it("читает .env из стартового каталога", () => {
    remember("BUHTA_TEST_ENV_ROOT");
    writeFileSync(join(root, ".env"), "BUHTA_TEST_ENV_ROOT=root\n");
    expect(loadDotEnv(root)).toBe(join(root, ".env"));
    expect(process.env.BUHTA_TEST_ENV_ROOT).toBe("root");
  });

  it("находит .env уровнем выше: npm запускает сервер из server/", () => {
    remember("BUHTA_TEST_ENV_UP");
    writeFileSync(join(root, ".env"), "BUHTA_TEST_ENV_UP=found\n");
    const workspace = join(root, "server");
    mkdirSync(workspace);
    expect(loadDotEnv(workspace)).toBe(join(root, ".env"));
    expect(process.env.BUHTA_TEST_ENV_UP).toBe("found");
  });

  it("без .env ничего не падает и не придумывает значения", () => {
    remember("BUHTA_TEST_ENV_MISSING");
    expect(loadDotEnv(join(root, "empty"))).toBeNull();
    expect(process.env.BUHTA_TEST_ENV_MISSING).toBeUndefined();
  });

  it("не перетирает переменные, выставленные в окружении", () => {
    remember("BUHTA_TEST_ENV_ALREADY");
    process.env.BUHTA_TEST_ENV_ALREADY = "from-shell";
    writeFileSync(join(root, ".env"), "BUHTA_TEST_ENV_ALREADY=from-file\n");
    loadDotEnv(root);
    expect(process.env.BUHTA_TEST_ENV_ALREADY).toBe("from-shell");
  });
});
