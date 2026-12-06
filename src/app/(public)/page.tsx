import { Heart } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { CREATE_CARD, CREATE_CARD_HREF, DISCLAIMERS, PRIVACY_LINE } from "@/components/public/copy";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { focusRing } from "@/components/ui/cx";

export const metadata: Metadata = {
  title: "NextOfKin — Everything about Mom or Dad, in 60 seconds",
  description:
    "The emergency card, medication list and daily check-in your family shares — set up once, by you.",
};
// Nothing on this page depends on who is asking: built once, served to everyone.
export const dynamic = "force-static";

const STEPS = [
  ["Add your parent", "Name, conditions, allergies, doctors."],
  ["Add medications & contacts", "The list nobody can find in a crisis — kept current."],
  ["Invite your family", "Everyone sees the same card. Mom just taps “I’m OK.”"],
] as const;

/**
 * S01. Static and server-drawn: no cookie wall, no modal, no carousel, and no personal data in or
 * out. The privacy line comes before any request for an email (that is on S03).
 */
export default function LandingPage() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-[390px] flex-col px-4">
      <main className="flex flex-1 flex-col gap-6 pt-10 pb-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <span
            aria-hidden
            className="flex size-16 items-center justify-center rounded-card-lg bg-primary-dark text-white"
          >
            <Heart className="size-8 fill-current" />
          </span>
          <p className="type-h1 text-primary-dark">NextOfKin</p>
          <h1 className="type-display mt-2">Everything about Mom or Dad — in 60 seconds.</h1>
          <p className="type-body-lg text-ink-2">
            The emergency card, medication list and daily check-in your family shares — set up once,
            by you.
          </p>
        </div>

        <Banner kind="info">{PRIVACY_LINE}</Banner>
        <Btn hero label={CREATE_CARD} href={CREATE_CARD_HREF} />

        <section aria-labelledby="how-it-works" className="flex flex-col gap-4">
          <h2 id="how-it-works" className="type-label text-ink-2">
            How it works
          </h2>
          <ol className="flex flex-col gap-5">
            {STEPS.map(([title, sub], index) => (
              <li key={title} className="flex gap-4">
                <span
                  aria-hidden
                  className="type-h3 flex size-9 shrink-0 items-center justify-center rounded-(--radius-full) bg-primary-dark text-white"
                >
                  {index + 1}
                </span>
                <div>
                  <h3 className="type-h3">{title}</h3>
                  <p className="type-body-sm text-ink-2">{sub}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <Link
          href="/privacy"
          className={`type-body self-center font-bold text-primary-dark underline min-h-(--target-child) content-center ${focusRing}`}
        >
          Read our privacy promises
        </Link>
      </main>
      <footer className="border-t border-border py-4">
        <p className="type-caption text-ink-2">{DISCLAIMERS}</p>
      </footer>
    </div>
  );
}
