import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/db/schema";

export type Db = NodePgDatabase<typeof schema>;
/** A connection or an open transaction, for functions that must work in both. */
export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

// Cached on globalThis so dev hot reloads reuse one pool instead of leaking connections.
const cache = globalThis as typeof globalThis & { nextOfKinDb?: Db };

export function isDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/** Connects lazily, so importing this module never requires a database. */
export function getDb(): Db {
  if (!cache.nextOfKinDb) {
    if (!isDbConfigured()) throw new Error("DATABASE_URL is not set");
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 3_000,
      query_timeout: 10_000,
    });
    // Without a listener, an idle connection dropping would crash the process.
    pool.on("error", (error) => console.error("Idle database connection failed:", error.message));
    cache.nextOfKinDb = drizzle(pool, { schema });
  }
  return cache.nextOfKinDb;
}

export async function pingDb(): Promise<void> {
  await getDb().execute(sql`select 1`);
}
