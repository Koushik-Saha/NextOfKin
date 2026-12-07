import { Download, Lock, Shield, Users } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CardHeader } from "@/components/emergency-card/CardHeader";
import { CREATE_CARD, CREATE_CARD_HREF, DISCLAIMERS } from "@/components/public/copy";
import { Btn } from "@/components/ui/Btn";

export const metadata: Metadata = { title: "Our privacy promises · NextOfKin" };
export const dynamic = "force-static";

// S02. Every sentence here describes what the code does today (Step 17 for deleting). If the two
// ever disagree, change these words, not the behavior.

function Pledge({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="type-label flex items-center gap-2 text-ink-2">
        <span aria-hidden className="[&>svg]:size-4">
          {icon}
        </span>
        {title}
      </h2>
      <div className="type-body flex flex-col gap-2">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-[390px] flex-col">
      <CardHeader back="/" backLabel="Back" title="Our privacy promises" />
      <main className="flex flex-1 flex-col gap-6 px-4 pt-4 pb-6">
        <p className="type-body-lg text-ink-2">
          Plain language, because this is your family’s most sensitive information.
        </p>

        <Pledge icon={<Shield />} title="What we store">
          <p>
            Your parent’s emergency card, medications, documents you photograph, and daily
            check-ins.
          </p>
          <p>
            Your parent’s phone number, if you add it for check-in texts. For each person in the
            family circle: a name, an email address, and a phone number only if they add one for
            alerts. The phones you turn alerts on for, and a record of who was told about each
            missed check-in. A log of what happens to the card (changes, exports, alerts) and of
            every time a share link was opened. Nothing else.
          </p>
        </Pledge>

        <Pledge icon={<Lock />} title="How it is protected">
          <p>
            Files are stored encrypted (Amazon S3, encryption at rest). Links to them expire: after
            15 minutes, or 24 hours for an export we email you.
          </p>
          <p>
            Every time a share link is opened, it is written to an audit log your family’s Admins
            can see. Share links stop working after 30 days, or sooner if you revoke them.
          </p>
          <p>
            There are no passwords to steal: you sign in with a link we email you. The only cookies
            we set keep you signed in.
          </p>
          <p>
            So the card opens without a connection, your phone keeps a copy of it and of your
            dashboard. Logging out removes it.
          </p>
        </Pledge>

        <Pledge icon={<Users />} title="Who can see it">
          <p>
            Only people in your family circle, with the role you gave them: Admins can change
            things, Viewers can only look. Your parent can see who is in the circle, and ask an
            Admin to remove someone.
          </p>
          <p>
            Someone you send a share link to sees the emergency card only, until the link expires or
            you revoke it.
          </p>
          <p>
            Twilio and Resend deliver our texts and emails; they see only the message they deliver.
            Error reports go to Sentry with names, health details, phone numbers, emails and
            addresses removed.
          </p>
          <p>
            Umami counts page visits and a few events, like a check-in, without cookies and without
            saying whose. It never runs on your parent’s pages or on a shared card. We never sell
            data and show no advertising.
          </p>
        </Pledge>

        <Pledge icon={<Download />} title="Your rights">
          <p>
            Export everything at any time: the card as a PDF, or all of it as one file, with links
            to download your documents.
          </p>
          <p>
            Delete your parent’s profile and it disappears for everyone at once, and every share
            link stops working. 30 days later every record and file is hard-deleted — purged, not
            just hidden. Only a note that a profile was deleted on that date is kept.
          </p>
          <p>
            Delete your account and your email and phone number are erased straight away, and you
            leave every family circle. Your name stays only in your parent’s alert history, until
            that profile is deleted.
          </p>
        </Pledge>

        <Btn hero label={CREATE_CARD} href={CREATE_CARD_HREF} />
      </main>
      <footer className="border-t border-border px-4 py-4">
        <p className="type-caption text-ink-2">{DISCLAIMERS}</p>
      </footer>
    </div>
  );
}
