import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SeniorMessage } from "@/components/senior/SeniorMessage";
import { dayLinkAlive } from "@/server/senior";

// no-referrer: the address of this page is the link itself.
export const metadata: Metadata = {
  title: "NextOfKin",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/** The link in a morning check-in text. It works for that day only (Step 11). */
export default async function DayLinkPage({ params }: PageProps<"/senior/d/[token]">) {
  const { token } = await params;
  // A page cannot set a cookie, so the route next door does, and goes on to the check-in page.
  if (await dayLinkAlive(token)) redirect(`/senior/d/${encodeURIComponent(token)}/open`);
  return (
    <SeniorMessage
      title="This link was for another day"
      body="Each morning’s text has a new link. You can also reply OK to the text."
    />
  );
}
