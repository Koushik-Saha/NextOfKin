"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { Btn } from "@/components/ui/Btn";
import { Dialog } from "@/components/ui/Dialog";
import type { WhoCanSee } from "@/server/removal-requests";

type Person = WhoCanSee["people"][number];

/** "Sarah, your daughter — can see and change things". The words Admin and Viewer never appear. */
function describe(person: Person) {
  const who = person.relationship ? `${person.name}, your ${person.relationship}` : person.name;
  return `${who} — ${person.canChange ? "can see and change things" : "can look, but can’t change anything"}`;
}

/**
 * S17 (decision Q3): who can see the senior's information, and a way to ask for someone to be
 * removed. Asking is all the senior can do: the family decides. Offline, the list stays and asking
 * waits, with the reason in words; a request is never kept to send later.
 */
export function WhoCanSeeScreen({
  parentId,
  view,
  updatedAt,
}: {
  parentId: string;
  view: WhoCanSee;
  /** "9:14 AM": when this list was fetched, for the offline line. */
  updatedAt: string;
}) {
  const router = useRouter();
  const online = useOnline();
  const [asking, setAsking] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  const [problem, setProblem] = useState(false);

  async function send() {
    if (!asking) return;
    setBusy(true);
    setProblem(false);
    const response = await fetch(`/api/v1/parents/${parentId}/removal-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetMembershipId: asking.membershipId }),
    }).catch(() => null);
    setBusy(false);
    const name = asking.name;
    setAsking(null);
    if (response?.ok) {
      setTold(`We told your family you want ${name} removed.`);
      router.refresh();
    } else if (response?.status === 409) {
      // Already asked, or nobody else looks after the card: the page explains it as it is.
      router.refresh();
    } else {
      setProblem(true);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="type-senior-body">These people can see your information.</p>
      {view.recentlyRemoved.map((name) => (
        <p key={name} role="status" className="type-senior-body font-bold text-success-text">
          {name} was removed, as you asked.
        </p>
      ))}
      {told && (
        <p role="status" className="type-senior-body font-bold text-success-text">
          {told}
        </p>
      )}
      {problem && (
        <p role="status" className="type-senior-body font-bold">
          That didn’t work — try again, or ask your family.
        </p>
      )}
      {!online && (
        <p role="status" className="type-senior-body text-ink-2">
          You’re offline. Last updated {updatedAt}. Asking to remove someone has to wait until
          you’re connected again.
        </p>
      )}

      <ul className="flex flex-col gap-4">
        {view.people.map((person) => (
          <li
            key={person.membershipId}
            className="flex flex-col gap-3 rounded-(--radius-senior) bg-card p-5 shadow-card"
          >
            <p className="type-senior-body">{describe(person)}</p>
            {person.lastAdmin ? (
              <p className="type-senior-body text-ink-2">
                This person manages your card — ask them if you want changes.
              </p>
            ) : person.askedOn ? (
              <p className="type-senior-body text-ink-2">
                You asked on {person.askedOn} — waiting for your family.
              </p>
            ) : (
              <Btn
                variant="secondary"
                surface="senior"
                label={`Ask to remove ${person.name}`}
                disabled={!online}
                onClick={() => setAsking(person)}
              />
            )}
          </li>
        ))}
      </ul>

      <Dialog
        open={asking !== null}
        variant="senior"
        consequence={`Ask your family to remove ${asking?.name ?? ""}? ${asking?.name ?? ""} keeps access until your family removes them. Your family will be told you asked.`}
        confirmLabel="Send request"
        loading={busy}
        onConfirm={() => void send()}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
}
