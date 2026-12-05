import { notFound } from "next/navigation";
import { CheckinSettingsScreen } from "@/components/checkin/CheckinSettingsScreen";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getCheckinSettings } from "@/server/checkin-settings";

/** S13, for any member: Admins change it, Viewers see how it is set. */
export default async function CheckinSettingsPage({
  params,
}: PageProps<"/dashboard/parents/[id]/checkin">) {
  const { id } = await params;
  const { membership, user } = await pageGuard(`/dashboard/parents/${id}/checkin`, () =>
    requireMembership(id, "viewer"),
  );
  const settings = await getCheckinSettings(id, user.id);
  if (!settings) notFound();
  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Dashboard" title="Daily check-in" />
      <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <CheckinSettingsScreen
          parentId={id}
          isAdmin={membership.role === "admin"}
          settings={settings}
        />
      </main>
    </div>
  );
}
