"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { trackEvent } from "@/components/analytics/track";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { ProgressSteps } from "@/components/ui/ProgressSteps";
import { focusRing } from "@/components/ui/cx";
import { SAVE_PROBLEMS, type SaveResult } from "./api";
import { useHydrated } from "./useHydrated";

export const STEP_NAMES = ["Profile", "Medical", "Medications", "Contacts", "Family"] as const;
export type Step = 1 | 2 | 3 | 4 | 5;

export const stepUrl = (parentId: string, step: number) =>
  step > 5 ? "/dashboard" : `/dashboard/parents/${parentId}/setup/${step}`;

/**
 * The wizard chrome (S07): progress, Back, "Do later" on steps 2 to 5, and one Save & continue.
 * A failed save keeps everything on screen and says so. Nothing is ever queued for later.
 */
export function WizardFrame({
  step,
  parentId,
  title,
  onSave,
  children,
  saveLabel,
}: {
  step: Step;
  parentId: string | null;
  title: string;
  /** Returns where to go next, or the problem to show. */
  onSave: () => Promise<SaveResult<string>>;
  children: ReactNode;
  saveLabel?: string;
}) {
  const router = useRouter();
  const ready = useHydrated();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<keyof typeof SAVE_PROBLEMS>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setProblem(undefined);
    const result = await onSave();
    if (result.ok) {
      // Step 20: the step number only.
      trackEvent("wizard_step_completed", { step });
      return router.push(result.data);
    }
    setSaving(false);
    setProblem(result.problem);
  }

  const back = step === 1 || !parentId ? "/dashboard" : stepUrl(parentId, step - 1);
  return (
    <div className="mx-auto flex max-w-[390px] flex-col">
      <header className="flex min-h-14 items-center gap-2 border-b border-border bg-card px-4">
        <Link
          href={back}
          className={`type-body-sm min-h-(--target-child) content-center font-bold text-primary-dark ${focusRing}`}
        >
          ‹ Back
        </Link>
        <h1 className="type-h3 flex-1 text-center">Add your parent</h1>
        <span className="w-12" />
      </header>
      <form noValidate onSubmit={submit} className="flex flex-col gap-5 p-4">
        <ProgressSteps
          steps={STEP_NAMES}
          current={step}
          onGoTo={(to) => parentId && router.push(stepUrl(parentId, to))}
        />
        <h2 className="type-h2">{title}</h2>
        {problem && <Banner kind="warning">{SAVE_PROBLEMS[problem]}</Banner>}
        {/* "contents": the fieldset only disables, it adds no box of its own. */}
        <fieldset disabled={!ready} className="contents">
          {children}
          <Btn type="submit" label={saveLabel ?? "Save & continue"} loading={saving} />
        </fieldset>
        {step > 1 && parentId && (
          <Link
            href={stepUrl(parentId, step + 1)}
            className={`type-body-sm min-h-(--target-child) content-center text-center font-bold text-primary-dark underline ${focusRing}`}
          >
            Do later
          </Link>
        )}
      </form>
    </div>
  );
}
