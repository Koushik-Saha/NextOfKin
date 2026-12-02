import { and, asc, count, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import type { z } from "zod";
import {
  allergies,
  auditLog,
  circles,
  conditions,
  doctors,
  documents,
  emergencyContacts,
  insurance,
  medications,
  memberships,
  parents,
  users,
} from "@/db/schema";
import { FieldProblem } from "@/lib/auth/http";
import { newSeniorLink } from "@/lib/auth/senior-keys";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import { createDownloadUrl, objectExists } from "@/lib/storage";
import type {
  allergySchema,
  conditionSchema,
  doctorSchema,
  emergencyContactSchema,
  insuranceSchema,
  medicationSchema,
  parentPatchSchema,
  profileSchema,
} from "@/lib/validation/parent";
import { cardLastUpdated, freshness } from "./card";
import { todayStatus } from "./checkin-status";

type Input<T extends z.ZodType> = z.output<T>;

const seniorUrl = (token: string) => {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  return new URL(`/senior/t/${token}`, appUrl).toString();
};

export async function audit(db: DbOrTx, parentId: string, actorUserId: string, action: string) {
  await db.insert(auditLog).values({ parentId, actorUserId, action });
}

/** Marks the card as just changed by this person ("Last updated Nov 29 by Sarah"). */
export async function touchCard(db: DbOrTx, parentId: string, actorUserId: string, meds = false) {
  const now = new Date();
  await db
    .update(parents)
    .set({
      cardUpdatedAt: now,
      cardUpdatedByUserId: actorUserId,
      ...(meds ? { medsUpdatedAt: now } : {}),
    })
    .where(eq(parents.id, parentId));
}

/**
 * Creates the parent, their circle, the creator as Admin, and the senior with a personal link. The
 * link is returned this once: only its hash is stored, so nothing can show it again.
 */
export async function createParent(
  user: CurrentUser,
  profile: Input<typeof profileSchema>,
): Promise<{ id: string; seniorLink: string }> {
  const link = newSeniorLink();
  const id = await getDb().transaction(async (tx) => {
    const [parent] = await tx.insert(parents).values(profile).returning({ id: parents.id });
    const [circle] = await tx
      .insert(circles)
      .values({ parentId: parent.id })
      .returning({ id: circles.id });
    await tx.insert(memberships).values([
      {
        circleId: circle.id,
        userId: user.id,
        role: "admin",
        status: "active",
        notifyPush: true,
        notifySms: true,
        notifyEmail: true,
      },
      { circleId: circle.id, role: "senior", status: "active", linkTokenHash: link.tokenHash },
    ]);
    await audit(tx, parent.id, user.id, "parent.created");
    await touchCard(tx, parent.id, user.id);
    return parent.id;
  });
  return { id, seniorLink: seniorUrl(link.token) };
}

/** Every parent this person is an active member of, oldest first. No switcher: just a plain list. */
export async function listParents(userId: string) {
  return getDb()
    .select({ id: parents.id, fullName: parents.fullName, role: memberships.role })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        isNull(parents.deletedAt),
      ),
    )
    .orderBy(asc(parents.createdAt), asc(parents.id));
}

const SAFE_PARENT_FIELDS = {
  id: parents.id,
  fullName: parents.fullName,
  dateOfBirth: parents.dateOfBirth,
  primaryLanguage: parents.primaryLanguage,
  homeAddress: parents.homeAddress,
  bloodType: parents.bloodType,
  notes: parents.notes,
  photoDocumentId: parents.photoDocumentId,
  phone: parents.phone,
  pharmacyName: parents.pharmacyName,
  pharmacyPhone: parents.pharmacyPhone,
  preferredHospital: parents.preferredHospital,
  dnrStatus: parents.dnrStatus,
  proxyName: parents.proxyName,
  proxyPhone: parents.proxyPhone,
  checkinTime: parents.checkinTime,
  graceMinutes: parents.graceMinutes,
  seniorTimezone: parents.seniorTimezone,
  noRegularMeds: parents.noRegularMeds,
  checklistDismissedAt: parents.checklistDismissedAt,
  cardUpdatedAt: parents.cardUpdatedAt,
  medsUpdatedAt: parents.medsUpdatedAt,
};

export type ChecklistItem = {
  key: "card" | "meds" | "contacts" | "family" | "checkin";
  label: string;
  done: boolean;
  step: number;
};

/** Everything the dashboard and the wizard show. The caller must have checked membership. */
export async function getParent(parentId: string, now = new Date()) {
  const db = getDb();
  const [parent] = await db
    .select(SAFE_PARENT_FIELDS)
    .from(parents)
    .where(and(eq(parents.id, parentId), isNull(parents.deletedAt)));
  if (!parent) return null;
  const [conditionRows, allergyRows, medRows, contactRows, doctorRows, insuranceRows, people] =
    await Promise.all([
      db
        .select({ id: conditions.id, name: conditions.name })
        .from(conditions)
        .where(eq(conditions.parentId, parentId))
        .orderBy(asc(conditions.createdAt)),
      db
        .select({
          id: allergies.id,
          allergen: allergies.allergen,
          severity: allergies.severity,
          reaction: allergies.reaction,
        })
        .from(allergies)
        .where(eq(allergies.parentId, parentId))
        .orderBy(asc(allergies.createdAt)),
      db
        .select({
          id: medications.id,
          name: medications.name,
          dose: medications.dose,
          schedule: medications.schedule,
          purpose: medications.purpose,
          doctorId: medications.doctorId,
          active: medications.active,
          stoppedAt: medications.stoppedAt,
        })
        .from(medications)
        .where(eq(medications.parentId, parentId))
        .orderBy(asc(medications.createdAt)),
      db
        .select({
          id: emergencyContacts.id,
          name: emergencyContacts.name,
          relationship: emergencyContacts.relationship,
          phone: emergencyContacts.phone,
          email: emergencyContacts.email,
          notifyOnMiss: sql<boolean>`${emergencyContacts.notifySms} or ${emergencyContacts.notifyEmail}`,
        })
        .from(emergencyContacts)
        .where(eq(emergencyContacts.parentId, parentId))
        .orderBy(asc(emergencyContacts.callOrder)),
      db
        .select({
          id: doctors.id,
          name: doctors.name,
          officePhone: doctors.officePhone,
          afterHoursPhone: doctors.afterHoursPhone,
          specialty: doctors.specialty,
        })
        .from(doctors)
        .where(eq(doctors.parentId, parentId))
        .orderBy(asc(doctors.createdAt)),
      db
        .select({
          kind: insurance.kind,
          planName: insurance.planName,
          memberId: insurance.memberId,
          groupNumber: insurance.groupNumber,
          frontDocumentId: insurance.frontDocumentId,
          backDocumentId: insurance.backDocumentId,
        })
        .from(insurance)
        .where(eq(insurance.parentId, parentId))
        .orderBy(asc(insurance.createdAt), asc(insurance.id))
        .limit(1),
      db
        .select({
          role: memberships.role,
          status: memberships.status,
          name: sql<string | null>`coalesce(${users.displayName}, ${memberships.invitedName})`,
        })
        .from(memberships)
        .innerJoin(circles, eq(circles.id, memberships.circleId))
        .leftJoin(users, eq(users.id, memberships.userId))
        .where(
          and(eq(circles.parentId, parentId), inArray(memberships.status, ["active", "invited"])),
        ),
    ]);

  const activeMeds = medRows.filter((med) => med.active).length;
  const family = people.filter((person) => person.role !== "senior");
  const checklist: ChecklistItem[] = [
    {
      key: "card",
      label: "Emergency card",
      done: conditionRows.length > 0 || allergyRows.length > 0 || parent.dnrStatus !== "unknown",
      step: 2,
    },
    { key: "meds", label: "Medications", done: activeMeds > 0 || parent.noRegularMeds, step: 3 },
    { key: "contacts", label: "Emergency contacts", done: contactRows.length > 0, step: 4 },
    { key: "family", label: "Family invited", done: family.length > 1, step: 5 },
    { key: "checkin", label: "Daily check-in", done: parent.checkinTime !== null, step: 5 },
  ];

  return {
    ...parent,
    photoUrl: await photoUrl(db, parent.photoDocumentId),
    conditions: conditionRows,
    allergies: allergyRows,
    medications: medRows,
    emergencyContacts: contactRows,
    doctors: doctorRows,
    insurance: insuranceRows[0] ?? null,
    family: family.map(({ role, status, name }) => ({ role, status, name })),
    today: await todayStatus(db, parent, now),
    checklist,
    showChecklist: !parent.checklistDismissedAt && checklist.some((item) => !item.done),
    staleDays: freshness(await cardLastUpdated(db, parentId, parent.cardUpdatedAt), now).staleDays,
  };
}
export type ParentView = NonNullable<Awaited<ReturnType<typeof getParent>>>;

export async function photoUrl(db: DbOrTx, documentId: string | null): Promise<string | null> {
  if (!documentId) return null;
  const [doc] = await db
    .select({ key: documents.storageKey })
    .from(documents)
    .where(eq(documents.id, documentId));
  return doc ? createDownloadUrl(doc.key) : null;
}

/** A document of this parent, of this kind, whose file was really uploaded. */
export async function checkDocument(
  db: DbOrTx,
  parentId: string,
  documentId: string,
  kind: "photo" | "insurance",
  field: string,
) {
  const [doc] = await db
    .select({ key: documents.storageKey })
    .from(documents)
    .where(
      and(eq(documents.id, documentId), eq(documents.parentId, parentId), eq(documents.kind, kind)),
    );
  if (!doc || !(await objectExists(doc.key)))
    throw new FieldProblem({ [field]: "That photo didn’t finish uploading. Please try again." });
}

/** PATCH /parents/:id. Only the keys that were sent change. The caller must be an Admin. */
export async function updateParent(
  parentId: string,
  actor: CurrentUser,
  patch: Input<typeof parentPatchSchema>,
) {
  const db = getDb();
  const { checklistDismissed, noRegularMeds, ...fields } = patch;
  if (fields.photoDocumentId)
    await checkDocument(db, parentId, fields.photoDocumentId, "photo", "photoDocumentId");
  await db.transaction(async (tx) => {
    const set: Partial<typeof parents.$inferInsert> = { ...fields };
    if (checklistDismissed !== undefined)
      set.checklistDismissedAt = checklistDismissed ? new Date() : null;
    if (noRegularMeds !== undefined) set.noRegularMeds = noRegularMeds;
    if (Object.keys(set).length > 0)
      await tx.update(parents).set(set).where(eq(parents.id, parentId));
    const cardChanged = Object.keys(fields).some(
      (key) => !["checkinTime", "graceMinutes", "phone"].includes(key),
    );
    if (cardChanged || noRegularMeds !== undefined) {
      await touchCard(tx, parentId, actor.id, noRegularMeds !== undefined);
      await audit(tx, parentId, actor.id, "card.edited");
    } else if (Object.keys(fields).length > 0) {
      await audit(tx, parentId, actor.id, "checkin.settings_changed");
    }
  });
}

/**
 * Saves a whole list in one go: rows with an id are updated, new rows inserted, missing rows removed.
 * Ids from another parent are refused, so a request can never reach into another family.
 */
async function saveList<Row extends { id?: string }>(
  tx: DbOrTx,
  table: typeof conditions | typeof allergies | typeof doctors | typeof emergencyContacts,
  parentId: string,
  rows: Row[],
  values: (row: Row, index: number) => Record<string, unknown>,
) {
  const existing = await tx
    .select({ id: table.id })
    .from(table)
    .where(eq(table.parentId, parentId));
  const own = new Set(existing.map((row) => row.id));
  const foreign = rows.findIndex((row) => row.id && !own.has(row.id));
  if (foreign >= 0)
    throw new FieldProblem({
      [`${foreign}`]: "This row has changed elsewhere. Please reload the page.",
    });
  const kept = rows.flatMap((row) => (row.id ? [row.id] : []));
  await tx
    .delete(table)
    .where(and(eq(table.parentId, parentId), kept.length ? notInArray(table.id, kept) : undefined));
  for (const [index, row] of rows.entries()) {
    if (row.id) await tx.update(table).set(values(row, index)).where(eq(table.id, row.id));
    else await tx.insert(table).values({ parentId, ...values(row, index) } as never);
  }
}

export async function saveConditions(
  parentId: string,
  actor: CurrentUser,
  rows: Input<typeof conditionSchema>[],
) {
  await getDb().transaction(async (tx) => {
    await saveList(tx, conditions, parentId, rows, ({ name }) => ({ name }));
    await touchCard(tx, parentId, actor.id);
    await audit(tx, parentId, actor.id, "card.edited");
  });
}

export async function saveAllergies(
  parentId: string,
  actor: CurrentUser,
  rows: Input<typeof allergySchema>[],
) {
  await getDb().transaction(async (tx) => {
    await saveList(tx, allergies, parentId, rows, ({ allergen, severity, reaction }) => ({
      allergen,
      severity,
      reaction: reaction ?? null,
    }));
    await touchCard(tx, parentId, actor.id);
    await audit(tx, parentId, actor.id, "card.edited");
  });
}

export async function saveDoctors(
  parentId: string,
  actor: CurrentUser,
  rows: Input<typeof doctorSchema>[],
) {
  await getDb().transaction(async (tx) => {
    await saveList(
      tx,
      doctors,
      parentId,
      rows,
      ({ name, officePhone, afterHoursPhone, specialty }) => ({
        name,
        officePhone,
        afterHoursPhone: afterHoursPhone ?? null,
        specialty: specialty ?? null,
      }),
    );
    await touchCard(tx, parentId, actor.id);
    await audit(tx, parentId, actor.id, "card.edited");
  });
}

/** The order of the list is the order to call in. */
export async function saveEmergencyContacts(
  parentId: string,
  actor: CurrentUser,
  rows: Input<typeof emergencyContactSchema>[],
) {
  await getDb().transaction(async (tx) => {
    // Shift existing call orders out of the way first, so reordering never trips over itself.
    await tx
      .update(emergencyContacts)
      .set({ callOrder: sql`${emergencyContacts.callOrder} + 1000` })
      .where(eq(emergencyContacts.parentId, parentId));
    await saveList(
      tx,
      emergencyContacts,
      parentId,
      rows,
      ({ name, relationship, phone, email, notifyOnMiss }, index) => ({
        name,
        relationship,
        phone,
        email: email ?? null,
        callOrder: index + 1,
        notifySms: notifyOnMiss,
        notifyEmail: notifyOnMiss && Boolean(email),
      }),
    );
    await touchCard(tx, parentId, actor.id);
    await audit(tx, parentId, actor.id, "card.edited");
  });
}

/** Both card photos, if sent, must be this parent's insurance documents with their files uploaded. */
export async function checkInsurancePhotos(
  db: DbOrTx,
  parentId: string,
  value: { frontDocumentId?: string | null; backDocumentId?: string | null },
) {
  if (value.frontDocumentId)
    await checkDocument(db, parentId, value.frontDocumentId, "insurance", "frontDocumentId");
  if (value.backDocumentId)
    await checkDocument(db, parentId, value.backDocumentId, "insurance", "backDocumentId");
}

/**
 * The wizard's one plan: the first one on file. Any other plans added from the card's edit screen
 * are left alone. null removes only this plan.
 */
export async function saveInsurance(
  parentId: string,
  actor: CurrentUser,
  value: Input<typeof insuranceSchema> | null,
) {
  const db = getDb();
  if (value) await checkInsurancePhotos(db, parentId, value);
  await db.transaction(async (tx) => {
    const [first] = await tx
      .select({ id: insurance.id })
      .from(insurance)
      .where(eq(insurance.parentId, parentId))
      .orderBy(asc(insurance.createdAt), asc(insurance.id))
      .limit(1);
    const fields = value && {
      kind: value.kind,
      planName: value.planName,
      memberId: value.memberId ?? null,
      groupNumber: value.groupNumber ?? null,
      frontDocumentId: value.frontDocumentId ?? null,
      backDocumentId: value.backDocumentId ?? null,
    };
    if (!fields) {
      if (first) await tx.delete(insurance).where(eq(insurance.id, first.id));
    } else if (first) {
      await tx.update(insurance).set(fields).where(eq(insurance.id, first.id));
    } else {
      await tx.insert(insurance).values({ parentId, ...fields });
    }
    await touchCard(tx, parentId, actor.id);
    await audit(tx, parentId, actor.id, "card.edited");
  });
}

export async function addMedication(
  parentId: string,
  actor: CurrentUser,
  med: Input<typeof medicationSchema>,
) {
  const db = getDb();
  if (med.doctorId) {
    const [doctor] = await db
      .select({ id: doctors.id })
      .from(doctors)
      .where(and(eq(doctors.id, med.doctorId), eq(doctors.parentId, parentId)));
    if (!doctor)
      throw new FieldProblem({ doctorId: "Please choose one of your parent’s doctors." });
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(medications)
      .values({
        parentId,
        name: med.name,
        dose: med.dose,
        schedule: med.schedule,
        purpose: med.purpose ?? null,
        doctorId: med.doctorId ?? null,
      })
      .returning({ id: medications.id });
    // A real medication makes "No regular medications" untrue.
    await tx.update(parents).set({ noRegularMeds: false }).where(eq(parents.id, parentId));
    await touchCard(tx, parentId, actor.id, true);
    await audit(tx, parentId, actor.id, "medication.added");
    return row.id;
  });
}

/** Stopping a medication never deletes it: it moves to history and leaves the card. */
export async function stopMedication(
  parentId: string,
  actor: CurrentUser,
  medicationId: string,
): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .update(medications)
      .set({ active: false, stoppedAt: new Date() })
      .where(
        and(
          eq(medications.id, medicationId),
          eq(medications.parentId, parentId),
          eq(medications.active, true),
        ),
      )
      .returning({ id: medications.id });
    if (!row) return false;
    await touchCard(tx, parentId, actor.id, true);
    await audit(tx, parentId, actor.id, "medication.stopped");
    return true;
  });
}

/** Counts used by the dashboard's quick actions. */
export async function familyCount(parentId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .where(
      and(
        eq(circles.parentId, parentId),
        eq(memberships.status, "active"),
        ne(memberships.role, "senior"),
      ),
    );
  return row?.n ?? 0;
}
