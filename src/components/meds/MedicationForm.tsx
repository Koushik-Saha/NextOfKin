"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { send, SAVE_PROBLEMS, uploadFile, uploadMessage } from "@/components/forms/api";
import { PhotoPicker, type PhotoState } from "@/components/forms/PhotoPicker";
import { SelectField } from "@/components/forms/SelectField";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { cx, focusRing } from "@/components/ui/cx";
import { Field } from "@/components/ui/Field";
import { useUnsaved } from "@/components/emergency-card/edit/UnsavedGuard";
import {
  duplicateMedication,
  fieldErrors,
  MAX_MED_TIMES,
  medicationSchema,
  TIME_OF_DAY,
} from "@/lib/validation/parent";
import { formatTime } from "./format";

export type MedicationDraft = {
  name: string;
  dose: string;
  schedule: string;
  times: string[];
  purpose: string;
  doctorId: string;
  photo: PhotoState;
};
export const EMPTY_MEDICATION: MedicationDraft = {
  name: "",
  dose: "",
  schedule: "",
  times: [],
  purpose: "",
  doctorId: "",
  photo: { state: "empty" },
};

/** Anything typed, chosen or picked that is not saved yet. */
export const hasDraft = (draft: MedicationDraft) =>
  [draft.name, draft.dose, draft.schedule, draft.purpose, draft.doctorId].some((v) => v.trim()) ||
  draft.times.length > 0 ||
  draft.photo.state === "picked" ||
  draft.photo.state === "failed";

/** The form filled in with a medication that is already on the list. */
export function draftOf(med: {
  name: string;
  dose: string;
  schedule: string;
  times: string[];
  purpose: string | null;
  doctorId: string | null;
  bottlePhotoUrl: string | null;
}): MedicationDraft {
  return {
    name: med.name,
    dose: med.dose,
    schedule: med.schedule,
    times: med.times,
    purpose: med.purpose ?? "",
    doctorId: med.doctorId ?? "",
    photo: med.bottlePhotoUrl ? { state: "uploaded", src: med.bottlePhotoUrl } : { state: "empty" },
  };
}

export type SavedMedication = {
  id: string;
  name: string;
  dose: string;
  schedule: string;
  times: string[];
  purpose: string | null;
  doctorId: string | null;
};

type Listed = { id: string; name: string };

/**
 * The S10 medication editor, in one place for both hosts: the setup wizard's Step 3 adds with it,
 * and the Medications screen adds and edits with it. Every save is sent straight away; a failed
 * save keeps everything typed, with the reason and a way to try again.
 */
export function MedicationForm({
  parentId,
  doctors,
  draft,
  onDraft,
  onSaved,
  list,
  editingId,
  onEditExisting,
  onCancel,
  offline = false,
  dirty = false,
}: {
  parentId: string;
  doctors: readonly Listed[];
  draft: MedicationDraft;
  onDraft: (draft: MedicationDraft) => void;
  onSaved: (medication: SavedMedication) => void;
  /** Every medication on the list, active or not, for the duplicate-name warning. */
  list: readonly Listed[];
  /** Set when changing a medication that is already saved. */
  editingId?: string;
  /** The duplicate warning offers to open the one already on the list, where the host can. */
  onEditExisting?: (id: string) => void;
  onCancel?: () => void;
  /** Offline, nothing can be saved, and the form says so instead of pretending. */
  offline?: boolean;
  /** Where an unsaved-changes guard is around the form: whether there is something to lose. */
  dirty?: boolean;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<keyof typeof SAVE_PROBLEMS>();
  const [saving, setSaving] = useState(false);
  const [newTime, setNewTime] = useState("");
  const [duplicateOf, setDuplicateOf] = useState<Listed>();
  const [uploadedPhoto, setUploadedPhoto] = useState<string>();
  const set =
    <K extends keyof MedicationDraft>(key: K) =>
    (value: MedicationDraft[K]) => {
      if (key === "name") setDuplicateOf(undefined);
      onDraft({ ...draft, [key]: value });
    };
  const editing = editingId !== undefined;

  function addTime() {
    if (!TIME_OF_DAY.test(newTime)) {
      return setErrors({ ...errors, times: "Please choose a time, like 8:00 AM." });
    }
    if (draft.times.length >= MAX_MED_TIMES) {
      return setErrors({
        ...errors,
        times: `Please keep this to ${MAX_MED_TIMES} times or fewer.`,
      });
    }
    setErrors({ ...errors, times: "" });
    set("times")([...new Set([...draft.times, newTime])].sort());
    setNewTime("");
  }

  async function save(confirmedDuplicate = false): Promise<boolean> {
    if (saving) return false;
    setProblem(undefined);
    const parsed = medicationSchema.safeParse({
      name: draft.name,
      dose: draft.dose,
      schedule: draft.schedule,
      times: draft.times,
      purpose: draft.purpose,
      doctorId: draft.doctorId || null,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return false;
    }
    setErrors({});

    // A warning, never a block: Continue saves it anyway.
    const duplicate = duplicateMedication(parsed.data.name, list, editingId);
    if (duplicate && !confirmedDuplicate) {
      setDuplicateOf(duplicate);
      return false;
    }
    setDuplicateOf(undefined);
    if (offline || !navigator.onLine) {
      setProblem("offline");
      return false;
    }

    setSaving(true);
    // A photo uploaded by an earlier try that then failed to save is used again, not re-sent.
    let bottleDocumentId = uploadedPhoto;
    const photo = draft.photo;
    if (photo.state === "picked" || photo.state === "failed") {
      const file = photo.file;
      try {
        onDraft({ ...draft, photo: { state: "uploading", file, progress: 0 } });
        bottleDocumentId = await uploadFile(
          parentId,
          file,
          "photo",
          `Bottle: ${parsed.data.name}`,
          (progress) => onDraft({ ...draft, photo: { state: "uploading", file, progress } }),
        );
        setUploadedPhoto(bottleDocumentId);
        onDraft({ ...draft, photo: { state: "uploaded", src: URL.createObjectURL(file) } });
      } catch (error) {
        setSaving(false);
        onDraft({ ...draft, photo: { state: "failed", file } });
        setErrors({
          photo: uploadMessage(error, "The photo didn’t upload. Tap Retry, then save again."),
        });
        setProblem(navigator.onLine ? "failed" : "offline");
        return false;
      }
    }

    const body = { ...parsed.data, ...(bottleDocumentId ? { bottleDocumentId } : {}) };
    const saved = editing
      ? await send(`/api/v1/parents/${parentId}/medications/${editingId}`, "PATCH", body)
      : await send<{ id: string }>(`/api/v1/parents/${parentId}/medications`, "POST", body);
    setSaving(false);
    if (!saved.ok) {
      if (saved.fields) setErrors(saved.fields);
      setProblem(saved.problem);
      return false;
    }
    setUploadedPhoto(undefined);
    onSaved({
      id: editing ? editingId : (saved.data as { id: string }).id,
      name: parsed.data.name,
      dose: parsed.data.dose,
      schedule: parsed.data.schedule,
      times: parsed.data.times ?? [],
      purpose: parsed.data.purpose ?? null,
      doctorId: parsed.data.doctorId ?? null,
    });
    onDraft(EMPTY_MEDICATION);
    return true;
  }
  useUnsaved("Medications", dirty, () => save());

  const label = editing ? "Save medication" : "Add medication";
  return (
    <div
      role="group"
      aria-label={editing ? `Change ${draft.name || "medication"}` : "Add a medication"}
      className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
    >
      {problem && <Banner kind="warning">{SAVE_PROBLEMS[problem]}</Banner>}
      <fieldset disabled={saving} className="flex flex-col gap-3">
        <Field
          label="Medicine"
          required
          maxLength={100}
          value={draft.name}
          error={errors.name}
          onChange={(e) => set("name")(e.target.value)}
        />
        <Field
          label="Dose"
          required
          maxLength={50}
          value={draft.dose}
          error={errors.dose}
          hint="For example: 10 mg."
          onChange={(e) => set("dose")(e.target.value)}
        />
        <Field
          label="When it’s taken"
          required
          maxLength={100}
          value={draft.schedule}
          error={errors.schedule}
          hint="For example: Morning and night."
          onChange={(e) => set("schedule")(e.target.value)}
        />
        <TimeChips
          times={draft.times}
          newTime={newTime}
          error={errors.times}
          onNewTime={setNewTime}
          onAdd={addTime}
          onRemove={(time) => set("times")(draft.times.filter((t) => t !== time))}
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
        <Field
          label="What it’s for"
          maxLength={100}
          value={draft.purpose}
          error={errors.purpose}
          onChange={(e) => set("purpose")(e.target.value)}
        />
        <div>
          <PhotoPicker
            label="Bottle photo"
            value={draft.photo}
            onPick={(file) => {
              setUploadedPhoto(undefined);
              set("photo")({ state: "picked", file });
            }}
            onRetry={() =>
              draft.photo.state === "failed" &&
              set("photo")({ state: "picked", file: draft.photo.file })
            }
          />
          {(errors.photo || errors.bottleDocumentId) && (
            <p role="alert" className="type-caption mt-2 font-bold text-alert-text">
              {errors.photo || errors.bottleDocumentId}
            </p>
          )}
        </div>
      </fieldset>
      {duplicateOf && (
        <Banner
          kind="warning"
          actions={[
            ...(onEditExisting
              ? [
                  {
                    label: `Edit ${duplicateOf.name}`,
                    onClick: () => onEditExisting(duplicateOf.id),
                  },
                ]
              : []),
            { label: "Continue", onClick: () => void save(true) },
          ]}
        >
          {duplicateOf.name} is already on the list — edit that one instead?
        </Banner>
      )}
      {offline && (
        <p className="type-caption font-bold text-ink-2">
          You’re offline, so saving is paused. What you typed stays here until you’re connected.
        </p>
      )}
      <Btn
        variant={editing ? "primary" : "secondary"}
        label={label}
        loading={saving}
        disabled={offline}
        onClick={() => void save()}
      />
      {onCancel && <Btn variant="secondary" label="Cancel" onClick={onCancel} />}
    </div>
  );
}

function TimeChips({
  times,
  newTime,
  error,
  onNewTime,
  onAdd,
  onRemove,
}: {
  times: string[];
  newTime: string;
  error?: string;
  onNewTime: (value: string) => void;
  onAdd: () => void;
  onRemove: (time: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {times.length > 0 && (
        <ul aria-label="Times" className="flex flex-wrap gap-2">
          {times.map((time) => (
            <li
              key={time}
              className="type-body-sm inline-flex min-h-(--target-child) items-center gap-1 rounded-(--radius-full) bg-primary-bg pl-4 font-bold text-primary-dark"
            >
              {formatTime(time)}
              <button
                type="button"
                aria-label={`Remove ${formatTime(time)}`}
                onClick={() => onRemove(time)}
                className={cx(
                  "inline-flex size-(--target-child) items-center justify-center rounded-(--radius-full)",
                  focusRing,
                )}
              >
                <X aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field
            label="Times (optional)"
            type="time"
            value={newTime}
            error={error || undefined}
            onChange={(e) => onNewTime(e.target.value)}
          />
        </div>
        <Btn variant="secondary" fullWidth={false} label="Add time" onClick={onAdd} />
      </div>
    </div>
  );
}
