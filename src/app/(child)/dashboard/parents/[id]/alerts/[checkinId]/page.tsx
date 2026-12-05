import { notFound } from "next/navigation";
import { AlertScreen } from "@/components/alerts/AlertScreen";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getAlertView } from "@/server/alert-view";

/** S15, for any member: Admins act on it; Viewers, who are never alerted, can still see it. */
export default async function AlertPage({
  params,
}: PageProps<"/dashboard/parents/[id]/alerts/[checkinId]">) {
  const { id, checkinId } = await params;
  const { membership, user } = await pageGuard(`/dashboard/parents/${id}/alerts/${checkinId}`, () =>
    requireMembership(id, "viewer"),
  );
  const view = /^[0-9a-f-]{36}$/.test(checkinId)
    ? await getAlertView(id, checkinId, user.id)
    : null;
  if (!view) notFound();
  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Dashboard" title="Missed check-in" />
      <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <AlertScreen view={view} isAdmin={membership.role === "admin"} />
      </main>
    </div>
  );
}
