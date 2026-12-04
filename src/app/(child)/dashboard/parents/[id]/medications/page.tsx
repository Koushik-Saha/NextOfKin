import { notFound } from "next/navigation";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { OfflineStrip } from "@/components/emergency-card/OfflineStrip";
import { shortDate } from "@/components/meds/format";
import { MedicationsScreen, type MedicationsView } from "@/components/meds/MedicationsScreen";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getMedications, type Medication } from "@/server/medications";

/** S10, for any member: Admins change it, Viewers read it. */
export default async function MedicationsPage({
  params,
}: PageProps<"/dashboard/parents/[id]/medications">) {
  const { id } = await params;
  const { membership } = await pageGuard(`/dashboard/parents/${id}/medications`, () =>
    requireMembership(id, "viewer"),
  );
  const list = await getMedications(id);
  if (!list) notFound();

  const row = (med: Medication) => ({
    id: med.id,
    name: med.name,
    dose: med.dose,
    schedule: med.schedule,
    times: med.times,
    purpose: med.purpose,
    doctorId: med.doctorId,
    prescriber: med.prescriber,
    bottlePhotoUrl: med.bottlePhotoUrl,
    active: med.active,
    stoppedLabel: med.stoppedAt ? `Stopped ${shortDate(med.stoppedAt, list.timeZone)}` : null,
  });
  const last = list.lastUpdated;
  const view: MedicationsView = {
    active: list.active.map(row),
    inactive: list.inactive.map(row),
    lastUpdatedLabel: last
      ? `Last updated ${shortDate(last.at, list.timeZone)}${last.by ? ` by ${last.by}` : ""}`
      : null,
    pharmacyName: list.pharmacyName,
    noRegularMeds: list.noRegularMeds,
    doctors: list.doctors,
  };

  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back={`/dashboard/parents/${id}/card`} backLabel="Card" title="Medications" />
      <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <OfflineStrip syncedAt={new Date().toISOString()} />
        <MedicationsScreen parentId={id} isAdmin={membership.role === "admin"} view={view} />
      </main>
    </div>
  );
}
