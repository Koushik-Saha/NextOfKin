import { CardHeader } from "@/components/emergency-card/CardHeader";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { pageGuard, requireUser } from "@/lib/auth/session";

/** S14's account half, for someone with no parent profile (or reaching it from the dashboard). */
export default async function AccountSettingsPage() {
  const user = await pageGuard("/dashboard/settings", requireUser);
  return (
    <div className="mx-auto max-w-[390px]">
      <CardHeader back="/dashboard" backLabel="Back" title="Your account" />
      <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
        <SettingsScreen email={user.email} />
      </main>
    </div>
  );
}
