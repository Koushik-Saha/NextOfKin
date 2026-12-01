import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SeniorMessage } from "@/components/senior/SeniorMessage";
import { Btn } from "@/components/ui/Btn";
import { readSeniorLink } from "@/server/senior";

// no-referrer: the address of this page is the link itself.
export const metadata: Metadata = {
  title: "NextOfKin",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function SeniorLinkPage({ params }: PageProps<"/senior/t/[token]">) {
  const { token } = await params;
  const link = await readSeniorLink(token);
  // A page cannot set a cookie, so the route next door does, and goes on to the check-in page.
  if (link.alive) redirect(`/senior/t/${encodeURIComponent(token)}/open`);
  return (
    <SeniorMessage
      title="This link isn’t active anymore"
      body="Your family can send you a new one."
    >
      {link.call && (
        <Btn
          variant="call"
          surface="senior"
          hero
          label={`Call ${link.call.name ?? "your family"}`}
          href={`tel:${link.call.phone}`}
        />
      )}
    </SeniorMessage>
  );
}
