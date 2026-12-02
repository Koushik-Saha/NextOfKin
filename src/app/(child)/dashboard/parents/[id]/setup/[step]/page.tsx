import { notFound } from "next/navigation";
import { ContactsStep } from "@/components/wizard/ContactsStep";
import { FamilyStep } from "@/components/wizard/FamilyStep";
import { MedicalStep } from "@/components/wizard/MedicalStep";
import { MedsStep } from "@/components/wizard/MedsStep";
import { ProfileStep } from "@/components/wizard/ProfileStep";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getParent } from "@/server/parents";

/** Any step can be opened directly: skipped steps are finished later from the dashboard checklist. */
export default async function SetupStepPage({
  params,
}: PageProps<"/dashboard/parents/[id]/setup/[step]">) {
  const { id, step } = await params;
  await pageGuard(`/dashboard/parents/${id}/setup/${step}`, () => requireMembership(id, "admin"));
  if (!["1", "2", "3", "4", "5"].includes(step)) notFound();
  const parent = await getParent(id);
  if (!parent) notFound();
  switch (step) {
    case "1":
      return <ProfileStep parent={parent} />;
    case "2":
      return <MedicalStep parent={parent} />;
    case "3":
      return <MedsStep parent={parent} />;
    case "4":
      return <ContactsStep parent={parent} />;
    default:
      return <FamilyStep parent={parent} />;
  }
}
