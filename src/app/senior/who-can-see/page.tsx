import { notFound } from "next/navigation";
import { WhoCanSeeScreen } from "@/components/senior/WhoCanSeeScreen";
import { Btn } from "@/components/ui/Btn";
import { seniorPageGuard } from "@/lib/auth/session";
import { whoCanSee } from "@/server/removal-requests";
import { zonedClock } from "@/server/zoned-time";

// Always fresh: an Admin may have acted since.
export const dynamic = "force-dynamic";

/** S17, through either door: the personal link (from S16), that morning's link, or a text code. */
export default async function WhoCanSeePage() {
  const session = await seniorPageGuard({}, "/senior/code");
  const view = await whoCanSee(session.parentId);
  if (!view) notFound();
  return (
    <main className="mx-auto flex min-h-dvh max-w-[390px] flex-col gap-6 px-7 py-10">
      <h1 className="type-senior-greeting">Who can see my info?</h1>
      <WhoCanSeeScreen
        parentId={session.parentId}
        view={view}
        updatedAt={zonedClock(new Date(), view.zone)}
      />
      {session.door !== "otp" && (
        <Btn
          variant="secondary"
          surface="senior"
          label="Back to my check-in"
          href="/senior/checkin"
        />
      )}
    </main>
  );
}
