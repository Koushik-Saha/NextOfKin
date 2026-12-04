import { notFound } from "next/navigation";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { OfflineStrip } from "@/components/emergency-card/OfflineStrip";
import { FamilyScreen } from "@/components/family/FamilyScreen";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { listMembers } from "@/server/members";

/** S12, for any member: Admins invite and change people, Viewers see who is here. */
export default async function FamilyPage({ params }: PageProps<"/dashboard/parents/[id]/family">) {
  const { id } = await params;
  const { membership, user } = await pageGuard(`/dashboard/parents/${id}/family`, () =>
    requireMembership(id, "viewer"),
  );
  const circle = await listMembers(id, user.id);
  if (!circle) notFound();
  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Dashboard" title="Family circle" />
      <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <OfflineStrip syncedAt={new Date().toISOString()} />
        <FamilyScreen parentId={id} isAdmin={membership.role === "admin"} view={circle} />
      </main>
    </div>
  );
}
