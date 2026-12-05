import { auditLog } from "@/db/schema";
import type { DbOrTx } from "@/lib/db";

// The one way anything is written to the audit log (Step 15). Services call it inside the same
// transaction as the change it records, so a change and its record succeed or fail together.

export type AuditEntry = {
  /** Empty only for events that belong to no family, like a text from an unknown number. */
  parentId: string | null;
  action: string;
  /** The person who did it; empty for the senior, a public link, or the system itself. */
  actorUserId?: string | null;
  /** Set when the card was opened through a share link (S05): the actor is that link. */
  shareLinkId?: string | null;
  details?: Record<string, unknown>;
};

export async function writeAudit(db: DbOrTx, entry: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    parentId: entry.parentId,
    action: entry.action,
    actorUserId: entry.actorUserId ?? null,
    shareLinkId: entry.shareLinkId ?? null,
    details: entry.details ?? null,
  });
}
