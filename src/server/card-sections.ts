import { and, asc, eq, max, sql } from "drizzle-orm";
import { z } from "zod";
import { allergies, conditions, doctors, emergencyContacts, insurance } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import {
  allergySchema,
  conditionSchema,
  doctorSchema,
  emergencyContactSchema,
  insuranceSchema,
  patchOf,
  rowOf,
} from "@/lib/validation/parent";
import { audit, checkInsurancePhotos, touchCard } from "./parents";

// The card's list sections, one row at a time (S09 per-section save, decision D8):
// GET list, POST, PATCH /:id, DELETE /:id, like medications. Each write touches only its own row,
// marks the card as changed, and is audited. A row id from another parent is simply "not found".

const contactRow = rowOf(emergencyContactSchema);

/** The same field rules as the wizard: one source of truth in src/lib/validation. */
export const SECTION_RULES = {
  conditions: { add: rowOf(conditionSchema), patch: patchOf(rowOf(conditionSchema)) },
  allergies: { add: rowOf(allergySchema), patch: patchOf(rowOf(allergySchema)) },
  doctors: { add: rowOf(doctorSchema), patch: patchOf(rowOf(doctorSchema)) },
  insurance: { add: insuranceSchema.strict(), patch: patchOf(insuranceSchema.strict()) },
  "emergency-contacts": {
    add: contactRow,
    /** position moves the contact in the calling order, 1 being called first. */
    patch: patchOf(contactRow.extend({ position: z.number().int().min(1).max(100) })),
  },
} as const;
export type Section = keyof typeof SECTION_RULES;
export type AddInput<S extends Section> = z.output<(typeof SECTION_RULES)[S]["add"]>;
export type PatchInput<S extends Section> = z.output<(typeof SECTION_RULES)[S]["patch"]>;

const TABLES = {
  conditions,
  allergies,
  doctors,
  insurance,
  "emergency-contacts": emergencyContacts,
} as const;
type AnyTable = typeof conditions;
const table = (section: Section) => TABLES[section] as unknown as AnyTable;

/** Stored columns for a contact: one "tell them" switch means texts, and email when there is one. */
function contactColumns(
  values: Partial<AddInput<"emergency-contacts">>,
  current?: { email: string | null; notifySms: boolean },
) {
  const { notifyOnMiss, ...rest } = values;
  const notify = notifyOnMiss ?? current?.notifySms ?? false;
  const email = values.email !== undefined ? values.email : (current?.email ?? null);
  const touchesNotify = notifyOnMiss !== undefined || values.email !== undefined;
  return {
    ...rest,
    ...(touchesNotify ? { notifySms: notify, notifyEmail: notify && Boolean(email) } : {}),
  };
}

async function write<T>(parentId: string, actor: CurrentUser, change: (tx: DbOrTx) => Promise<T>) {
  return getDb().transaction(async (tx) => {
    const result = await change(tx);
    if (result !== false) {
      await touchCard(tx, parentId, actor.id);
      await audit(tx, parentId, actor.id, "card.edited");
    }
    return result;
  });
}

/** Renumbers the calling order 1, 2, 3… with the given contact (if any) at `position`. */
async function renumberContacts(tx: DbOrTx, parentId: string, move?: [string, number]) {
  const rows = await tx
    .select({ id: emergencyContacts.id })
    .from(emergencyContacts)
    .where(eq(emergencyContacts.parentId, parentId))
    .orderBy(asc(emergencyContacts.callOrder), asc(emergencyContacts.createdAt));
  const ids = rows.map((row) => row.id);
  if (move) {
    const [id, position] = move;
    ids.splice(ids.indexOf(id), 1);
    ids.splice(Math.min(position, ids.length + 1) - 1, 0, id);
  }
  for (const [index, id] of ids.entries()) {
    await tx
      .update(emergencyContacts)
      .set({ callOrder: index + 1 })
      .where(
        and(eq(emergencyContacts.id, id), sql`${emergencyContacts.callOrder} <> ${index + 1}`),
      );
  }
}

export async function listRows(section: Section, parentId: string) {
  const db = getDb();
  switch (section) {
    case "emergency-contacts":
      return db
        .select({
          id: emergencyContacts.id,
          name: emergencyContacts.name,
          relationship: emergencyContacts.relationship,
          phone: emergencyContacts.phone,
          email: emergencyContacts.email,
          notifyOnMiss: sql<boolean>`${emergencyContacts.notifySms} or ${emergencyContacts.notifyEmail}`,
          callOrder: emergencyContacts.callOrder,
        })
        .from(emergencyContacts)
        .where(eq(emergencyContacts.parentId, parentId))
        .orderBy(asc(emergencyContacts.callOrder), asc(emergencyContacts.createdAt));
    default: {
      const t = table(section);
      const rows = await db
        .select()
        .from(t)
        .where(eq(t.parentId, parentId))
        .orderBy(asc(t.createdAt), asc(t.id));
      const internal = new Set(["parentId", "createdAt", "updatedAt"]);
      return rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([key]) => !internal.has(key))),
      );
    }
  }
}

/** Adds one row and returns its id. */
export async function addRow<S extends Section>(
  section: S,
  parentId: string,
  actor: CurrentUser,
  values: AddInput<S>,
): Promise<string> {
  if (section === "insurance")
    await checkInsurancePhotos(getDb(), parentId, values as AddInput<"insurance">);
  return write(parentId, actor, async (tx) => {
    let columns: Record<string, unknown> = values;
    if (section === "emergency-contacts") {
      const [last] = await tx
        .select({ n: max(emergencyContacts.callOrder) })
        .from(emergencyContacts)
        .where(eq(emergencyContacts.parentId, parentId));
      columns = {
        ...contactColumns(values as AddInput<"emergency-contacts">),
        callOrder: (last?.n ?? 0) + 1,
      };
    }
    const t = table(section);
    const [row] = await tx
      .insert(t)
      .values({ ...columns, parentId } as never)
      .returning({ id: t.id });
    return row.id;
  });
}

/** Changes only the sent fields of one row. False when the row is not this parent's. */
export async function updateRow<S extends Section>(
  section: S,
  parentId: string,
  actor: CurrentUser,
  rowId: string,
  patch: PatchInput<S>,
): Promise<boolean> {
  if (section === "insurance")
    await checkInsurancePhotos(getDb(), parentId, patch as PatchInput<"insurance">);
  return write(parentId, actor, async (tx) => {
    const t = table(section);
    const own = and(eq(t.id, rowId), eq(t.parentId, parentId));
    if (section === "emergency-contacts") {
      const { position, ...fields } = patch as PatchInput<"emergency-contacts">;
      const [current] = await tx
        .select({ email: emergencyContacts.email, notifySms: emergencyContacts.notifySms })
        .from(emergencyContacts)
        .where(own);
      if (!current) return false;
      const set = contactColumns(fields, current);
      if (Object.keys(set).length > 0) await tx.update(emergencyContacts).set(set).where(own);
      else await tx.update(emergencyContacts).set({ updatedAt: new Date() }).where(own);
      if (position !== undefined) await renumberContacts(tx, parentId, [rowId, position]);
      return true;
    }
    const set = Object.keys(patch).length > 0 ? patch : { updatedAt: new Date() };
    const changed = await tx
      .update(t)
      .set(set as never)
      .where(own)
      .returning({ id: t.id });
    return changed.length > 0;
  });
}

/** Removes one row. False when the row is not this parent's. */
export async function removeRow(
  section: Section,
  parentId: string,
  actor: CurrentUser,
  rowId: string,
): Promise<boolean> {
  return write(parentId, actor, async (tx) => {
    const t = table(section);
    const gone = await tx
      .delete(t)
      .where(and(eq(t.id, rowId), eq(t.parentId, parentId)))
      .returning({ id: t.id });
    if (gone.length === 0) return false;
    if (section === "emergency-contacts") await renumberContacts(tx, parentId);
    return true;
  });
}

/** Every insurance plan on file, oldest first: the first is the one the wizard edits. */
export async function listInsurance(parentId: string) {
  return getDb()
    .select({
      id: insurance.id,
      kind: insurance.kind,
      planName: insurance.planName,
      memberId: insurance.memberId,
      groupNumber: insurance.groupNumber,
      frontDocumentId: insurance.frontDocumentId,
      backDocumentId: insurance.backDocumentId,
    })
    .from(insurance)
    .where(eq(insurance.parentId, parentId))
    .orderBy(asc(insurance.createdAt), asc(insurance.id));
}
