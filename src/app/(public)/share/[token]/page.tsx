import type { Metadata } from "next";
import { EmergencyCardView } from "@/components/emergency-card/EmergencyCardView";
import { DeadLink } from "@/components/share/DeadLink";
import { formatLinkExpiry } from "@/components/ui/link-expiry";
import { openShareLink } from "@/server/share-links";

// no-referrer: this page's address is the link itself. Never indexed.
export const metadata: Metadata = {
  title: "Emergency card · NextOfKin",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};
// Every open is a fresh, audited read: never served from a cache.
export const dynamic = "force-dynamic";

/**
 * S05: the card for whoever holds the link — a hospital, a paramedic. Server-drawn and readable
 * with no JavaScript on a slow connection; phone numbers are plain tel: links. Nothing else is on
 * the page: no way into the app, no sign-up, no cookie or install prompts. The card's own identity
 * block carries "Last updated" at the top.
 */
export default async function SharedCardPage({ params }: PageProps<"/share/[token]">) {
  const { token } = await params;
  const opened = await openShareLink(token);
  // src/proxy.ts has already sent dead links to the 404 page; this covers one that died since.
  if (!opened) return <DeadLink />;
  const { card, expiresAt, timeZone } = opened;
  return (
    <>
      {/* Body text at least 17px here (S05): everything on this page scales up by 1/16. */}
      <style>{"html{font-size:106.25%}"}</style>
      <div className="mx-auto max-w-[480px]">
        <header className="flex flex-col gap-1 border-b border-border bg-card px-4 py-3">
          <h1 className="type-h3">Emergency card</h1>
          <p className="type-body-sm text-ink-2">{formatLinkExpiry(expiresAt, timeZone)}</p>
        </header>
        <main className="flex flex-col gap-4 px-4 pt-4 pb-10">
          <EmergencyCardView card={card} isAdmin={false} editable={false} />
        </main>
      </div>
    </>
  );
}
