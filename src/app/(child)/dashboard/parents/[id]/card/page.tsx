import { Pencil, Printer } from "lucide-react";
import { notFound } from "next/navigation";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { CardShare } from "@/components/emergency-card/CardShare";
import { EmergencyCardView } from "@/components/emergency-card/EmergencyCardView";
import { OfflineStrip } from "@/components/emergency-card/OfflineStrip";
import { OnlineBtn } from "@/components/emergency-card/OnlineBtn";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getEmergencyCard } from "@/server/emergency-card";
import { listShareLinks, parentZone } from "@/server/share-links";

/**
 * S08. Server-drawn in one pass (no client fetch waterfall), for any member. Viewers see the same
 * card without Edit or Share. Share (Step 15) holds Copy link, QR, Print / PDF and Revoke. Print
 * (Step 16) is on the bar for everyone: any member may print the card.
 */
export default async function EmergencyCardPage({
  params,
}: PageProps<"/dashboard/parents/[id]/card">) {
  const { id } = await params;
  const { membership } = await pageGuard(`/dashboard/parents/${id}/card`, () =>
    requireMembership(id, "viewer"),
  );
  const card = await getEmergencyCard(id);
  if (!card) notFound();
  const isAdmin = membership.role === "admin";
  const editHref = `/dashboard/parents/${id}/card/edit`;
  // Share (Step 15) is for Admins: it opens the card to anyone holding the link.
  const links = isAdmin
    ? (await listShareLinks(id)).map((link) => ({
        id: link.id,
        expiresAt: link.expiresAt.toISOString(),
        createdBy: link.createdBy?.trim() || link.createdByEmail,
        lastViewedAt: link.lastViewedAt ? new Date(link.lastViewedAt).toISOString() : null,
      }))
    : [];
  const timeZone = isAdmin ? await parentZone(id) : "UTC";

  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Dashboard" title="Emergency card" />
      {/* The bottom padding is the action bar's space. */}
      <main className="flex flex-col gap-4 px-4 pt-4 pb-28">
        <OfflineStrip syncedAt={new Date().toISOString()} />
        <EmergencyCardView card={card} isAdmin={isAdmin} editHref={editHref} />
      </main>
      <nav
        aria-label="Card actions"
        className="fixed inset-x-0 bottom-0 border-t border-border bg-card px-4 py-3"
      >
        <div className="mx-auto flex max-w-[358px] gap-3">
          {isAdmin && (
            <CardShare
              parentId={id}
              first={card.profile.fullName.trim().split(/\s+/)[0] ?? card.profile.fullName}
              timeZone={timeZone}
              links={links}
            />
          )}
          {/* Offline, the saved card is read-only: printing and editing need the server. */}
          <OnlineBtn
            variant="secondary"
            icon={<Printer />}
            label="Print"
            href={`/api/v1/parents/${id}/export.pdf`}
          />
          {isAdmin && (
            <OnlineBtn variant="secondary" icon={<Pencil />} label="Edit" href={editHref} />
          )}
        </div>
      </nav>
    </div>
  );
}
