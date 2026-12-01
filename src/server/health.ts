import { isDbConfigured, pingDb } from "@/lib/db";

/** Healthy when the app is up and, if a database is configured, it answers a ping. */
export async function checkHealth(): Promise<{ ok: boolean }> {
  if (!isDbConfigured()) return { ok: true };
  try {
    await pingDb();
    return { ok: true };
  } catch (error) {
    // Logged server-side only: connection errors can reveal hosts and user names.
    console.error("Health check: database ping failed", error);
    return { ok: false };
  }
}
