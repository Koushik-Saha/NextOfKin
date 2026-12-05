"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cx, focusRing } from "@/components/ui/cx";

type Waiting = "waiting" | "grace" | "late";

const LINES: Record<Waiting, string> = {
  waiting: "Tap the big button to tell your family you’re okay.",
  // During the grace window the family is not told anything yet.
  grace: "When you’re ready, tap the big button.",
  late: "Tap when you can — we’ll tell your family right away.",
};
const RETRY_MS = 20_000;
const tapKey = (membershipId: string) => `nextofkin:checkin-tap:${membershipId}`;

/** S16 Confirmed: replaces the whole button block, and stays until the next day. */
export function Confirmed({ first, atLabel }: { first: string; atLabel: string }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-(--radius-senior) bg-call-bg p-6 text-success-text"
    >
      <span
        aria-hidden
        className="flex size-[54px] items-center justify-center rounded-(--radius-full) bg-call text-white"
      >
        <Check className="size-8" strokeWidth={3} />
      </span>
      <p className="type-senior-done">Done — have a good day, {first}.</p>
      <p className="type-senior-body">Your family can see you’re okay.</p>
      <p className="type-senior-body">You checked in at {atLabel}.</p>
    </div>
  );
}

/**
 * The I'M OK block (Design: 132px, primary-900, 40px label, check ring). It never moves, resizes or
 * turns into a spinner: "Sending…" appears below it. An "I'm OK" may retry where the senior can see
 * it (decision 5): a tap made offline is kept on this phone and sent once it can be, and the page
 * only says Done after the server has it.
 */
export function CheckinPanel({
  membershipId,
  first,
  state,
  localDate,
}: {
  membershipId: string;
  first: string;
  state: Waiting;
  localDate: string;
}) {
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "sending" | "waiting">("idle");
  const sending = useRef(false);

  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    setStatus("sending");
    try {
      const response = await fetch("/api/v1/checkins/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ localDate }),
      });
      if (response.ok) {
        const answer = (await response.json()) as { atLabel: string };
        localStorage.removeItem(tapKey(membershipId));
        setConfirmed(answer.atLabel);
        return;
      }
      if (response.status === 409 || response.status === 401 || response.status === 403) {
        // Another day, or this link no longer works: start again from the page's own state.
        localStorage.removeItem(tapKey(membershipId));
        window.location.reload();
        return;
      }
      setStatus("waiting");
    } catch {
      setStatus("waiting");
    } finally {
      sending.current = false;
    }
  }, [localDate, membershipId]);

  // A tap kept from before (offline, or the page was closed) is sent as soon as possible.
  useEffect(() => {
    if (localStorage.getItem(tapKey(membershipId)) !== localDate) {
      localStorage.removeItem(tapKey(membershipId));
      return;
    }
    const timer = setTimeout(() => void send(), 0);
    return () => clearTimeout(timer);
  }, [localDate, membershipId, send]);

  useEffect(() => {
    if (status !== "waiting") return;
    const retry = () => void send();
    window.addEventListener("online", retry);
    const timer = setInterval(retry, RETRY_MS);
    return () => {
      window.removeEventListener("online", retry);
      clearInterval(timer);
    };
  }, [status, send]);

  if (confirmed) return <Confirmed first={first} atLabel={confirmed} />;

  return (
    <div className="flex flex-col gap-4">
      <p className="type-senior-body">{LINES[state]}</p>
      <button
        type="button"
        aria-disabled={status === "sending" || undefined}
        onClick={() => {
          if (status === "sending") return;
          localStorage.setItem(tapKey(membershipId), localDate);
          void send();
        }}
        className={cx(
          "flex min-h-(--target-senior-primary) w-full items-center justify-center gap-4 rounded-(--radius-senior) bg-primary-900 px-4 text-white",
          focusRing,
        )}
      >
        <span
          aria-hidden
          className="flex size-[54px] shrink-0 items-center justify-center rounded-(--radius-full) border-[3px] border-white"
        >
          <Check className="size-8" strokeWidth={3} />
        </span>
        <span className="type-senior-ok">I’M OK</span>
      </button>
      {/*
        Room for the longest line (three lines of senior body text) is always kept, in text units
        so it grows with the phone's font size: the button never moves when a line appears.
      */}
      <p role="status" className="type-senior-body min-h-[6.375rem] text-ink-2">
        {status === "sending"
          ? "Sending…"
          : status === "waiting"
            ? "We’ll keep trying — or reply OK to our text message."
            : ""}
      </p>
    </div>
  );
}
