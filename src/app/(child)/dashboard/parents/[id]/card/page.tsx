import { Pencil } from "lucide-react";
import { notFound } from "next/navigation";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { EmergencyCardView } from "@/components/emergency-card/EmergencyCardView";
import { OfflineStrip } from "@/components/emergency-card/OfflineStrip";
import { Btn } from "@/components/ui/Btn";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getEmergencyCard } from "@/server/emergency-card";

/**
 * S08. Server-drawn in one pass (no client fetch waterfall), for any member. Viewers see the same
 * card without Edit. Share and Print arrive with Steps 15 and 16; the action bar keeps their space.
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

  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Dashboard" title="Emergency card" />
      {/* The bottom padding is the action bar's space, kept even when it has nothing in it. */}
      <main className="flex flex-col gap-4 px-4 pt-4 pb-28">
        <OfflineStrip syncedAt={new Date().toISOString()} />
        <EmergencyCardView card={card} isAdmin={isAdmin} editHref={editHref} />
      </main>
      {isAdmin && (
        <nav
          aria-label="Card actions"
          className="fixed inset-x-0 bottom-0 border-t border-border bg-card px-4 py-3"
        >
          <div className="mx-auto flex max-w-[358px] gap-3">
            <Btn variant="secondary" icon={<Pencil />} label="Edit" href={editHref} />
          </div>
        </nav>
      )}
    </div>
  );
}
