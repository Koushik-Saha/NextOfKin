"use client";

import { useState } from "react";
import { send, SAVE_PROBLEMS } from "@/components/forms/api";
import { SelectField } from "@/components/forms/SelectField";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { Field } from "@/components/ui/Field";
import { fieldErrors, medicationSchema } from "@/lib/validation/parent";

export type MedicationDraft = {
  name: string;
  dose: string;
  schedule: string;
  purpose: string;
  doctorId: string;
};
export const EMPTY_MEDICATION: MedicationDraft = {
  name: "",
  dose: "",
  schedule: "",
  purpose: "",
  doctorId: "",
};
export const hasDraft = (draft: MedicationDraft) =>
  Object.values(draft).some((value) => value.trim());

/**
 * The S10 medication editor. The setup wizard (Step 3) embeds it; the Medications screen (Step 8)
 * uses the same form. It saves straight away, and a failed save keeps what was typed.
 */
export function MedicationForm({
  parentId,
  doctors,
  draft,
  onDraft,
  onAdded,
}: {
  parentId: string;
  doctors: readonly { id: string; name: string }[];
  draft: MedicationDraft;
  onDraft: (draft: MedicationDraft) => void;
  onAdded: (medication: {
    id: string;
    name: string;
    dose: string;
    schedule: string;
    purpose: string | null;
  }) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<keyof typeof SAVE_PROBLEMS>();
  const [saving, setSaving] = useState(false);
  const set = (key: keyof MedicationDraft) => (value: string) =>
    onDraft({ ...draft, [key]: value });

  async function add() {
    if (saving) return;
    setProblem(undefined);
    const parsed = medicationSchema.safeParse({ ...draft, doctorId: draft.doctorId || null });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setSaving(true);
    const saved = await send<{ id: string }>(
      `/api/v1/parents/${parentId}/medications`,
      "POST",
      parsed.data,
    );
    setSaving(false);
    if (!saved.ok) {
      if (saved.fields) setErrors(saved.fields);
      return setProblem(saved.problem);
    }
    onAdded({
      id: saved.data.id,
      name: parsed.data.name,
      dose: parsed.data.dose,
      schedule: parsed.data.schedule,
      purpose: parsed.data.purpose ?? null,
    });
    onDraft(EMPTY_MEDICATION);
  }

  return (
    <div
      role="group"
      aria-label="Add a medication"
      className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
    >
      {problem && <Banner kind="warning">{SAVE_PROBLEMS[problem]}</Banner>}
      <Field
        label="Medicine"
        maxLength={100}
        value={draft.name}
        error={errors.name}
        onChange={(e) => set("name")(e.target.value)}
      />
      <Field
        label="Dose"
        maxLength={50}
        value={draft.dose}
        error={errors.dose}
        hint="For example: 10 mg."
        onChange={(e) => set("dose")(e.target.value)}
      />
      <Field
        label="When it’s taken"
        maxLength={100}
        value={draft.schedule}
        error={errors.schedule}
        hint="For example: Morning and night."
        onChange={(e) => set("schedule")(e.target.value)}
      />
      <Field
        label="What it’s for"
        maxLength={100}
        value={draft.purpose}
        error={errors.purpose}
        onChange={(e) => set("purpose")(e.target.value)}
      />
      {doctors.length > 0 && (
        <SelectField
          label="Prescribed by"
          placeholder="Not sure"
          value={draft.doctorId}
          onChange={set("doctorId")}
          options={doctors.map((d) => ({ value: d.id, label: d.name }))}
        />
      )}
      <Btn variant="secondary" label="Add medication" loading={saving} onClick={() => void add()} />
    </div>
  );
}
