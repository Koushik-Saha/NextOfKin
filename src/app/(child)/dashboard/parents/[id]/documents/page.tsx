import { notFound } from "next/navigation";
import { DocumentsScreen } from "@/components/documents/DocumentsScreen";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { OfflineStrip } from "@/components/emergency-card/OfflineStrip";
import { shortDate } from "@/components/meds/format";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { getDocumentsScreen } from "@/server/documents";

/** S11, for any member: Admins add and delete, Viewers look. */
export default async function DocumentsPage({
  params,
}: PageProps<"/dashboard/parents/[id]/documents">) {
  const { id } = await params;
  const { membership } = await pageGuard(`/dashboard/parents/${id}/documents`, () =>
    requireMembership(id, "viewer"),
  );
  const screen = await getDocumentsScreen(id);
  if (!screen) notFound();
  const documents = screen.documents.map((doc) => ({
    id: doc.id,
    kind: doc.kind,
    label: doc.label,
    contentType: doc.contentType,
    addedLabel: `Added ${shortDate(doc.createdAt, screen.timeZone)}`,
    url: doc.url,
    linkedFromCard: doc.linkedFromCard,
  }));

  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Dashboard" title="Documents" />
      <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <OfflineStrip syncedAt={new Date().toISOString()} />
        <DocumentsScreen
          parentId={id}
          isAdmin={membership.role === "admin"}
          documents={documents}
        />
      </main>
    </div>
  );
}
