import { pageGuard, requireUser } from "@/lib/auth/session";

// Placeholder until the dashboard task: it only proves that sign-in works.
export default async function DashboardPage() {
  const user = await pageGuard("/dashboard", requireUser);
  return (
    <main className="mx-auto max-w-[390px] px-4 py-6">
      <h1 className="type-h1">You’re signed in</h1>
      <p className="mt-2 text-ink-2">{user.email}</p>
    </main>
  );
}
