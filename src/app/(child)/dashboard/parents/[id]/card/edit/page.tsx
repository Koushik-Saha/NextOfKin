import { notFound } from "next/navigation";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { CardEditor } from "@/components/emergency-card/edit/CardEditor";
import { pageGuard, requireMembership } from "@/lib/auth/session";
import { listInsurance } from "@/server/card-sections";
import { getParent } from "@/server/parents";

/** S09. Admins only: a Viewer who opens this address sees "not found", never a form. */
export default async function EditCardPage({
  params,
}: PageProps<"/dashboard/parents/[id]/card/edit">) {
  const { id } = await params;
  await pageGuard(`/dashboard/parents/${id}/card/edit`, () => requireMembership(id, "admin"));
  const [parent, plans] = await Promise.all([getParent(id), listInsurance(id)]);
  if (!parent) notFound();
  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back={`/dashboard/parents/${id}/card`} backLabel="Card" title="Edit card" />
      <main className="px-4 pt-4 pb-16">
        <CardEditor parent={parent} plans={plans} />
      </main>
    </div>
  );
}
