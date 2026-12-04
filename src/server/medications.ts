import { and, asc, desc, eq, isNull, like } from "drizzle-orm";
import type { z } from "zod";
import { auditLog, doctors, medications, parents, users } from "@/db/schema";
import { FieldProblem } from "@/lib/auth/http";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import type { medicationPatchSchema, medicationSchema } from "@/lib/validation/parent";
import { audit, checkDocument, photoUrl, touchCard } from "./parents";

// S10 (Step 8). A medication is never deleted: stopping moves it to "No longer taking", where it
// stays, and it can be started again. Every change moves the list's "Last updated" stamp, which is
// also what the card's stale rule (D4) reads.

type MedicationInput = z.output<typeof medicationSchema>;
type MedicationPatch = z.output<typeof medicationPatchSchema>;

/** The prescriber must be one of this parent's doctors, and a bottle photo really uploaded. */
async function checkLinks(
  db: DbOrTx,
  parentId: string,
  value: { doctorId?: string | null; bottleDocumentId?: string | null },
) {
  if (value.doctorId) {
    const [doctor] = await db
      .select({ id: doctors.id })
      .from(doctors)
      .where(and(eq(doctors.id, value.doctorId), eq(doctors.parentId, parentId)));
    if (!doctor)
      throw new FieldProblem({ doctorId: "Please choose one of your parent’s doctors." });
  }
  if (value.bottleDocumentId)
    await checkDocument(db, parentId, value.bottleDocumentId, "photo", "bottleDocumentId");
}

/** GET /parents/:id/medications: active first, then the ones no longer taken. null if no parent. */
export async function getMedications(parentId: string) {
  const db = getDb();
  const [parent] = await db
    .select({
      pharmacyName: parents.pharmacyName,
      noRegularMeds: parents.noRegularMeds,
      timeZone: parents.seniorTimezone,
    })
    .from(parents)
    .where(and(eq(parents.id, parentId), isNull(parents.deletedAt)));
  if (!parent) return null;

  const [rows, doctorRows, [last]] = await Promise.all([
    db
      .select({
        id: medications.id,
        name: medications.name,
        dose: medications.dose,
        schedule: medications.schedule,
        times: medications.times,
        purpose: medications.purpose,
        doctorId: medications.doctorId,
        prescriber: doctors.name,
        bottleDocumentId: medications.bottleDocumentId,
        active: medications.active,
        stoppedAt: medications.stoppedAt,
        updatedAt: medications.updatedAt,
      })
      .from(medications)
      .leftJoin(doctors, eq(doctors.id, medications.doctorId))
      .where(eq(medications.parentId, parentId))
      .orderBy(asc(medications.createdAt), asc(medications.id)),
    db
      .select({ id: doctors.id, name: doctors.name })
      .from(doctors)
      .where(eq(doctors.parentId, parentId))
      .orderBy(asc(doctors.createdAt), asc(doctors.id)),
    // Who made the latest change: the audit log is the only place that records it per list.
    db
      .select({ name: users.displayName, email: users.email })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(and(eq(auditLog.parentId, parentId), like(auditLog.action, "medication.%")))
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(1),
  ]);

  const list = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      bottlePhotoUrl: await photoUrl(db, row.bottleDocumentId),
    })),
  );
  const newest = rows.reduce<Date | null>(
    (latest, row) => (!latest || row.updatedAt > latest ? row.updatedAt : latest),
    null,
  );
  return {
    pharmacyName: parent.pharmacyName,
    noRegularMeds: parent.noRegularMeds,
    timeZone: parent.timeZone,
    active: list.filter((med) => med.active),
    // The most recently stopped first.
    inactive: list
      .filter((med) => !med.active)
      .sort((a, b) => (b.stoppedAt?.getTime() ?? 0) - (a.stoppedAt?.getTime() ?? 0)),
    lastUpdated: newest && {
      at: newest,
      by: last ? (last.name ?? last.email ?? null) : null,
    },
    doctors: doctorRows,
  };
}

export type MedicationList = NonNullable<Awaited<ReturnType<typeof getMedications>>>;
export type Medication = MedicationList["active"][number];

/** POST /parents/:id/medications. */
export async function addMedication(parentId: string, actor: CurrentUser, med: MedicationInput) {
  const db = getDb();
  await checkLinks(db, parentId, med);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(medications)
      .values({
        parentId,
        name: med.name,
        dose: med.dose,
        schedule: med.schedule,
        times: med.times ?? [],
        purpose: med.purpose ?? null,
        doctorId: med.doctorId ?? null,
        bottleDocumentId: med.bottleDocumentId ?? null,
      })
      .returning({ id: medications.id });
    // A real medication makes "No regular medications" untrue.
    await tx.update(parents).set({ noRegularMeds: false }).where(eq(parents.id, parentId));
    await touchCard(tx, parentId, actor.id, true);
    await audit(tx, parentId, actor.id, "medication.added");
    return row.id;
  });
}

/**
 * PATCH /medications/:id: only the keys sent change. `active: false` stops it (it stays in
 * history), `active: true` starts it again. false when this parent has no such medication.
 */
export async function updateMedication(
  parentId: string,
  actor: CurrentUser,
  medicationId: string,
  patch: MedicationPatch,
): Promise<boolean> {
  const db = getDb();
  await checkLinks(db, parentId, patch);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ active: medications.active })
      .from(medications)
      .where(and(eq(medications.id, medicationId), eq(medications.parentId, parentId)))
      .for("update");
    if (!row) return false;

    const { active, ...fields } = patch;
    const turning = active !== undefined && active !== row.active ? active : undefined;
    const changes = {
      ...fields,
      ...(turning === undefined ? {} : { active: turning, stoppedAt: turning ? null : new Date() }),
    };
    if (Object.keys(changes).length === 0) return true;

    await tx.update(medications).set(changes).where(eq(medications.id, medicationId));
    if (turning)
      await tx.update(parents).set({ noRegularMeds: false }).where(eq(parents.id, parentId));
    await touchCard(tx, parentId, actor.id, true);
    const action =
      turning === false
        ? "medication.stopped"
        : turning === true
          ? "medication.restarted"
          : "medication.edited";
    await audit(tx, parentId, actor.id, action);
    return true;
  });
}
