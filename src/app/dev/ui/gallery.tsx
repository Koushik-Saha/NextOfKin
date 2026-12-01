"use client";

import { FileText, Pill, Shield, Users } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { AllergiesSection, CardSection } from "@/components/ui/CardSection";
import { Dialog, DialogSheet } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field } from "@/components/ui/Field";
import { ListRow } from "@/components/ui/ListRow";
import { PhotoSlot } from "@/components/ui/PhotoSlot";
import { ProgressSteps } from "@/components/ui/ProgressSteps";
import { ShareSheet } from "@/components/ui/ShareSheet";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusChip } from "@/components/ui/StatusChip";

const noop = () => {};
const STEPS = ["Profile", "Emergency card", "Medications", "Contacts", "Family"] as const;
const CARD_ROWS = [
  { label: "Medicare", value: "Member 0000" },
  { label: "Pharmacy", value: "CVS" },
  { label: "DNR", value: null },
];
// Generated thumbnail, so the preview needs no image file.
const PHOTO =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84"><rect width="84" height="84" fill="tan"/><circle cx="42" cy="34" r="16" fill="sienna"/><circle cx="42" cy="84" r="30" fill="sienna"/></svg>',
  );

function Component({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section data-component={name} className="flex flex-col gap-4 border-t border-border py-6">
      <h2 className="type-h1">{name}</h2>
      {children}
    </section>
  );
}

function State({
  name,
  force,
  children,
}: {
  name: string;
  force?: "pressed" | "focused";
  children: ReactNode;
}) {
  return (
    <div>
      <p className="type-micro mb-1 text-muted">{name}</p>
      <div data-state={name} data-force={force}>
        {children}
      </div>
    </div>
  );
}

function Buttons() {
  const [taps, setTaps] = useState(0);
  const variants = [
    { variant: "primary", label: "Save & continue" },
    { variant: "call", label: "Call Margaret now" },
    { variant: "alert-solid", label: "Mark resolved" },
    { variant: "secondary", label: "Cancel" },
    { variant: "danger", label: "Delete Margaret’s profile" },
  ] as const;
  return (
    <>
      {variants.map((btn) => (
        <div key={btn.variant} className="flex flex-col gap-2">
          <State name={`${btn.variant}`}>
            <Btn {...btn} />
          </State>
          <State name={`${btn.variant} · pressed`} force="pressed">
            <Btn {...btn} />
          </State>
          <State name={`${btn.variant} · loading`}>
            <Btn {...btn} loading onClick={() => setTaps((n) => n + 1)} />
          </State>
          <State name={`${btn.variant} · senior`}>
            <Btn {...btn} surface="senior" />
          </State>
          <State name={`${btn.variant} · senior · pressed`} force="pressed">
            <Btn {...btn} surface="senior" />
          </State>
          <State name={`${btn.variant} · senior · loading`}>
            <Btn {...btn} surface="senior" loading onClick={() => setTaps((n) => n + 1)} />
          </State>
        </div>
      ))}
      <State name="disabled">
        <Btn variant="disabled" label="Save & continue" onClick={() => setTaps((n) => n + 1)} />
      </State>
      <State name="disabled · senior">
        <Btn
          variant="disabled"
          surface="senior"
          label="Send request"
          onClick={() => setTaps((n) => n + 1)}
        />
      </State>
      <State name="hero · senior">
        <Btn hero surface="senior" label="Send request" />
      </State>
      <State name="hero (60px)">
        <Btn hero label="View Emergency Card" icon={<Shield />} />
      </State>
      <State name="call link">
        <Btn variant="call" hero label="Call Sarah" href="tel:+12135550119" />
      </State>
      <p className="type-micro text-muted">
        Taps that got through blocked buttons: <span data-testid="blocked-taps">{taps}</span>
      </p>
    </>
  );
}

/** Types into the real field, so DialogSheet needs no prop that could start it unlocked. */
function TypeInto({ word, children }: { word: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const input = ref.current?.querySelector("input");
    if (!input) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, word);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, [word]);
  return <div ref={ref}>{children}</div>;
}

function Dialogs() {
  const [open, setOpen] = useState<"none" | "confirm" | "typed" | "senior">("none");
  const [last, setLast] = useState("none");
  const close = (result: string) => () => {
    setOpen("none");
    setLast(result);
  };
  const confirm = {
    variant: "confirm-destructive",
    consequence: "Ana will no longer be able to open Margaret’s card.",
    confirmLabel: "Remove Ana",
  } as const;
  const typed = {
    variant: "typed-confirm",
    word: "DELETE",
    consequence:
      "This removes the card, medications, documents and check-ins, and turns off every share link. It cannot be undone.",
    confirmLabel: "Delete Margaret’s profile",
  } as const;
  const senior = {
    variant: "senior",
    consequence:
      "We’ll tell your family you want Sarah removed. She can still see your info until they do it.",
    confirmLabel: "Send request",
  } as const;
  const inline = { onConfirm: noop, onCancel: noop };
  const modal = { onConfirm: close("confirmed"), onCancel: close("cancelled") };
  return (
    <>
      <State name="confirm-destructive">
        <DialogSheet {...confirm} {...inline} />
      </State>
      <State name="confirm-destructive · loading">
        <DialogSheet {...confirm} {...inline} loading />
      </State>
      <State name="typed-confirm">
        <DialogSheet {...typed} {...inline} />
      </State>
      <State name="typed-confirm · unlocked">
        <TypeInto word={typed.word}>
          <DialogSheet {...typed} {...inline} />
        </TypeInto>
      </State>
      <State name="typed-confirm · loading">
        <TypeInto word={typed.word}>
          <DialogSheet {...typed} {...inline} loading />
        </TypeInto>
      </State>
      <State name="senior">
        <DialogSheet {...senior} {...inline} />
      </State>
      <State name="senior · loading">
        <DialogSheet {...senior} {...inline} loading />
      </State>
      <State name="as a real dialog">
        <div className="flex flex-col gap-2">
          <Btn variant="secondary" label="Open confirm dialog" onClick={() => setOpen("confirm")} />
          <Btn variant="secondary" label="Open typed dialog" onClick={() => setOpen("typed")} />
          <Btn variant="secondary" label="Open senior dialog" onClick={() => setOpen("senior")} />
        </div>
      </State>
      <p className="type-micro text-muted">
        Last result: <span data-testid="dialog-result">{last}</span>
      </p>
      <Dialog open={open === "confirm"} {...confirm} {...modal} />
      <Dialog open={open === "typed"} {...typed} {...modal} />
      <Dialog open={open === "senior"} {...senior} {...modal} />
    </>
  );
}

function Steps() {
  const [current, setCurrent] = useState<1 | 2 | 3 | 4 | 5>(3);
  return (
    <>
      <State name="interactive">
        <ProgressSteps
          steps={STEPS}
          current={current}
          onGoTo={(step) => setCurrent(step as 1 | 2 | 3 | 4 | 5)}
        />
      </State>
      <State name="first step">
        <ProgressSteps steps={STEPS} current={1} onGoTo={noop} />
      </State>
      <State name="last step">
        <ProgressSteps steps={STEPS} current={5} onGoTo={noop} />
      </State>
    </>
  );
}

function Swap() {
  const [loaded, setLoaded] = useState(false);
  return (
    <>
      <Btn
        variant="secondary"
        label={loaded ? "Show skeletons" : "Show content"}
        onClick={() => setLoaded(!loaded)}
      />
      <State name="card swap">
        {loaded ? (
          <CardSection label="Insurance" icon={<Shield />} rows={CARD_ROWS} />
        ) : (
          <Skeleton shape="card" rows={3} />
        )}
      </State>
      {(["default", "compact", "document"] as const).map((size) => (
        <State key={size} name={`list swap · ${size}`}>
          {loaded ? (
            <div className="flex flex-col gap-2">
              {["One", "Two", "Three"].map((title) => (
                <ListRow key={title} title={title} sub="Morning" size={size} />
              ))}
            </div>
          ) : (
            <Skeleton shape="list" rows={3} size={size} />
          )}
        </State>
      ))}
    </>
  );
}

export function Gallery() {
  const call = { label: "Call", kind: "call", href: "tel:+12135550147" } as const;
  return (
    <main className="mx-auto max-w-[390px] px-4 py-6">
      <h1 className="type-display pb-6">UI preview</h1>

      <Component name="Btn">
        <Buttons />
      </Component>

      <Component name="Field">
        <State name="default">
          <Field label="Full name" required placeholder="Margaret Ellis" />
        </State>
        <State name="focused" force="focused">
          <Field label="Full name" defaultValue="Margaret Ellis" />
        </State>
        <State name="with hint">
          <Field
            label="After-hours phone"
            type="tel"
            hint="The number on the office voicemail is usually this one."
          />
        </State>
        <State name="error">
          <Field
            label="Email address"
            type="email"
            defaultValue="sarah@"
            error="Enter the full email address."
          />
        </State>
        <State name="error · focused" force="focused">
          <Field
            label="Email address"
            type="email"
            defaultValue="sarah@"
            error="Enter the full email address."
          />
        </State>
        <State name="compact">
          <Field compact label="Dose" defaultValue="10 mg" />
        </State>
        <State name="senior · focused" force="focused">
          <Field surface="senior" label="Your phone number" type="tel" />
        </State>
        <State name="senior">
          <Field
            surface="senior"
            label="Your phone number"
            type="tel"
            hint="The one your family set up."
          />
        </State>
        <State name="senior · error">
          <Field
            surface="senior"
            label="Your phone number"
            type="tel"
            error="That didn’t go through yet."
          />
        </State>
      </Component>

      <Component name="StatusChip">
        <div className="flex flex-wrap gap-2">
          <StatusChip status="ok" />
          <StatusChip status="pending" />
          <StatusChip status="missed" />
          <StatusChip status="neutral" label="Viewer" />
          <StatusChip status="ok" label="Checked in · 8:02 AM" />
        </div>
      </Component>

      <Component name="Banner">
        <Banner kind="info">Free for one parent. Your family’s information is never sold.</Banner>
        <Banner kind="info" onDismiss={noop}>
          Margaret’s card is ready to share.
        </Banner>
        <Banner kind="warning" actions={[{ label: "Review list", onClick: noop }]} onDismiss={noop}>
          Medication list last updated 47 days ago.
        </Banner>
        <State name="alert, unresolved">
          <Banner
            kind="alert"
            actions={[
              call,
              { label: "Mark resolved", onClick: noop },
              { label: "View card", onClick: noop },
            ]}
          >
            No check-in today — due 9:00 AM, grace ended 11:00 AM.
          </Banner>
        </State>
        <State name="alert, solid action">
          <Banner
            kind="alert"
            actions={[{ label: "View alert", kind: "alert-solid", onClick: noop }]}
          >
            No check-in today — due 9:00 AM, grace ended 11:00 AM.
          </Banner>
        </State>
        <State name="alert, actions pressed" force="pressed">
          <Banner kind="alert" actions={[call, { label: "Mark resolved", onClick: noop }]}>
            No check-in today — due 9:00 AM, grace ended 11:00 AM.
          </Banner>
        </State>
        <State name="alert, resolved">
          <Banner kind="alert" resolved onDismiss={noop}>
            Resolved by Sarah at 11:06 AM: reached by phone.
          </Banner>
        </State>
      </Component>

      <Component name="CardSection">
        <State name="allergies">
          <AllergiesSection
            allergies={[
              {
                name: "Penicillin",
                severity: "Severe",
                reaction: "trouble breathing (anaphylaxis)",
              },
            ]}
          />
        </State>
        <State name="allergies, none recorded">
          <AllergiesSection allergies={[]} />
        </State>
        <State name="default, with a missing value">
          <CardSection label="Insurance" icon={<Shield />} rows={CARD_ROWS} />
        </State>
        <State name="identity">
          <CardSection label="Identity" icon={<Users />} variant="identity">
            <p className="type-h2">Margaret Ellis</p>
            <p className="type-body-sm text-ink-2">Born Mar 4, 1948 · Blood type O+</p>
          </CardSection>
        </State>
      </Component>

      <Component name="ListRow">
        <ListRow
          title="Medications"
          sub="3 active · updated Nov 29"
          icon={<Pill />}
          onClick={noop}
        />
        <ListRow title="Warfarin — 5 mg" sub="Night · blood thinner" tag="Edit" onClick={noop} />
        <ListRow title="Ibuprofen — 200 mg" sub="Stopped Oct 2026 · stays in history" inactive />
        <ListRow title="Compact row" sub="54px" size="compact" onClick={noop} />
        <ListRow
          title="Advance directive"
          sub="64px"
          size="document"
          icon={<FileText />}
          href="/dev/ui"
        />
        <ListRow title="Not tappable" sub="No chevron" />
      </Component>

      <Component name="Dialog">
        <Dialogs />
      </Component>

      <Component name="ProgressSteps">
        <Steps />
      </Component>

      <Component name="EmptyState">
        <EmptyState
          sentence="No medications yet — add the first one so it shows on the card."
          actionLabel="Add medication"
          onAction={noop}
        />
      </Component>

      <Component name="ShareSheet">
        <State name="active link">
          <ShareSheet
            expiresAt={new Date("2026-12-30T20:00:00Z")}
            timeZone="America/Los_Angeles"
            onCopy={noop}
            onShowQr={noop}
            onPrint={noop}
            onRevoke={noop}
          />
        </State>
        <State name="rows pressed" force="pressed">
          <ShareSheet
            expiresAt={new Date("2026-12-30T20:00:00Z")}
            timeZone="America/Los_Angeles"
            onCopy={noop}
            onShowQr={noop}
            onPrint={noop}
            onRevoke={noop}
          />
        </State>
      </Component>

      <Component name="PhotoSlot">
        <div className="flex flex-wrap gap-2">
          <PhotoSlot state="empty" onAdd={noop} />
          <PhotoSlot state="uploading" progress={42} />
          <PhotoSlot state="uploaded" src={PHOTO} alt="Margaret" />
          <PhotoSlot state="failed" onRetry={noop} />
        </div>
      </Component>

      <Component name="Skeleton">
        <Swap />
      </Component>
    </main>
  );
}
