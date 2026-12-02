import { redirect } from "next/navigation";
import { pageGuard, requireUser } from "@/lib/auth/session";
import { ProfileStep } from "@/components/wizard/ProfileStep";

/** Only Step 1 exists before the parent does: it creates them, then the wizard moves to their id. */
export default async function NewParentPage({
  params,
}: PageProps<"/dashboard/parents/new/[step]">) {
  const { step } = await params;
  await pageGuard(`/dashboard/parents/new/1`, requireUser);
  if (step !== "1") redirect("/dashboard/parents/new/1");
  return <ProfileStep parent={null} />;
}
