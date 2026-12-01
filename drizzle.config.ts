import { defineConfig } from "drizzle-kit";
import { assertSafeTarget, resolveDatabaseUrl } from "./src/db/target";

const url = resolveDatabaseUrl();
// Only `generate` and `check` never connect. Everything else (migrate, push, studio…) is locked.
const offline = process.argv.some((arg) => arg === "generate" || arg === "check");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dbCredentials: { url: offline ? (url ?? "") : assertSafeTarget(url) },
});
