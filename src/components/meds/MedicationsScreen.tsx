"use client";

import { WifiOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { send, SAVE_PROBLEMS } from "@/components/forms/api";
import { useHydrated } from "@/components/forms/useHydrated";
import { doctorName } from "@/components/emergency-card/names";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { UnsavedGuard } from "@/components/emergency-card/edit/UnsavedGuard";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { cx, focusRing } from "@/components/ui/cx";
import { Dialog } from "@/components/ui/Dialog";
import { ListRow } from "@/components/ui/ListRow";
import { formatTime } from "./format";
import {
  draftOf,
  EMPTY_MEDICATION,
  hasDraft,
  MedicationForm,
  type MedicationDraft,
} from "./MedicationForm";

export type MedicationRow = {
  id: string;
  name: string;
  dose: string;
  schedule: string;
  times: string[];
  purpose: string | null;
  doctorId: string | null;
  prescriber: string | null;
  bottlePhotoUrl: string | null;
  active: boolean;
  /** "Stopped Nov 3", drawn on the server so it reads the same before and after the page loads. */
  stoppedLabel: string | null;
};

export type MedicationsView = {
  active: MedicationRow[];
  inactive: MedicationRow[];
  /** "Last updated Nov 29 by Sarah", or null before the first medication. */
  lastUpdatedLabel: string | null;
  pharmacyName: string | null;
  noRegularMeds: boolean;
  doctors: { id: string; name: string }[];
};

type Problem = keyof typeof SAVE_PROBLEMS;
type Editor = { id?: string } | null;

const linkLook = cx(
  "type-body-sm inline-flex min-h-(--target-child) items-center font-bold text-primary-dark underline",
  focusRing,
);

/** "Morning (8:00 AM, 8:00 PM) · Blood pressure · Dr. Patel" */
function rowSub(med: MedicationRow) {
  const times = med.times.length ? ` (${med.times.map(formatTime).join(", ")})` : "";
  return [`${med.schedule}${times}`, med.purpose, med.prescriber && doctorName(med.prescriber)]
    .filter(Boolean)
    .join(" · ");
}

const sameDraft = (a: MedicationDraft, b: MedicationDraft) =>
  JSON.stringify({ ...a, photo: a.photo.state }) === JSON.stringify({ ...b, photo: b.photo.state });

/**
 * S10. Active medications, then "No longer taking", which is collapsed but never hidden. Admins
 * add, change, stop and restart here; Viewers read. Offline, the list stays readable and every
 * change is blocked with the reason: nothing is queued to send later.
 */
export function MedicationsScreen({
  parentId,
  isAdmin,
  view,
}: {
  parentId: string;
  isAdmin: boolean;
  view: MedicationsView;
}) {
  const router = useRouter();
  const online = useOnline();
  const ready = useHydrated();
  const noneId = useId();
  const [editor, setEditor] = useState<Editor>(null);
  const [draft, setDraft] = useState(EMPTY_MEDICATION);
  const [stopping, setStopping] = useState<MedicationRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  // The box ticks as soon as it is tapped; it goes back if the save fails. Once the server's
  // answer arrives, that answer is shown again.
  const [noneTapped, setNoneTapped] = useState<boolean | null>(null);
  const [noneSeen, setNoneSeen] = useState(view.noRegularMeds);
  if (noneSeen !== view.noRegularMeds) {
    setNoneSeen(view.noRegularMeds);
    setNoneTapped(null);
  }
  const none = noneTapped ?? view.noRegularMeds;
  const all = [...view.active, ...view.inactive];
  const canChange = isAdmin && online && ready;

  const original = editor?.id ? all.find((med) => med.id === editor.id) : undefined;
  const dirty = editor
    ? original
      ? !sameDraft(draft, draftOf(original))
      : hasDraft(draft)
    : false;

  function open(next: Editor) {
    setProblem(null);
    const med = next?.id ? all.find((row) => row.id === next.id) : undefined;
    setDraft(med ? draftOf(med) : EMPTY_MEDICATION);
    setEditor(next);
  }
  function close() {
    setEditor(null);
    setDraft(EMPTY_MEDICATION);
  }

  async function change(id: string, body: object) {
    setBusy(id);
    setProblem(null);
    const result = await send(`/api/v1/parents/${parentId}/medications/${id}`, "PATCH", body);
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      return false;
    }
    router.refresh();
    return true;
  }

  async function stop() {
    if (!stopping) return;
    if (await change(stopping.id, { active: false })) setStopping(null);
  }

  async function setNoRegularMeds(next: boolean) {
    setNoneTapped(next);
    setBusy("none");
    setProblem(null);
    const result = await send(`/api/v1/parents/${parentId}`, "PATCH", { noRegularMeds: next });
    setBusy(null);
    if (!result.ok) {
      setNoneTapped(null);
      return setProblem(result.problem);
    }
    router.refresh();
  }

  const form = (editingId?: string) => (
    <MedicationForm
      parentId={parentId}
      doctors={view.doctors}
      draft={draft}
      onDraft={setDraft}
      list={all}
      editingId={editingId}
      dirty={dirty}
      offline={!online}
      onEditExisting={(id) => open({ id })}
      onCancel={close}
      onSaved={() => {
        close();
        router.refresh();
      }}
    />
  );

  const row = (med: MedicationRow) =>
    editor?.id === med.id ? (
      <li key={med.id}>{form(med.id)}</li>
    ) : (
      <li key={med.id} className="flex flex-col gap-1">
        <ListRow
          title={`${med.name} — ${med.dose}`}
          sub={med.active ? rowSub(med) : (med.stoppedLabel ?? undefined)}
          inactive={!med.active}
          tag={canChange && med.active ? "Edit" : undefined}
          onClick={canChange && med.active ? () => open({ id: med.id }) : undefined}
        />
        {isAdmin &&
          (med.active ? (
            <Btn
              variant="danger"
              fullWidth={false}
              label={`Stop ${med.name}`}
              disabled={!canChange}
              onClick={() => setStopping(med)}
            />
          ) : (
            <Btn
              variant="secondary"
              fullWidth={false}
              label={`Reactivate ${med.name}`}
              disabled={!canChange}
              loading={busy === med.id}
              onClick={() => void change(med.id, { active: true })}
            />
          ))}
      </li>
    );

  return (
    <UnsavedGuard>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          {view.lastUpdatedLabel && (
            <p className="type-caption text-muted">{view.lastUpdatedLabel}</p>
          )}
          {/* D1 / Spec §8.1: the household pharmacy lives on the parent, edited in one place. */}
          <p className="type-body-sm text-ink-2">
            Filled at: {view.pharmacyName ?? "Not recorded"}
            {isAdmin && (
              <>
                {" — "}
                <Link
                  href={`/dashboard/parents/${parentId}/card/edit#pharmacy`}
                  className={linkLook}
                >
                  edit in Profile
                </Link>
              </>
            )}
          </p>
        </div>

        {isAdmin && !online && (
          <p role="status" className="type-caption flex items-start gap-2 font-bold text-ink-2">
            <WifiOff aria-hidden className="size-4 shrink-0" />
            You’re offline. You can read the list, but adding and changing medications is paused
            until you’re connected.
          </p>
        )}
        {problem && <Banner kind="warning">{SAVE_PROBLEMS[problem]}</Banner>}

        {editor && !editor.id && form()}

        {view.active.length === 0 && !editor ? (
          <div className="flex flex-col gap-4 rounded-card bg-card p-4 text-center shadow-card">
            <p className="type-body text-ink-2">
              {isAdmin ? "No medications yet — add the first one." : "No medications yet."}
            </p>
            {isAdmin && (
              <Btn label="Add medication" disabled={!canChange} onClick={() => open({})} />
            )}
          </div>
        ) : (
          view.active.length > 0 && (
            <ul aria-label="Medications" className="flex flex-col gap-3">
              {view.active.map(row)}
            </ul>
          )
        )}

        {view.active.length === 0 &&
          (isAdmin ? (
            <label
              htmlFor={noneId}
              className="type-body flex min-h-(--target-child) items-center gap-3"
            >
              <input
                id={noneId}
                type="checkbox"
                className="size-6 accent-primary"
                checked={none}
                disabled={!canChange || busy === "none"}
                onChange={(e) => void setNoRegularMeds(e.target.checked)}
              />
              No regular medications
            </label>
          ) : (
            view.noRegularMeds && <p className="type-body">No regular medications</p>
          ))}
        {view.active.length === 0 && none && isAdmin && (
          <p className="type-caption text-ink-2">
            The emergency card says “No regular medications”.
          </p>
        )}

        {isAdmin && view.active.length > 0 && !editor && (
          <Btn
            variant="secondary"
            label="Add medication"
            disabled={!canChange}
            onClick={() => open({})}
          />
        )}

        {view.inactive.length > 0 && (
          <details className="group flex flex-col gap-3">
            <summary
              className={cx(
                "type-body flex min-h-(--target-child) cursor-pointer items-center font-bold text-ink-2",
                focusRing,
              )}
            >
              No longer taking ({view.inactive.length})
            </summary>
            <ul aria-label="No longer taking" className="mt-3 flex flex-col gap-3">
              {view.inactive.map(row)}
            </ul>
          </details>
        )}
      </div>

      <Dialog
        open={stopping !== null}
        variant="confirm-destructive"
        consequence={`Stop showing ${stopping?.name ?? ""}? It stays in history and won’t appear on the card.`}
        confirmLabel={`Stop ${stopping?.name || "medication"}`}
        loading={busy === stopping?.id}
        onConfirm={() => void stop()}
        onCancel={() => setStopping(null)}
      />
    </UnsavedGuard>
  );
}
