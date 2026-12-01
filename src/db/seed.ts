import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { users } from "./schema";
import { assertSafeTarget, resolveDatabaseUrl } from "./target";

// One user only. The full demo family comes with Step 22. Safe to run more than once.
async function main() {
  const pool = new Pool({ connectionString: assertSafeTarget(resolveDatabaseUrl()) });
  try {
    await drizzle(pool)
      .insert(users)
      .values({ email: "sarah@example.com", displayName: "Sarah" })
      .onConflictDoNothing();
    console.log("Seeded: sarah@example.com");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Seeding failed");
  process.exit(1);
});
