import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, or } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  alerts,
  allergies,
  auditLog,
  checkins,
  circles,
  conditions,
  doctors,
  documents,
  emergencyContacts,
  insurance,
  medications,
  memberships,
  notificationPreferences,
  parents,
  removalRequests,
  shareLinks,
  users,
} from "@/db/schema";
import { track } from "@/lib/analytics";
import { writeAudit } from "@/lib/audit";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { exportReadyEmail } from "@/lib/email/export-ready-email";
import { sendEmail } from "@/lib/email";
import { createDownloadUrl, DOWNLOAD_SECONDS, readObject, writeObject } from "@/lib/storage";
import { renderCardPdf, type CardPhoto } from "./card-pdf";
import { getEmergencyCard } from "./emergency-card";
import { parentZone } from "./share-links";

// Step 16 (Spec §4, data rights): the printable card, and everything kept about a parent as one
// JSON file. Both are built on the server from the database, never from what a browser sends.

/** The printer can only take these two; any other photo is left off the paper. */
const PRINTABLE = { "image/jpeg": "jpg", "image/png": "png" } as const;

async function cardPhoto(parentId: string): Promise<CardPhoto | null> {
  const [row] = await getDb()
    .select({ key: documents.storageKey, contentType: documents.contentType })
    .from(parents)
    .innerJoin(
      documents,
      and(eq(documents.id, parents.photoDocumentId), eq(documents.parentId, parents.id)),
    )
    .where(eq(parents.id, parentId));
  const format = row && PRINTABLE[row.contentType as keyof typeof PRINTABLE];
  if (!format) return null;
  const file = await readObject(row.key);
  return file ? { data: file.body, format } : null;
}

/** "Margaret Ellis" → "margaret-ellis", for a file name that every system accepts. */
export const fileSlug = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "-") || "card";

/** GET /parents/:id/export.pdf, for any member. null when the parent is gone. */
export async function exportCardPdf(parentId: string, actor: CurrentUser, now = new Date()) {
  const card = await getEmergencyCard(parentId, now);
  if (!card) return null;
  const [timeZone, photo] = await Promise.all([parentZone(parentId), cardPhoto(parentId)]);
  // A photo the renderer can't read is simply left off: the card still prints (tested).
  const pdf = await renderCardPdf(card, { timeZone, photo });
  await writeAudit(getDb(), { parentId, actorUserId: actor.id, action: "export.pdf" });
  track("export_downloaded");
  return { pdf, fileName: `${fileSlug(card.profile.fullName)}-emergency-card.pdf` };
}

/**
 * Secrets never leave the server: every key ending in "hash" is dropped, at any depth. Token hashes
 * are already left out of each query; this is the backstop for a column added later.
 */
export function withoutHashes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutHashes);
  if (value instanceof Date || value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !/hash$/i.test(key))
      .map(([key, inner]) => [key, withoutHashes(inner)]),
  );
}

const byCreated = (table: { createdAt: AnyPgColumn; id: AnyPgColumn }) => [
  asc(table.createdAt),
  asc(table.id),
];

const describeSeconds = (seconds: number) =>
  seconds % 3600 === 0 ? `${seconds / 3600} hours` : `${seconds / 60} minutes`;

/** GET /parents/:id/export.json, for Admins: the whole record, in one file. */
export async function exportJson(
  parentId: string,
  actor: CurrentUser,
  now = new Date(),
  { linkSeconds = DOWNLOAD_SECONDS }: { linkSeconds?: number } = {},
) {
  const db = getDb();
  const [parent] = await db.select().from(parents).where(eq(parents.id, parentId));
  if (!parent || parent.deletedAt) return null;
  const [circle] = await db
    .select({ id: circles.id, createdAt: circles.createdAt })
    .from(circles)
    .where(eq(circles.parentId, parentId));

  const [
    members,
    conditionRows,
    allergyRows,
    medicationRows,
    doctorRows,
    insuranceRows,
    contactRows,
    documentRows,
    checkinRows,
    shareRows,
    auditRows,
    removalRows,
  ] = await Promise.all([
    db
      .select({
        id: memberships.id,
        role: memberships.role,
        status: memberships.status,
        relationship: memberships.relationship,
        invitedName: memberships.invitedName,
        inviteExpiresAt: memberships.inviteExpiresAt,
        invitedByUserId: memberships.invitedByUserId,
        consentAt: memberships.consentAt,
        userId: memberships.userId,
        name: users.displayName,
        email: users.email,
        createdAt: memberships.createdAt,
        updatedAt: memberships.updatedAt,
      })
      .from(memberships)
      .leftJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.circleId, circle?.id ?? parentId))
      .orderBy(...byCreated(memberships)),
    db
      .select()
      .from(conditions)
      .where(eq(conditions.parentId, parentId))
      .orderBy(...byCreated(conditions)),
    db
      .select()
      .from(allergies)
      .where(eq(allergies.parentId, parentId))
      .orderBy(...byCreated(allergies)),
    // Stopped medications too: the export is the whole history, not just the card.
    db
      .select()
      .from(medications)
      .where(eq(medications.parentId, parentId))
      .orderBy(...byCreated(medications)),
    db
      .select()
      .from(doctors)
      .where(eq(doctors.parentId, parentId))
      .orderBy(...byCreated(doctors)),
    db
      .select()
      .from(insurance)
      .where(eq(insurance.parentId, parentId))
      .orderBy(...byCreated(insurance)),
    db
      .select()
      .from(emergencyContacts)
      .where(eq(emergencyContacts.parentId, parentId))
      .orderBy(asc(emergencyContacts.callOrder), asc(emergencyContacts.createdAt)),
    db
      .select({
        id: documents.id,
        title: documents.title,
        kind: documents.kind,
        contentType: documents.contentType,
        sizeBytes: documents.sizeBytes,
        uploadedByUserId: documents.uploadedByUserId,
        createdAt: documents.createdAt,
        updatedAt: documents.updatedAt,
        storageKey: documents.storageKey,
      })
      .from(documents)
      .where(eq(documents.parentId, parentId))
      .orderBy(...byCreated(documents)),
    db
      .select({
        id: checkins.id,
        localDate: checkins.localDate,
        status: checkins.status,
        dueAt: checkins.dueAt,
        graceEndsAt: checkins.graceEndsAt,
        checkedInAt: checkins.checkedInAt,
        method: checkins.method,
        timeZone: checkins.timeZone,
        promptSentAt: checkins.promptSentAt,
        escalatedAt: checkins.escalatedAt,
        acknowledgedAt: checkins.acknowledgedAt,
        acknowledgedByUserId: checkins.acknowledgedByUserId,
        resolvedAt: checkins.resolvedAt,
        resolvedByUserId: checkins.resolvedByUserId,
        resolution: checkins.resolution,
        resolutionNote: checkins.resolutionNote,
        createdAt: checkins.createdAt,
      })
      .from(checkins)
      .where(eq(checkins.parentId, parentId))
      .orderBy(asc(checkins.localDate)),
    // Metadata only: a link is never shown again after it is made.
    db
      .select({
        id: shareLinks.id,
        createdAt: shareLinks.createdAt,
        expiresAt: shareLinks.expiresAt,
        revokedAt: shareLinks.revokedAt,
        createdByUserId: shareLinks.createdByUserId,
      })
      .from(shareLinks)
      .where(eq(shareLinks.parentId, parentId))
      .orderBy(...byCreated(shareLinks)),
    db
      .select()
      .from(auditLog)
      .where(eq(auditLog.parentId, parentId))
      .orderBy(...byCreated(auditLog)),
    db
      .select()
      .from(removalRequests)
      .where(eq(removalRequests.parentId, parentId))
      .orderBy(...byCreated(removalRequests)),
  ]);

  const checkinIds = checkinRows.map((row) => row.id);
  const memberIds = members.map((row) => row.id);
  const contactIds = contactRows.map((row) => row.id);
  const [alertRows, preferenceRows, documentList] = await Promise.all([
    checkinIds.length
      ? db
          .select({
            id: alerts.id,
            checkinId: alerts.checkinId,
            kind: alerts.kind,
            channel: alerts.channel,
            status: alerts.status,
            recipientName: alerts.recipientName,
            membershipId: alerts.membershipId,
            emergencyContactId: alerts.emergencyContactId,
            sentAt: alerts.sentAt,
            error: alerts.error,
            createdAt: alerts.createdAt,
          })
          .from(alerts)
          .where(inArray(alerts.checkinId, checkinIds))
          .orderBy(...byCreated(alerts))
      : [],
    memberIds.length || contactIds.length
      ? db
          .select({
            membershipId: notificationPreferences.membershipId,
            emergencyContactId: notificationPreferences.emergencyContactId,
            channel: notificationPreferences.channel,
            enabled: notificationPreferences.enabled,
          })
          .from(notificationPreferences)
          .where(
            or(
              memberIds.length
                ? inArray(notificationPreferences.membershipId, memberIds)
                : undefined,
              contactIds.length
                ? inArray(notificationPreferences.emergencyContactId, contactIds)
                : undefined,
            ),
          )
      : [],
    Promise.all(
      documentRows.map(async ({ storageKey, ...doc }) => ({
        ...doc,
        downloadUrl: await createDownloadUrl(storageKey, { seconds: linkSeconds }),
      })),
    ),
  ]);

  await writeAudit(db, { parentId, actorUserId: actor.id, action: "export.json" });
  track("export_downloaded");
  const linksExpireAt = new Date(now.getTime() + linkSeconds * 1000);
  return {
    fileName: `${fileSlug(parent.fullName)}-nextofkin-export.json`,
    data: withoutHashes({
      exportedAt: now,
      exportedByUserId: actor.id,
      notes: {
        documents: `Each document's downloadUrl stops working at ${linksExpireAt.toISOString()} (${describeSeconds(linkSeconds)} after this export). Export again for new links.`,
        shareLinks:
          "Only when each link was made, expires and was revoked. The links themselves are never stored.",
      },
      parent,
      circle: circle ?? null,
      memberships: members,
      conditions: conditionRows,
      allergies: allergyRows,
      medications: medicationRows,
      doctors: doctorRows,
      insurance: insuranceRows,
      emergencyContacts: contactRows,
      notificationPreferences: preferenceRows,
      documents: documentList,
      checkins: checkinRows,
      alerts: alertRows,
      shareLinks: shareRows,
      removalRequests: removalRows,
      auditLog: auditRows,
    }),
  };
}

/**
 * S14's "We'll email it if it takes a while": past this many documents the export is made after
 * the answer, and emailed as a signed link. Never as an attachment: medical data stays out of mail.
 */
export const LARGE_EXPORT_DOCUMENTS = 50;
export const EMAILED_LINK_SECONDS = 24 * 3600;

export async function exportIsLarge(parentId: string) {
  const [row] = await getDb()
    .select({ n: count() })
    .from(documents)
    .where(eq(documents.parentId, parentId));
  return row.n > LARGE_EXPORT_DOCUMENTS;
}

/** Makes the export, keeps it under the parent's own folder, and emails a 24-hour link to it. */
export async function emailJsonExport(parentId: string, actor: CurrentUser, now = new Date()) {
  const made = await exportJson(parentId, actor, now, { linkSeconds: EMAILED_LINK_SECONDS });
  if (!made) return false;
  const key = `parents/${parentId}/exports/${randomUUID()}`;
  await writeObject(key, Buffer.from(JSON.stringify(made.data, null, 2)), "application/json");
  const link = await createDownloadUrl(key, {
    seconds: EMAILED_LINK_SECONDS,
    fileName: made.fileName,
  });
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  const parent = made.data as { parent: { fullName: string } };
  await sendEmail(
    exportReadyEmail({
      to: actor.email,
      name: parent.parent.fullName,
      link: new URL(link, appUrl).toString(),
      expiresAt: new Date(now.getTime() + EMAILED_LINK_SECONDS * 1000),
    }),
  );
  return true;
}
