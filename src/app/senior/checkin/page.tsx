import { notFound } from "next/navigation";
import { CheckinPanel, Confirmed } from "@/components/senior/CheckinPanel";
import { Btn } from "@/components/ui/Btn";
import { seniorPageGuard } from "@/lib/auth/session";
import { seniorToday } from "@/server/checkin-respond";

// Always worked out fresh: the state changes with the time of day.
export const dynamic = "force-dynamic";

/**
 * S16: the whole senior product. One primary action, in the bottom half; one secondary button;
 * nothing else to tap. Reached through the personal link or that morning's text link (D9).
 */
export default async function CheckinPage() {
  const session = await seniorPageGuard({ door: ["link", "day"] });
  const today = await seniorToday(session.parentId);
  if (!today) notFound();
  const first = today.greeting.split(", ").at(-1)!;

  return (
    <main className="mx-auto flex min-h-dvh max-w-[390px] flex-col gap-6 px-7 py-10">
      <h1 className="type-senior-greeting break-words">{today.greeting}</h1>
      <div className="flex-1" />
      {today.state === "confirmed" ? (
        <Confirmed first={first} atLabel={today.atLabel} />
      ) : today.state === "not_set_up" ? (
        <p className="type-senior-body">
          Your family hasn’t chosen a time for your daily check-in yet.
        </p>
      ) : (
        <CheckinPanel
          membershipId={session.membershipId}
          first={first}
          state={today.state}
          localDate={today.localDate}
        />
      )}
      <Btn
        variant="secondary"
        surface="senior"
        label="Who can see my info?"
        href="/senior/who-can-see"
      />
    </main>
  );
}
