"use client";

import { useState } from "react";
import { send, uploadFile, uploadMessage, type SaveResult } from "@/components/forms/api";
import { PhotoPicker, type PhotoState } from "@/components/forms/PhotoPicker";
import { SelectField } from "@/components/forms/SelectField";
import { TextArea } from "@/components/forms/TextArea";
import { WizardFrame, stepUrl } from "@/components/forms/WizardFrame";
import { Field } from "@/components/ui/Field";
import { BLOOD_TYPES, dobWarning, fieldErrors, profileSchema } from "@/lib/validation/parent";
import { seniorLinkKey, type WizardParent } from "./shared";

type Props = { parent: WizardParent | null };

/** Step 1. On the "new" route it creates the parent; afterwards the same form edits the profile. */
export function ProfileStep({ parent }: Props) {
  const [parentId, setParentId] = useState(parent?.id ?? null);
  const [values, setValues] = useState({
    fullName: parent?.fullName ?? "",
    dateOfBirth: parent?.dateOfBirth ?? "",
    primaryLanguage: parent?.primaryLanguage ?? "",
    homeAddress: parent?.homeAddress ?? "",
    bloodType: parent?.bloodType ?? "",
    notes: parent?.notes ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<PhotoState>(
    parent?.photoUrl ? { state: "uploaded", src: parent.photoUrl } : { state: "empty" },
  );
  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  const validDob = /^\d{4}-\d{2}-\d{2}$/.test(values.dateOfBirth);

  async function save(): Promise<SaveResult<string>> {
    const parsed = profileSchema.safeParse({ ...values, bloodType: values.bloodType || null });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return { ok: false, problem: "fields" };
    }
    setErrors({});
    let id = parentId;
    const saved = id
      ? await send(`/api/v1/parents/${id}`, "PATCH", parsed.data)
      : await send<{ id: string; seniorLink: string }>("/api/v1/parents", "POST", parsed.data);
    if (!saved.ok) {
      if (saved.fields) setErrors(saved.fields);
      return saved;
    }
    if (!id) {
      const created = saved.data as { id: string; seniorLink: string };
      id = created.id;
      setParentId(id);
      sessionStorage.setItem(seniorLinkKey(id), created.seniorLink);
    }
    if (photo.state === "picked" || photo.state === "failed") {
      const file = photo.file;
      try {
        setPhoto({ state: "uploading", file, progress: 0 });
        const documentId = await uploadFile(id, file, "photo", "Photo", (progress) =>
          setPhoto({ state: "uploading", file, progress }),
        );
        const linked = await send(`/api/v1/parents/${id}`, "PATCH", {
          photoDocumentId: documentId,
        });
        if (!linked.ok) throw new Error("link failed");
        setPhoto({ state: "uploaded", src: URL.createObjectURL(file) });
      } catch (error) {
        setPhoto({ state: "failed", file });
        setErrors({
          photo: uploadMessage(error, "The photo didn’t upload. Tap Retry to try again."),
        });
        return { ok: false, problem: "fields" };
      }
    }
    return { ok: true, data: stepUrl(id, 2) };
  }

  return (
    <WizardFrame step={1} parentId={parentId} title="Profile" onSave={save}>
      <Field
        label="Full name"
        required
        maxLength={100}
        autoComplete="off"
        value={values.fullName}
        error={errors.fullName}
        onChange={(e) => set("fullName")(e.target.value)}
      />
      <Field
        label="Date of birth"
        type="date"
        required
        value={values.dateOfBirth}
        error={errors.dateOfBirth}
        warning={validDob ? dobWarning(values.dateOfBirth) : null}
        onChange={(e) => set("dateOfBirth")(e.target.value)}
      />
      <div>
        <PhotoPicker
          label="Photo (optional)"
          value={photo}
          onPick={(file) => {
            setErrors((current) =>
              Object.fromEntries(Object.entries(current).filter(([key]) => key !== "photo")),
            );
            setPhoto({ state: "picked", file });
          }}
          onRetry={() =>
            photo.state === "failed" && setPhoto({ state: "picked", file: photo.file })
          }
        />
        {errors.photo && (
          <p role="alert" className="type-caption mt-2 font-bold text-alert-text">
            {errors.photo}
          </p>
        )}
      </div>
      <Field
        label="Home address"
        maxLength={200}
        autoComplete="off"
        value={values.homeAddress}
        error={errors.homeAddress}
        onChange={(e) => set("homeAddress")(e.target.value)}
      />
      <SelectField
        label="Blood type"
        placeholder="Not sure"
        value={values.bloodType}
        onChange={set("bloodType")}
        options={BLOOD_TYPES.map((type) => ({ value: type, label: type.replace("-", "−") }))}
      />
      <Field
        label="Primary language"
        required
        maxLength={40}
        value={values.primaryLanguage}
        error={errors.primaryLanguage}
        onChange={(e) => set("primaryLanguage")(e.target.value)}
      />
      <TextArea
        label="Notes"
        maxLength={1000}
        value={values.notes}
        error={errors.notes}
        hint="For example: wears hearing aids, prefers morning calls."
        onChange={set("notes")}
      />
    </WizardFrame>
  );
}
