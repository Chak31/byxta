import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ASSETS_DIR = "client/public/assets";
const REGISTRY = "docs/assets/licenses.md";

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

if (!existsSync(REGISTRY)) {
  console.error(`missing ${REGISTRY}`);
  process.exit(1);
}

const registry = readFileSync(REGISTRY, "utf8");
const files = existsSync(ASSETS_DIR) ? listFiles(ASSETS_DIR) : [];
const missing = files.map((f) => relative("client/public", f)).filter((rel) => !registry.includes(rel));

if (missing.length) {
  console.error("assets without a license entry:");
  for (const f of missing) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`licenses ok: ${files.length} asset file(s) registered`);
