import { Redis } from "ioredis";
import { buildApp } from "./app";
import { createDb } from "./db";
import { loadConfig } from "./config";
import { createMailer } from "./mailer";

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
redis.on("error", (err) => console.error("redis error:", String(err)));
const app = buildApp({
  db,
  redis,
  mailer: createMailer(config),
  jwtSecret: config.jwtSecret,
  exposeCode: config.exposeCode,
  webOrigin: config.webOrigin,
});

const shutdown = async () => {
  await app.close();
  redis.disconnect();
  await pool.end();
};
process.on("SIGINT", () => void shutdown().then(() => process.exit(0)));
process.on("SIGTERM", () => void shutdown().then(() => process.exit(0)));

await app.listen({ port: config.port, host: "0.0.0.0" });
console.log(`server listening on :${config.port}`);
