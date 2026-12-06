import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  allergies,
  conditions,
  doctors,
  documents,
  emergencyContacts,
  insurance,
  medications,
  parents,
} from "@/db/schema";
import { getDb } from "@/lib/db";
import { createDownloadUrl } from "@/lib/storage";
import { ageOn } from "@/lib/validation/parent";
import { cardLastUpdated, freshness } from "./card";

/**
 * The Spec §4 emergency card aggregate: everything the card shows, in one read. The caller must
 * have checked membership (any member, Viewers included: read-only is about editing, not hiding).
 * Only active medications are on the card. Emergency contacts come in the order to call them.
 */
export async function getEmergencyCard(parentId: string, now = new Date()) {
  const db = getDb();
  const [parent] = await db
    .select({
      id: parents.id,
      fullName: parents.fullName,
      dateOfBirth: parents.dateOfBirth,
      primaryLanguage: parents.primaryLanguage,
      homeAddress: parents.homeAddress,
      bloodType: parents.bloodType,
      photoDocumentId: parents.photoDocumentId,
      pharmacyName: parents.pharmacyName,
      pharmacyPhone: parents.pharmacyPhone,
      preferredHospital: parents.preferredHospital,
      noRegularMeds: parents.noRegularMeds,
      dnrStatus: parents.dnrStatus,
      proxyName: parents.proxyName,
      proxyPhone: parents.proxyPhone,
      cardUpdatedAt: parents.cardUpdatedAt,
    })
    .from(parents)
    .where(and(eq(parents.id, parentId), isNull(parents.deletedAt)));
  if (!parent) return null;

  const [allergyRows, conditionRows, medRows, doctorRows, plans, contactRows, directive, updated] =
    await Promise.all([
      db
        .select({
          id: allergies.id,
          allergen: allergies.allergen,
          reaction: allergies.reaction,
          severity: allergies.severity,
        })
        .from(allergies)
        .where(eq(allergies.parentId, parentId))
        .orderBy(asc(allergies.createdAt), asc(allergies.id)),
      db
        .select({ id: conditions.id, name: conditions.name })
        .from(conditions)
        .where(eq(conditions.parentId, parentId))
        .orderBy(asc(conditions.createdAt), asc(conditions.id)),
      db
        .select({
          id: medications.id,
          name: medications.name,
          dose: medications.dose,
          schedule: medications.schedule,
          purpose: medications.purpose,
        })
        .from(medications)
        .where(and(eq(medications.parentId, parentId), eq(medications.active, true)))
        .orderBy(asc(medications.createdAt), asc(medications.id)),
      // The first doctor added is the primary doctor, and comes first.
      db
        .select({
          id: doctors.id,
          name: doctors.name,
          specialty: doctors.specialty,
          officePhone: doctors.officePhone,
          afterHoursPhone: doctors.afterHoursPhone,
        })
        .from(doctors)
        .where(eq(doctors.parentId, parentId))
        .orderBy(asc(doctors.createdAt), asc(doctors.id)),
      db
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
        .orderBy(asc(insurance.createdAt), asc(insurance.id)),
      db
        .select({
          id: emergencyContacts.id,
          name: emergencyContacts.name,
          relationship: emergencyContacts.relationship,
          phone: emergencyContacts.phone,
          callOrder: emergencyContacts.callOrder,
        })
        .from(emergencyContacts)
        .where(eq(emergencyContacts.parentId, parentId))
        .orderBy(asc(emergencyContacts.callOrder), asc(emergencyContacts.createdAt)),
      // The newest signed advance directive, if one was uploaded.
      db
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.parentId, parentId), eq(documents.kind, "advance_directive")))
        .orderBy(desc(documents.createdAt), desc(documents.id))
        .limit(1),
      cardLastUpdated(db, parentId, parent.cardUpdatedAt),
    ]);

  const photoIds = [
    parent.photoDocumentId,
    ...plans.flatMap((plan) => [plan.frontDocumentId, plan.backDocumentId]),
  ].filter((id): id is string => Boolean(id));
  const urls = await photoUrls(parentId, photoIds);
  const { lastUpdatedAt, isStale, staleDays } = freshness(updated, now);

  return {
    profile: {
      id: parent.id,
      fullName: parent.fullName,
      dateOfBirth: parent.dateOfBirth,
      age: ageOn(parent.dateOfBirth, now),
      primaryLanguage: parent.primaryLanguage,
      homeAddress: parent.homeAddress,
      bloodType: parent.bloodType,
      photoUrl: parent.photoDocumentId ? (urls.get(parent.photoDocumentId) ?? null) : null,
      pharmacyName: parent.pharmacyName,
      pharmacyPhone: parent.pharmacyPhone,
      preferredHospital: parent.preferredHospital,
      noRegularMeds: parent.noRegularMeds,
    },
    allergies: allergyRows,
    conditions: conditionRows,
    medications: medRows,
    doctors: doctorRows,
    insurance: plans.map(({ frontDocumentId, backDocumentId, ...plan }) => ({
      ...plan,
      frontPhotoUrl: frontDocumentId ? (urls.get(frontDocumentId) ?? null) : null,
      backPhotoUrl: backDocumentId ? (urls.get(backDocumentId) ?? null) : null,
    })),
    emergencyContacts: contactRows,
    directives: {
      dnrStatus: parent.dnrStatus,
      proxyName: parent.proxyName,
      proxyPhone: parent.proxyPhone,
      documentId: (directive[0]?.id ?? null) as string | null,
    },
    meta: {
      lastUpdatedAt,
      isStale,
      staleDays,
      missingFlags: {
        dnrOrProxyEmpty: parent.dnrStatus === "unknown" || !parent.proxyName,
        insuranceEmpty: plans.length === 0,
      },
    },
  };
}
export type EmergencyCard = NonNullable<Awaited<ReturnType<typeof getEmergencyCard>>>;

/** Short-lived signed URLs for this parent's own photos. Anything not theirs is simply left out. */
async function photoUrls(parentId: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await getDb()
    .select({ id: documents.id, key: documents.storageKey })
    .from(documents)
    .where(and(eq(documents.parentId, parentId), inArray(documents.id, ids)));
  return new Map(
    await Promise.all(rows.map(async (row) => [row.id, await createDownloadUrl(row.key)] as const)),
  );
}

/** A signed URL to one of this parent's documents, or null if it is not theirs. */
export async function documentUrl(parentId: string, documentId: string): Promise<string | null> {
  const [doc] = await getDb()
    .select({ key: documents.storageKey })
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.parentId, parentId)));
  return doc ? createDownloadUrl(doc.key) : null;
}
