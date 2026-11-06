import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./server/src/schema.ts",
  out: "./server/drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://buhta:buhta@localhost:5432/buhta" },
});
