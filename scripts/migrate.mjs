// `npm run db:migrate` (Step 23): applies src/db/migrations with drizzle-orm's own migrator, so it
// needs no dev tools and runs in the production image (Coolify's pre-deployment command). It uses
// the same journal and table as drizzle-kit. Exits non-zero on any failure, which stops the deploy.
// The same guard as every other data-changing command: a database that is not on this computer
// needs ALLOW_REMOTE_DB=1.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { assertSafeTarget, resolveDatabaseUrl } from "../src/db/target.ts";

let pool;
try {
  pool = new pg.Pool({ connectionString: assertSafeTarget(resolveDatabaseUrl()) });
  await migrate(drizzle(pool), { migrationsFolder: "src/db/migrations" });
  console.log("Migrations applied.");
} catch (error) {
  // The message only: a connection error's details can include the host and user name.
  console.error("Migrations failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await pool?.end();
}
