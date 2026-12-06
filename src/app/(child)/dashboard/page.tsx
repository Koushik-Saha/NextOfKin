import Link from "next/link";
import { ParentPanel } from "@/components/dashboard/ParentPanel";
import { PushOptIn } from "@/components/dashboard/PushOptIn";
import { InstallBanner } from "@/components/pwa/InstallBanner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Btn } from "@/components/ui/Btn";
import { firstName } from "@/components/wizard/shared";
import { pageGuard, requireUser } from "@/lib/auth/session";
import { vapidPublicKey } from "@/lib/push";
import { getParent, listParents } from "@/server/parents";

/** S06. Each parent is listed plainly; there is no switcher (one parent per circle, D10/Q4). */
export default async function DashboardPage() {
  const user = await pageGuard("/dashboard", requireUser);
  const memberships = await listParents(user.id);
  const parents = await Promise.all(
    memberships.map(async ({ id, role }) => ({
      parent: await getParent(id),
      isAdmin: role === "admin",
    })),
  );

  const pushKey = vapidPublicKey();
  // Step 19: offered once a parent's setup is done (their checklist is complete or put away).
  const setUp = parents.find(({ parent }) => parent && !parent.showChecklist)?.parent;

  return (
    <>
      <main className="mx-auto flex max-w-[390px] flex-col gap-8 px-4 py-6">
        <h1 className="type-h1">NextOfKin</h1>
        {setUp && <InstallBanner name={firstName(setUp.fullName)} />}
        {/* Only Admins are sent miss alerts (decision 3), so only they are asked about push. */}
        {pushKey && parents.some((p) => p.isAdmin) && <PushOptIn publicKey={pushKey} />}
        {parents.length === 0 ? (
          <EmptyState
            sentence="Start with the one person your family looks after."
            actionLabel="Add your parent"
            href="/dashboard/parents/new/1"
          />
        ) : (
          <>
            {parents.map(({ parent, isAdmin }) =>
              parent ? <ParentPanel key={parent.id} initial={parent} isAdmin={isAdmin} /> : null,
            )}
            <Btn variant="secondary" label="Add another parent" href="/dashboard/parents/new/1" />
          </>
        )}
      </main>
      {/* Outside main: an empty dashboard offers one thing to do (EmptyState). */}
      <footer className="mx-auto flex max-w-[390px] justify-center px-4 pb-8">
        <Link
          href="/dashboard/settings"
          className="type-body-sm min-h-(--target-child) content-center font-bold text-primary-dark underline"
        >
          Your account
        </Link>
      </footer>
    </>
  );
}
