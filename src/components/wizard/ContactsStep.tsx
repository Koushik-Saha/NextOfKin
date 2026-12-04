"use client";

import { BadgeCheck, Plus, Stethoscope, Users } from "lucide-react";
import { useState, type DragEvent } from "react";
import { send, uploadFile, uploadMessage, type SaveResult } from "@/components/forms/api";
import { PhotoPicker, type PhotoState } from "@/components/forms/PhotoPicker";
import { Segmented } from "@/components/forms/Segmented";
import { WizardFrame, stepUrl } from "@/components/forms/WizardFrame";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { Field } from "@/components/ui/Field";
import { displayPhone, prefixFields, type WizardParent } from "./shared";

type Contact = {
  id?: string;
  name: string;
  relationship: string;
  phone: string;
  email: string;
  notifyOnMiss: boolean;
};
type Doctor = {
  id?: string;
  name: string;
  officePhone: string;
  afterHoursPhone: string;
  specialty: string;
};
type InsuranceKind = "medicare" | "medicaid" | "private" | "other";

const KINDS = [
  { value: "medicare", label: "Medicare" },
  { value: "medicaid", label: "Medicaid" },
  { value: "private", label: "Private" },
  { value: "other", label: "Other" },
] as const;

const small = "type-body-sm min-h-(--target-child) font-bold underline";

/** Step 4: emergency contacts in calling order, doctors (D3), and insurance with its card photos. */
export function ContactsStep({ parent }: { parent: WizardParent }) {
  const [contacts, setContacts] = useState<Contact[]>(
    parent.emergencyContacts.map((c) => ({
      id: c.id,
      name: c.name,
      relationship: c.relationship,
      phone: displayPhone(c.phone),
      email: c.email ?? "",
      notifyOnMiss: c.notifyOnMiss,
    })),
  );
  const [doctors, setDoctors] = useState<Doctor[]>(
    parent.doctors.map((d) => ({
      id: d.id,
      name: d.name,
      officePhone: displayPhone(d.officePhone),
      afterHoursPhone: displayPhone(d.afterHoursPhone),
      specialty: d.specialty ?? "",
    })),
  );
  const current = parent.insurance;
  const [cover, setCover] = useState({
    kind: (current?.kind ?? null) as InsuranceKind | null,
    planName: current?.planName ?? "",
    memberId: current?.memberId ?? "",
    groupNumber: current?.groupNumber ?? "",
  });
  const [cardIds, setCardIds] = useState({
    front: current?.frontDocumentId ?? null,
    back: current?.backDocumentId ?? null,
  });
  const [front, setFront] = useState<PhotoState>({ state: "empty" });
  const [back, setBack] = useState<PhotoState>({ state: "empty" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<number | null>(null);

  const editContact = (index: number, change: Partial<Contact>) =>
    setContacts((rows) => rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
  const move = (from: number, to: number) =>
    setContacts((rows) => {
      if (to < 0 || to >= rows.length) return rows;
      const next = [...rows];
      const [row] = next.splice(from, 1);
      next.splice(to, 0, row);
      return next;
    });
  const dragProps = (index: number) => ({
    draggable: true,
    onDragStart: () => setDragging(index),
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: () => {
      if (dragging !== null) move(dragging, index);
      setDragging(null);
    },
  });

  async function uploadCard(
    state: PhotoState,
    side: "front" | "back",
    set: (s: PhotoState) => void,
  ): Promise<string | null | { failed: string }> {
    if (state.state !== "picked" && state.state !== "failed") return cardIds[side];
    const file = state.file;
    try {
      set({ state: "uploading", file, progress: 0 });
      const id = await uploadFile(
        parent.id,
        file,
        "insurance",
        `Insurance card — ${side}`,
        (progress) => set({ state: "uploading", file, progress }),
      );
      set({ state: "uploaded", src: URL.createObjectURL(file) });
      setCardIds((ids) => ({ ...ids, [side]: id }));
      return id;
    } catch (error) {
      set({ state: "failed", file });
      return {
        failed: uploadMessage(error, "A card photo didn’t upload. Tap Retry to try again."),
      };
    }
  }

  async function save(): Promise<SaveResult<string>> {
    setErrors({});
    const lists: [string, unknown, string][] = [
      [`/api/v1/parents/${parent.id}/emergency-contacts`, contacts, "contacts"],
      [`/api/v1/parents/${parent.id}/doctors`, doctors, "doctors"],
    ];
    for (const [url, body, prefix] of lists) {
      const result = await send(url, "PUT", body);
      if (!result.ok) {
        setErrors(prefixFields(prefix, result.fields));
        return result;
      }
    }
    const frontResult = await uploadCard(front, "front", setFront);
    const backResult = await uploadCard(back, "back", setBack);
    for (const result of [frontResult, backResult]) {
      if (result !== null && typeof result === "object") {
        setErrors({ cardPhotos: result.failed });
        return { ok: false, problem: "fields" };
      }
    }
    const frontId = frontResult as string | null;
    const backId = backResult as string | null;
    const empty =
      !cover.kind &&
      !cover.planName.trim() &&
      !cover.memberId.trim() &&
      !cover.groupNumber.trim() &&
      !frontId &&
      !backId;
    const insurance = empty
      ? null
      : { ...cover, kind: cover.kind ?? "other", frontDocumentId: frontId, backDocumentId: backId };
    const saved = await send(`/api/v1/parents/${parent.id}/insurance`, "PUT", insurance);
    if (!saved.ok) {
      if (saved.fields) setErrors(prefixFields("insurance", saved.fields));
      return saved;
    }
    return { ok: true, data: stepUrl(parent.id, 5) };
  }

  return (
    <WizardFrame step={4} parentId={parent.id} title="Contacts & doctors" onSave={save}>
      <section className="flex flex-col gap-3">
        <SectionLabel icon={<Users />}>Emergency contacts — call in order</SectionLabel>
        {contacts.map((row, index) => (
          <div
            key={row.id ?? `new-${index}`}
            {...dragProps(index)}
            className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
          >
            <p className="type-h3">
              <span aria-hidden className="cursor-grab text-muted">
                ⠿{" "}
              </span>
              {index + 1} · {row.name.trim() || "New contact"}
            </p>
            <Field
              label="Name"
              maxLength={100}
              value={row.name}
              error={errors[`contacts.${index}.name`]}
              onChange={(e) => editContact(index, { name: e.target.value })}
            />
            <Field
              label="Relationship"
              maxLength={50}
              value={row.relationship}
              error={errors[`contacts.${index}.relationship`]}
              hint="For example: daughter, neighbor."
              onChange={(e) => editContact(index, { relationship: e.target.value })}
            />
            <Field
              label="Phone"
              type="tel"
              autoComplete="off"
              value={row.phone}
              error={errors[`contacts.${index}.phone`]}
              onChange={(e) => editContact(index, { phone: e.target.value })}
            />
            <Field
              label="Email (optional)"
              type="email"
              autoComplete="off"
              value={row.email}
              error={errors[`contacts.${index}.email`]}
              onChange={(e) => editContact(index, { email: e.target.value })}
            />
            <label className="type-body-sm flex min-h-(--target-child) items-center gap-3">
              <input
                type="checkbox"
                className="size-6 accent-primary"
                checked={row.notifyOnMiss}
                onChange={(e) => editContact(index, { notifyOnMiss: e.target.checked })}
              />
              Tell them about a missed check-in
            </label>
            <div className="flex flex-wrap gap-x-4">
              {index > 0 && (
                <button
                  type="button"
                  className={`${small} text-primary-dark`}
                  onClick={() => move(index, index - 1)}
                >
                  Move up
                </button>
              )}
              {index < contacts.length - 1 && (
                <button
                  type="button"
                  className={`${small} text-primary-dark`}
                  onClick={() => move(index, index + 1)}
                >
                  Move down
                </button>
              )}
              <button
                type="button"
                className={`${small} text-danger`}
                onClick={() => setContacts((rows) => rows.filter((_, i) => i !== index))}
              >
                Remove contact
              </button>
            </div>
          </div>
        ))}
        <Btn
          variant="secondary"
          icon={<Plus />}
          label="Add a contact"
          // Only the first contact is told about a missed check-in unless someone chooses otherwise.
          onClick={() =>
            setContacts((rows) => [
              ...rows,
              { name: "", relationship: "", phone: "", email: "", notifyOnMiss: rows.length === 0 },
            ])
          }
        />
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel icon={<Stethoscope />}>Doctors</SectionLabel>
        {doctors.map((row, index) => {
          const edit = (change: Partial<Doctor>) =>
            setDoctors((rows) => rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
          return (
            <div
              key={row.id ?? `new-${index}`}
              className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
            >
              <Field
                label="Doctor’s name"
                maxLength={100}
                value={row.name}
                error={errors[`doctors.${index}.name`]}
                onChange={(e) => edit({ name: e.target.value })}
              />
              <Field
                label="Office phone"
                type="tel"
                autoComplete="off"
                value={row.officePhone}
                error={errors[`doctors.${index}.officePhone`]}
                onChange={(e) => edit({ officePhone: e.target.value })}
              />
              <Field
                label="After-hours phone"
                type="tel"
                autoComplete="off"
                value={row.afterHoursPhone}
                error={errors[`doctors.${index}.afterHoursPhone`]}
                hint="The number on the office voicemail is usually this one."
                onChange={(e) => edit({ afterHoursPhone: e.target.value })}
              />
              <Field
                label="Specialty (optional)"
                maxLength={60}
                value={row.specialty}
                error={errors[`doctors.${index}.specialty`]}
                onChange={(e) => edit({ specialty: e.target.value })}
              />
              <button
                type="button"
                className={`${small} self-start text-danger`}
                onClick={() => setDoctors((rows) => rows.filter((_, i) => i !== index))}
              >
                Remove doctor
              </button>
            </div>
          );
        })}
        <Btn
          variant="secondary"
          icon={<Plus />}
          label="Add a doctor"
          onClick={() =>
            setDoctors((rows) => [
              ...rows,
              { name: "", officePhone: "", afterHoursPhone: "", specialty: "" },
            ])
          }
        />
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel icon={<BadgeCheck />}>Insurance</SectionLabel>
        <Segmented
          label="Kind"
          options={KINDS}
          value={cover.kind}
          onChange={(kind) => setCover((c) => ({ ...c, kind }))}
        />
        <Field
          label="Insurance company or plan"
          maxLength={100}
          value={cover.planName}
          error={errors["insurance.planName"]}
          onChange={(e) => setCover((c) => ({ ...c, planName: e.target.value }))}
        />
        <Field
          label="Member ID"
          maxLength={50}
          value={cover.memberId}
          error={errors["insurance.memberId"]}
          onChange={(e) => setCover((c) => ({ ...c, memberId: e.target.value }))}
        />
        <Field
          label="Group number"
          maxLength={50}
          value={cover.groupNumber}
          error={errors["insurance.groupNumber"]}
          onChange={(e) => setCover((c) => ({ ...c, groupNumber: e.target.value }))}
        />
        <div className="flex gap-4">
          {/* Saved card photos are shown on the Documents screen (Step 9); here only new ones preview. */}
          <PhotoPicker
            label="Card front"
            value={front}
            onPick={(file) => setFront({ state: "picked", file })}
            onRetry={() =>
              front.state === "failed" && setFront({ state: "picked", file: front.file })
            }
          />
          <PhotoPicker
            label="Card back"
            value={back}
            onPick={(file) => setBack({ state: "picked", file })}
            onRetry={() => back.state === "failed" && setBack({ state: "picked", file: back.file })}
          />
        </div>
        {(cardIds.front || cardIds.back) && (
          <p className="type-caption text-ink-2">
            Saved:{" "}
            {[cardIds.front && "front", cardIds.back && "back"].filter(Boolean).join(" and ")}.
            Choose a photo only to replace it.
          </p>
        )}
        {errors.cardPhotos && (
          <p role="alert" className="type-caption font-bold text-alert-text">
            {errors.cardPhotos}
          </p>
        )}
      </section>
    </WizardFrame>
  );
}
