import { notFound } from "next/navigation";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { activityTime } from "@/components/settings/format";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { firstName } from "@/components/wizard/shared";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getParent } from "@/server/parents";
import { parentZone, shareLinkActivity } from "@/server/share-links";

/**
 * S14, for any member. Viewers can print the card and manage their own account; the full export,
 * share-link activity and deleting the profile are for Admins.
 */
export default async function SettingsPage({
  params,
}: PageProps<"/dashboard/parents/[id]/settings">) {
  const { id } = await params;
  const { membership, user } = await pageGuard(`/dashboard/parents/${id}/settings`, () =>
    requireMembership(id, "viewer"),
  );
  const parent = await getParent(id);
  if (!parent) notFound();
  const isAdmin = membership.role === "admin";
  const timeZone = await parentZone(id);
  const activity = isAdmin
    ? (await shareLinkActivity(id)).map((view) => ({
        id: view.id,
        when: activityTime(view.at, timeZone),
      }))
    : null;
  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Back" title="Settings & your data" />
      <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <SettingsScreen
          email={user.email}
          parent={{ id, first: firstName(parent.fullName), isAdmin, activity }}
        />
      </main>
    </div>
  );
}
