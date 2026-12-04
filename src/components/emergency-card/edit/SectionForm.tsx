"use client";

import { WifiOff } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { SAVE_PROBLEMS, type SaveResult } from "@/components/forms/api";
import { useHydrated } from "@/components/forms/useHydrated";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { useOnline } from "../OnlineState";
import { useUnsaved } from "./UnsavedGuard";

export type Problem = keyof typeof SAVE_PROBLEMS;
const SAVED_FOR_MS = 3000;

/**
 * One section of S09, saved on its own (decision D8). Save wakes up when something changed and
 * an "Unsaved changes" tag says so. "Saved ✓" shows for a moment. A failed save keeps every
 * input on screen with its reason. Offline, Save is blocked and says why: nothing is ever queued.
 */
export function SectionForm({
  title,
  icon,
  dirty,
  onSave,
  problem: outsideProblem,
  anchor,
  children,
}: {
  /** An id other screens can link to, such as "pharmacy" from Medications. */
  anchor?: string;
  title: string;
  icon: ReactNode;
  dirty: boolean;
  onSave: () => Promise<SaveResult<unknown>>;
  /** A problem from outside the Save button, such as a failed remove. */
  problem?: Problem | null;
  children: ReactNode;
}) {
  const ready = useHydrated();
  const online = useOnline();
  const labelId = useId();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), SAVED_FOR_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  async function save(): Promise<boolean> {
    if (!navigator.onLine) {
      setProblem("offline");
      return false;
    }
    setSaving(true);
    setSaved(false);
    setProblem(null);
    const result = await onSave();
    setSaving(false);
    if (!result.ok) {
      setProblem(result.problem);
      return false;
    }
    setSaved(true);
    return true;
  }
  useUnsaved(title, dirty, save);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!saving && dirty) void save();
  }

  const shown = problem ?? outsideProblem ?? null;
  return (
    <section id={anchor} aria-labelledby={labelId} className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <SectionLabel id={labelId} icon={icon}>
          {title}
        </SectionLabel>
        {dirty && !saving && (
          <span className="type-caption inline-flex min-h-7 items-center rounded-(--radius-full) bg-warning-bg px-3 font-bold text-warning-text">
            Unsaved changes
          </span>
        )}
        {saved && !dirty && (
          <span
            role="status"
            className="type-caption inline-flex min-h-7 items-center rounded-(--radius-full) bg-call-bg px-3 font-bold text-success-text"
          >
            Saved ✓
          </span>
        )}
      </div>
      <form
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
      >
        {shown && <Banner kind="warning">{SAVE_PROBLEMS[shown]}</Banner>}
        <fieldset disabled={!ready} className="contents">
          {children}
          {!online && (
            <p role="status" className="type-caption flex items-start gap-2 font-bold text-ink-2">
              <WifiOff aria-hidden className="size-4 shrink-0" />
              You’re offline, so saving is paused. Your changes stay here until you’re connected.
            </p>
          )}
          <Btn
            type="submit"
            label={`Save ${title}`}
            disabled={!dirty || !online}
            loading={saving}
          />
        </fieldset>
      </form>
    </section>
  );
}
