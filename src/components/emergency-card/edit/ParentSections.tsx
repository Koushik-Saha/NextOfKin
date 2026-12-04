"use client";

import { Building2, FileSignature, IdCard } from "lucide-react";
import { useState } from "react";
import { send, uploadFile, uploadMessage, type SaveResult } from "@/components/forms/api";
import { PhotoPicker, type PhotoState } from "@/components/forms/PhotoPicker";
import { Segmented } from "@/components/forms/Segmented";
import { SelectField } from "@/components/forms/SelectField";
import { Field } from "@/components/ui/Field";
import { displayPhone, type WizardParent } from "@/components/wizard/shared";
import { BLOOD_TYPES, dobWarning } from "@/lib/validation/parent";
import { SectionForm } from "./SectionForm";
import { useFields } from "./useFields";

const DNR = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unknown", label: "Not sure" },
] as const;

type Props = { parent: WizardParent };

/** ① Identity: the identity banner's fields and photo. */
export function ProfileSection({ parent }: Props) {
  const form = useFields(
    parent.id,
    {
      fullName: parent.fullName,
      dateOfBirth: parent.dateOfBirth,
      primaryLanguage: parent.primaryLanguage,
      homeAddress: parent.homeAddress ?? "",
      bloodType: parent.bloodType ?? "",
    },
    (values) => ({ ...values, bloodType: values.bloodType || null }),
  );
  const [photo, setPhoto] = useState<PhotoState>(
    parent.photoUrl ? { state: "uploaded", src: parent.photoUrl } : { state: "empty" },
  );
  const photoPending = photo.state === "picked" || photo.state === "failed";
  const { values, set, errors } = form;

  async function save(): Promise<SaveResult<unknown>> {
    if (form.dirty) {
      const saved = await form.save();
      if (!saved.ok) return saved;
    }
    if (photo.state !== "picked" && photo.state !== "failed") return { ok: true, data: null };
    const file = photo.file;
    try {
      setPhoto({ state: "uploading", file, progress: 0 });
      const documentId = await uploadFile(parent.id, file, "photo", "Photo", (progress) =>
        setPhoto({ state: "uploading", file, progress }),
      );
      const linked = await send(`/api/v1/parents/${parent.id}`, "PATCH", {
        photoDocumentId: documentId,
      });
      if (!linked.ok) throw new Error("link failed");
      setPhoto({ state: "uploaded", src: URL.createObjectURL(file) });
      return { ok: true, data: null };
    } catch (error) {
      setPhoto({ state: "failed", file });
      form.setErrors({
        photo: uploadMessage(error, "The photo didn’t upload. Tap Retry to try again."),
      });
      return { ok: false, problem: navigator.onLine ? "fields" : "offline" };
    }
  }

  return (
    <SectionForm
      title="Identity"
      icon={<IdCard />}
      dirty={form.dirty || photoPending}
      onSave={save}
    >
      <div>
        <PhotoPicker
          label="Photo"
          value={photo}
          onPick={(file) => setPhoto({ state: "picked", file })}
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
        warning={
          /^\d{4}-\d{2}-\d{2}$/.test(values.dateOfBirth) ? dobWarning(values.dateOfBirth) : null
        }
        onChange={(e) => set("dateOfBirth")(e.target.value)}
      />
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
    </SectionForm>
  );
}

/** ③ DNR and the health care proxy. */
export function DirectivesSection({ parent }: Props) {
  const form = useFields(parent.id, {
    dnrStatus: parent.dnrStatus as string,
    proxyName: parent.proxyName ?? "",
    proxyPhone: displayPhone(parent.proxyPhone),
  });
  const { values, set, errors } = form;
  return (
    <SectionForm title="Directives" icon={<FileSignature />} dirty={form.dirty} onSave={form.save}>
      <Segmented
        label="Is there a DNR order on file?"
        options={DNR}
        value={values.dnrStatus as (typeof DNR)[number]["value"]}
        error={errors.dnrStatus}
        onChange={set("dnrStatus")}
      />
      <Field
        label="Health care proxy"
        maxLength={100}
        value={values.proxyName}
        error={errors.proxyName}
        onChange={(e) => set("proxyName")(e.target.value)}
      />
      <Field
        label="Proxy’s phone"
        type="tel"
        autoComplete="off"
        value={values.proxyPhone}
        error={errors.proxyPhone}
        onChange={(e) => set("proxyPhone")(e.target.value)}
      />
    </SectionForm>
  );
}

/** ⑧ Pharmacy & Hospital. */
export function PharmacySection({ parent }: Props) {
  const form = useFields(parent.id, {
    pharmacyName: parent.pharmacyName ?? "",
    pharmacyPhone: displayPhone(parent.pharmacyPhone),
    preferredHospital: parent.preferredHospital ?? "",
  });
  const { values, set, errors } = form;
  return (
    <SectionForm
      anchor="pharmacy"
      title="Pharmacy & Hospital"
      icon={<Building2 />}
      dirty={form.dirty}
      onSave={form.save}
    >
      <Field
        label="Pharmacy"
        maxLength={100}
        value={values.pharmacyName}
        error={errors.pharmacyName}
        onChange={(e) => set("pharmacyName")(e.target.value)}
      />
      <Field
        label="Pharmacy phone"
        type="tel"
        autoComplete="off"
        value={values.pharmacyPhone}
        error={errors.pharmacyPhone}
        onChange={(e) => set("pharmacyPhone")(e.target.value)}
      />
      <Field
        label="Preferred hospital"
        maxLength={100}
        value={values.preferredHospital}
        error={errors.preferredHospital}
        onChange={(e) => set("preferredHospital")(e.target.value)}
      />
    </SectionForm>
  );
}
