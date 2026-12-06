"use client";

import { CalendarClock, FileText, Pill, Settings, Shield, Users, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { send } from "@/components/forms/api";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { offlineCopyTime, saveForOffline } from "@/components/pwa/offline-copies";
import { stepUrl } from "@/components/forms/WizardFrame";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { ListRow } from "@/components/ui/ListRow";
import { StatusChip } from "@/components/ui/StatusChip";
import { firstName } from "@/components/wizard/shared";
import type { ParentView } from "@/server/parents";
import type { TodayStatus } from "@/server/checkin-status";

const REFRESH_MS = 60_000;
const clock = (date: Date) =>
  date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const dateLabel = (iso: string | Date) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Today's check-in in words. The chip always carries an icon and words, never color alone. */
function Today({ status, name }: { status: TodayStatus; name: string }) {
  switch (status.state) {
    case "ok":
      return <StatusChip status="ok" label={`Checked in · ${status.at}`} />;
    case "pending":
      return <StatusChip status="pending" label={`Not yet · due ${status.due}`} />;
    case "missed":
      return <StatusChip status="missed" label={`No check-in today · due ${status.due}`} />;
    case "not_set_up":
      return <StatusChip status="neutral" label="Check-in not set up" />;
    case "waiting_for_first_visit":
      return <StatusChip status="neutral" label={`Starts after ${name} opens their link`} />;
  }
}

/**
 * S06 missed check-in banner (Step 13): the facts, and Call / Mark resolved / View card right here.
 * It can't be dismissed: it goes only when the alert is resolved, or the senior checks in.
 */
function MissedAlert({
  alert,
  name,
  phone,
  base,
  isAdmin,
}: {
  alert: NonNullable<ParentView["openAlert"]>;
  name: string;
  phone: string | null;
  base: string;
  isAdmin: boolean;
}) {
  return (
    <Banner
      kind="alert"
      actions={[
        ...(phone ? [{ label: `Call ${name}`, kind: "call" as const, href: `tel:${phone}` }] : []),
        ...(isAdmin
          ? [{ label: "Mark resolved", href: `${base}/alerts/${alert.checkinId}#resolve` }]
          : []),
        { label: "View card", href: `${base}/card` },
      ]}
    >
      No check-in from {name} today. Due {alert.due}, grace ended {alert.graceEnded}.
      {alert.handledBy && ` ${alert.handledBy} is handling this.`}{" "}
      <a href={`${base}/alerts/${alert.checkinId}`} className="underline">
        Open the alert
      </a>
    </Banner>
  );
}

/** One parent on the dashboard (S06). Refreshes quietly, and keeps the last status if it can't. */
export function ParentPanel({ initial, isAdmin }: { initial: ParentView; isAdmin: boolean }) {
  const [parent, setParent] = useState(initial);
  const [fetchedAt, setFetchedAt] = useState(() => new Date());
  const [stale, setStale] = useState(false);
  const online = useOnline();
  const name = firstName(parent.fullName);

  const refresh = useCallback(async () => {
    const latest = await send<ParentView>(`/api/v1/parents/${initial.id}`, "GET");
    if (!latest.ok) return setStale(true);
    setParent(latest.data);
    setFetchedAt(new Date());
    setStale(false);
  }, [initial.id]);

  // Opened offline (Step 19), this is the saved copy: the strip shows the time it was fetched.
  useEffect(() => {
    if (navigator.onLine) {
      // Keeps this parent's card ready for airplane mode, even if it was never opened here.
      const later = setTimeout(
        () => saveForOffline([`/dashboard/parents/${initial.id}/card`]),
        2000,
      );
      return () => clearTimeout(later);
    }
    void offlineCopyTime().then((time) => time && setFetchedAt(time));
  }, [initial.id]);

  useEffect(() => {
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    const now = () => void refresh();
    window.addEventListener("focus", now);
    window.addEventListener("online", now);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", now);
      window.removeEventListener("online", now);
    };
  }, [refresh]);

  async function hideChecklist() {
    const saved = await send(`/api/v1/parents/${parent.id}`, "PATCH", { checklistDismissed: true });
    if (saved.ok) setParent((p) => ({ ...p, showChecklist: false }));
  }

  const base = `/dashboard/parents/${parent.id}`;
  const active = parent.medications.filter((med) => med.active);
  const meds = active.length
    ? `${active.length} active${parent.medsUpdatedAt ? ` · updated ${dateLabel(parent.medsUpdatedAt)}` : ""}`
    : parent.noRegularMeds
      ? "No regular medications"
      : "None added yet";
  const joined = parent.family.filter((person) => person.status === "active");
  // Everyone counts, including people who have not set a name yet; only names are listed.
  const people = joined.length + 1;
  const names = [...joined.flatMap((person) => (person.name ? [person.name] : [])), name];
  const checkinTime = parent.checkinTime
    ? new Date(`2000-01-01T${parent.checkinTime}`).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  return (
    <section aria-labelledby={`parent-${parent.id}`} className="flex flex-col gap-4">
      {(stale || !online) && (
        <p
          role="status"
          className="type-caption flex items-center gap-2 rounded-card bg-panel px-3 py-2 text-ink-2"
        >
          <WifiOff aria-hidden className="size-4 shrink-0" />
          Couldn’t update — showing {clock(fetchedAt)} status
        </p>
      )}
      {parent.openAlert && (
        <MissedAlert
          alert={parent.openAlert}
          name={name}
          phone={parent.phone}
          base={`/dashboard/parents/${parent.id}`}
          isAdmin={isAdmin}
        />
      )}
      <div className="flex items-center gap-4 rounded-card-lg bg-card p-4 shadow-card">
        {parent.photoUrl ? (
          // Signed, short-lived URLs: next/image would cache them.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={parent.photoUrl}
            alt=""
            className="size-16 shrink-0 rounded-(--radius-full) object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="type-h1 flex size-16 shrink-0 items-center justify-center rounded-(--radius-full) bg-avatar-bg text-avatar-text"
          >
            {name.charAt(0).toUpperCase()}
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`parent-${parent.id}`} className="type-h2 break-words">
            {parent.fullName}
          </h2>
          <Today status={parent.today} name={name} />
        </div>
      </div>
      {parent.staleDays !== null && (
        <Banner kind="warning" actions={[{ label: "Review the card", href: `${base}/card` }]}>
          Emergency card last updated {parent.staleDays} days ago — tap to review.
        </Banner>
      )}
      <Btn hero icon={<Shield />} label="View Emergency Card" href={`${base}/card`} />

      <div className="flex flex-col gap-2">
        <SectionLabel icon={<Pill />}>Quick actions</SectionLabel>
        <ListRow title="Medications" sub={meds} icon={<Pill />} href={`${base}/medications`} />
        <ListRow
          title="Documents"
          sub="Insurance card and papers"
          icon={<FileText />}
          href={`${base}/documents`}
        />
        <ListRow
          title="Family circle"
          sub={`${people} ${people === 1 ? "person" : "people"} · ${names.join(", ")}`}
          icon={<Users />}
          href={`${base}/family`}
        />
        <ListRow
          title="Check-in settings"
          sub={checkinTime ? `Every day at ${checkinTime}` : "Not set up yet"}
          icon={<CalendarClock />}
          href={`${base}/checkin`}
        />
        <ListRow
          title="Settings & your data"
          sub="Export, share-link activity, delete"
          icon={<Settings />}
          href={`${base}/settings`}
        />
      </div>

      {isAdmin && parent.showChecklist && (
        <div className="flex flex-col gap-2">
          <SectionLabel icon={<CalendarClock />}>Setup checklist</SectionLabel>
          <ul className="flex flex-col gap-2">
            {parent.checklist.map((item) => (
              <li key={item.key}>
                <ListRow
                  title={item.label}
                  sub={item.done ? "Done" : "To do"}
                  tag={item.done ? "Done" : undefined}
                  href={item.done ? undefined : stepUrl(parent.id, item.step)}
                />
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => void hideChecklist()}
            className="type-body-sm min-h-(--target-child) self-start font-bold text-primary-dark underline"
          >
            Hide this list
          </button>
        </div>
      )}
    </section>
  );
}
