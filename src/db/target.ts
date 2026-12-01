import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

type Env = Record<string, string | undefined>;

const readEnvFile = (path: string): Env =>
  existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};

/**
 * Picks DATABASE_URL in the same order Next.js does: shell, then .env.local, then .env.
 * drizzle-kit loads .env before our config runs, so a value equal to .env's did not come from the
 * shell and .env.local still wins. Without this, commands could hit a different database than the app.
 */
export function resolveDatabaseUrl(
  env: Env = process.env,
  dotenv: Env = readEnvFile(".env"),
  local: Env = readEnvFile(".env.local"),
): string | undefined {
  const current = env.DATABASE_URL;
  if (current !== undefined && current !== dotenv.DATABASE_URL) return current || undefined;
  return local.DATABASE_URL || current || dotenv.DATABASE_URL || undefined;
}

/** True only when the URL certainly points at this machine. Anything unclear counts as remote. */
export function isLocalDatabase(url: string): boolean {
  try {
    const { protocol, hostname, searchParams } = new URL(url);
    if (!/^postgres(ql)?:$/.test(protocol)) return false;
    // pg lets ?host= and ?hostaddr= override the host in the URL.
    if (searchParams.has("host") || searchParams.has("hostaddr")) return false;
    return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

/** Stops commands that change data from reaching a real database by accident. */
export function assertSafeTarget(url: string | undefined, env: Env = process.env): string {
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!isLocalDatabase(url) && env.ALLOW_REMOTE_DB !== "1") {
    throw new Error(
      "Refusing to run: DATABASE_URL is not a database on this computer, so it may be the real one. " +
        "If you mean it, run the command again with ALLOW_REMOTE_DB=1 in front.",
    );
  }
  return url;
}
