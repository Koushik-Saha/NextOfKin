"use client";

import { CheckCircle2, Clock, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { CallRow } from "@/components/emergency-card/CallRow";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { cx, focusRing } from "@/components/ui/cx";
import type { AlertView } from "@/server/alert-view";

type Resolution = "reached_by_phone" | "neighbor_checked" | "false_alarm";
const resolutionLabel = (resolution: string, first: string) =>
  ({
    reached_by_phone: `Reached ${first} by phone`,
    neighbor_checked: "Neighbor checked",
    false_alarm: "False alarm — phone was off",
    checked_in_late: `${first} checked in late`,
  })[resolution] ?? "Resolved";

const pendingKey = (checkinId: string) => `nextofkin:resolve:${checkinId}`;
type Pending = { resolution: Resolution; note: string };

const linkLook = cx(
  "type-body-sm inline-flex min-h-(--target-child) items-center font-bold text-primary-dark underline",
  focusRing,
);

/**
 * S15. The facts first; then whatever the person can do about it. Once someone else has taken it
 * on, the actions collapse to the card. Offline, Call still works and "Mark resolved" waits on
 * screen ("Will send when you're back online"): the one offline queue in the product (Wires S15).
 */
export function AlertScreen({ view, isAdmin }: { view: AlertView; isAdmin: boolean }) {
  const router = useRouter();
  const online = useOnline();
  const chipsId = useId();
  const base = `/api/v1/parents/${view.parentId}/alerts/${view.checkinId}`;
  const cardHref = `/dashboard/parents/${view.parentId}/card`;
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);

  const acknowledge = useCallback(
    () => fetch(`${base}/acknowledge`, { method: "POST", keepalive: true }).catch(() => null),
    [base],
  );

  const submit = useCallback(
    async (choice: Pending) => {
      setBusy(true);
      setProblem(null);
      const response = await fetch(`${base}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolution: choice.resolution, note: choice.note }),
      }).catch(() => null);
      setBusy(false);
      if (!response) {
        // Kept on screen and sent once back online: nothing is queued out of sight.
        localStorage.setItem(pendingKey(view.checkinId), JSON.stringify(choice));
        setPending(choice);
        return;
      }
      localStorage.removeItem(pendingKey(view.checkinId));
      setPending(null);
      if (response.ok || response.status === 409) return router.refresh();
      setProblem("That didn’t save. Please try again.");
    },
    [base, router, view.checkinId],
  );

  // A resolution kept while offline goes as soon as the connection is back.
  useEffect(() => {
    if (!online) return;
    const kept = localStorage.getItem(pendingKey(view.checkinId));
    if (!kept) return;
    const timer = setTimeout(() => void submit(JSON.parse(kept) as Pending), 0);
    return () => clearTimeout(timer);
  }, [online, submit, view.checkinId]);

  function resolve() {
    if (!resolution) return setError("Please choose what happened.");
    setError(null);
    const choice = { resolution, note: note.trim() };
    if (!navigator.onLine) {
      localStorage.setItem(pendingKey(view.checkinId), JSON.stringify(choice));
      return setPending(choice);
    }
    void submit(choice);
  }

  const header = (
    <div className="flex flex-col gap-1">
      <h2 className="type-h2">No check-in from {view.first} today</h2>
      <p className="type-body text-ink-2">
        Due {view.due} · Grace ended {view.graceEnded}
      </p>
    </div>
  );
  const told = view.told.length > 0 && (
    <section aria-label="Who else was told" className="flex flex-col gap-2">
      <SectionLabel icon={<Users />}>Who was told</SectionLabel>
      <ul className="flex flex-col gap-1">
        {view.told.map((person) => (
          <li key={person.name} className="type-body-sm text-ink-2">
            <span className="font-bold text-ink">{person.name}</span> — {person.channels.join(", ")}
            {person.at && ` · ${person.at}`}
          </li>
        ))}
      </ul>
    </section>
  );
  const card = (
    <Link href={cardHref} className={linkLook}>
      View emergency card
    </Link>
  );

  // Late check-in: it closed itself.
  if (view.checkedInLateAt)
    return (
      <div className="flex flex-col gap-5">
        {header}
        <Banner kind="info">
          {view.first} checked in late, at {view.checkedInLateAt}. Everyone who was told has been
          sent the all-clear.
        </Banner>
        {told}
        {card}
      </div>
    );

  if (view.resolved)
    return (
      <div className="flex flex-col gap-5">
        {header}
        <div className="flex flex-col gap-1 rounded-card bg-call-bg p-4 text-success-text">
          <p className="type-body flex items-center gap-2 font-bold">
            <CheckCircle2 aria-hidden className="size-5" />
            Resolved{view.resolved.by ? ` by ${view.resolved.by}` : ""} at {view.resolved.at}
          </p>
          <p className="type-body">{resolutionLabel(view.resolved.resolution ?? "", view.first)}</p>
          {view.resolved.note && <p className="type-body-sm">“{view.resolved.note}”</p>}
        </div>
        {told}
        {card}
      </div>
    );

  const someoneElse = view.acknowledged && !view.acknowledged.isYou;
  return (
    <div className="flex flex-col gap-5">
      {header}
      {someoneElse && (
        <Banner kind="info">
          {view.acknowledged!.name} is handling this — since {view.acknowledged!.at}.
        </Banner>
      )}
      {!someoneElse && (
        <>
          {view.phone && (
            <Btn
              variant="call"
              hero
              label={`Call ${view.first} now`}
              href={`tel:${view.phone}`}
              // Calling is taking it on: the other family members' alerts stop.
              onClick={() => isAdmin && !view.acknowledged && void acknowledge()}
            />
          )}
          {view.firstContact && (
            <CallRow
              label={`Call ${view.firstContact.name} (${view.firstContact.relationship})`}
              phone={view.firstContact.phone}
            />
          )}
          {isAdmin && !view.acknowledged && (
            <Btn
              variant="secondary"
              label="I’m handling this"
              onClick={() =>
                void acknowledge().then(() => {
                  router.refresh();
                })
              }
            />
          )}
          {view.acknowledged?.isYou && (
            <p className="type-body-sm flex items-center gap-2 text-ink-2">
              <Clock aria-hidden className="size-4" />
              You’re handling this — since {view.acknowledged.at}.
            </p>
          )}
          {isAdmin && (
            <section
              id="resolve"
              aria-label="Mark resolved"
              className="flex scroll-mt-4 flex-col gap-3 rounded-card bg-card p-4 shadow-card"
            >
              <fieldset aria-describedby={error ? `${chipsId}-error` : undefined}>
                <legend className="type-caption mb-2 font-bold text-ink-2">What happened?</legend>
                <div className="flex flex-col gap-2">
                  {(["reached_by_phone", "neighbor_checked", "false_alarm"] as const).map(
                    (value) => (
                      <label
                        key={value}
                        className={cx(
                          "type-body-sm flex min-h-(--target-child) cursor-pointer items-center gap-3 rounded-(--radius-full) border-[1.5px] px-4",
                          resolution === value
                            ? "border-primary bg-primary-bg font-bold text-primary-dark"
                            : "border-border-strong",
                          "has-focus-visible:outline-2 has-focus-visible:outline-primary-dark",
                        )}
                      >
                        <input
                          type="radio"
                          name={chipsId}
                          className="sr-only"
                          checked={resolution === value}
                          onChange={() => setResolution(value)}
                        />
                        {resolutionLabel(value, view.first)}
                      </label>
                    ),
                  )}
                </div>
                {error && (
                  <p
                    id={`${chipsId}-error`}
                    role="alert"
                    className="type-caption mt-2 font-bold text-alert-text"
                  >
                    {error}
                  </p>
                )}
              </fieldset>
              <label className="flex flex-col gap-2">
                <span className="type-caption font-bold text-ink-2">Note (optional)</span>
                <textarea
                  value={note}
                  maxLength={500}
                  rows={3}
                  onChange={(e) => setNote(e.target.value)}
                  className="type-body rounded-input border border-border-strong bg-card p-3 focused:border-2 focused:border-primary focused:outline-none"
                />
              </label>
              {pending && (
                <Banner kind="warning">
                  Will send when you’re back online:{" "}
                  {resolutionLabel(pending.resolution, view.first)}.
                </Banner>
              )}
              {problem && <Banner kind="warning">{problem}</Banner>}
              <Btn
                label="Mark resolved"
                loading={busy}
                disabled={Boolean(pending)}
                onClick={resolve}
              />
            </section>
          )}
        </>
      )}
      {told}
      {card}
    </div>
  );
}
