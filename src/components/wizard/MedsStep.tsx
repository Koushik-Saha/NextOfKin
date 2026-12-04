"use client";

import { useId, useState } from "react";
import { send, type SaveResult } from "@/components/forms/api";
import { WizardFrame, stepUrl } from "@/components/forms/WizardFrame";
import { EMPTY_MEDICATION, hasDraft, MedicationForm } from "@/components/meds/MedicationForm";
import { Btn } from "@/components/ui/Btn";
import { ListRow } from "@/components/ui/ListRow";
import type { WizardParent } from "./shared";

/** Step 3: the medication form, or the explicit "No regular medications" (S07 Step 3). */
export function MedsStep({ parent }: { parent: WizardParent }) {
  const checkboxId = useId();
  const [meds, setMeds] = useState(parent.medications.filter((med) => med.active));
  const [draft, setDraft] = useState(EMPTY_MEDICATION);
  const [none, setNone] = useState(parent.noRegularMeds);
  const [stopping, setStopping] = useState<string>();
  const [unsaved, setUnsaved] = useState(false);

  async function save(): Promise<SaveResult<string>> {
    // Typed but not added would otherwise be lost without a word.
    if (hasDraft(draft)) {
      setUnsaved(true);
      return { ok: false, problem: "fields" };
    }
    setUnsaved(false);
    if (none !== parent.noRegularMeds) {
      const saved = await send(`/api/v1/parents/${parent.id}`, "PATCH", { noRegularMeds: none });
      if (!saved.ok) return saved;
    }
    return { ok: true, data: stepUrl(parent.id, 4) };
  }

  async function stop(id: string) {
    setStopping(id);
    const result = await send(`/api/v1/parents/${parent.id}/medications/${id}`, "PATCH", {
      active: false,
    });
    setStopping(undefined);
    if (result.ok) setMeds((rows) => rows.filter((row) => row.id !== id));
  }

  return (
    <WizardFrame step={3} parentId={parent.id} title="Medications" onSave={save}>
      {meds.length > 0 && (
        <ul className="flex flex-col gap-2">
          {meds.map((med) => (
            <li key={med.id} className="flex flex-col gap-1">
              <ListRow
                title={`${med.name} — ${med.dose}`}
                sub={[med.schedule, med.purpose].filter(Boolean).join(" · ")}
              />
              <Btn
                variant="danger"
                fullWidth={false}
                label={`Stop ${med.name}`}
                loading={stopping === med.id}
                onClick={() => void stop(med.id)}
              />
            </li>
          ))}
        </ul>
      )}
      {!none && (
        <MedicationForm
          parentId={parent.id}
          doctors={parent.doctors}
          draft={draft}
          onDraft={(next) => {
            setDraft(next);
            setUnsaved(false);
          }}
          list={[...meds, ...parent.medications.filter((med) => !med.active)]}
          onSaved={(med) => setMeds((rows) => [...rows, { ...med, active: true, stoppedAt: null }])}
        />
      )}
      {unsaved && (
        <p role="alert" className="type-caption font-bold text-alert-text">
          This medication isn’t added yet. Tap “Add medication”, or clear the form.
        </p>
      )}
      {meds.length === 0 && (
        <label
          htmlFor={checkboxId}
          className="type-body flex min-h-(--target-child) items-center gap-3"
        >
          <input
            id={checkboxId}
            type="checkbox"
            className="size-6 accent-primary"
            checked={none}
            onChange={(e) => setNone(e.target.checked)}
          />
          No regular medications
        </label>
      )}
      {none && (
        <p className="type-caption text-ink-2">
          The emergency card will say “No regular medications”.
        </p>
      )}
    </WizardFrame>
  );
}
