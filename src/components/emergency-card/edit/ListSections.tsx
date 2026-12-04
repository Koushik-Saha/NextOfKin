"use client";

import { BadgeCheck, Plus, Stethoscope, TriangleAlert, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { uploadFile, uploadMessage } from "@/components/forms/api";
import { PhotoPicker, type PhotoState } from "@/components/forms/PhotoPicker";
import { Segmented } from "@/components/forms/Segmented";
import { Btn } from "@/components/ui/Btn";
import { Dialog } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { displayPhone, type WizardParent } from "@/components/wizard/shared";
import { doctorName } from "../names";
import { SectionForm, type Problem } from "./SectionForm";
import { useRowList, type Row } from "./useRowList";

const link = "type-body-sm min-h-(--target-child) font-bold underline";
const box = "flex flex-col gap-3 rounded-card border border-border p-3";

/**
 * Removing a saved row asks first, naming the row ("Remove Dr. Patel?"), and happens at once.
 * A new row that was never saved just goes.
 */
function useRemoval<V>(list: ReturnType<typeof useRowList<V>>, nameOf: (values: V) => string) {
  const [asking, setAsking] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  function ask(row: Row<V>) {
    setProblem(null);
    if (!row.id) return void list.remove(row.key);
    setAsking({ key: row.key, name: nameOf(row.saved ?? row.values) });
  }
  async function confirm() {
    if (!asking) return;
    setBusy(true);
    const result = await list.remove(asking.key);
    setBusy(false);
    setAsking(null);
    if (!result.ok) setProblem(result.problem);
  }
  const dialog = (
    <Dialog
      open={asking !== null}
      variant="confirm-destructive"
      consequence={`Remove ${asking?.name ?? ""}?`}
      confirmLabel={`Remove ${asking?.name || "this row"}`}
      loading={busy}
      onConfirm={() => void confirm()}
      onCancel={() => setAsking(null)}
    />
  );
  return { ask, dialog, problem };
}

function RemoveLink({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" className={`${link} self-start text-danger`} onClick={onClick}>
      {children}
    </button>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <Btn variant="secondary" icon={<Plus />} label={label} onClick={onClick} />;
}

/** One list section: rows, an Add button, and the remove dialog, saved as one SectionForm. */
function ListSection<V>({
  title,
  icon,
  list,
  removal,
  addLabel,
  children,
}: {
  title: string;
  icon: ReactNode;
  list: ReturnType<typeof useRowList<V>>;
  removal: ReturnType<typeof useRemoval<V>>;
  addLabel: string;
  children: ReactNode;
}) {
  return (
    <SectionForm
      title={title}
      icon={icon}
      dirty={list.dirty}
      onSave={list.save}
      problem={removal.problem}
    >
      {children}
      <AddButton label={addLabel} onClick={list.add} />
      {removal.dialog}
    </SectionForm>
  );
}

const base = (parentId: string, section: string) => `/api/v1/parents/${parentId}/${section}`;

type Severity = "mild" | "moderate" | "severe";
const SEVERITIES = [
  { value: "mild", label: "Mild" },
  { value: "moderate", label: "Moderate" },
  { value: "severe", label: "Severe" },
] as const;

/** ② Allergies. */
export function AllergiesEditor({ parent }: { parent: WizardParent }) {
  const list = useRowList({
    url: base(parent.id, "allergies"),
    initial: parent.allergies.map((a) => ({
      id: a.id,
      values: {
        allergen: a.allergen,
        severity: (a.severity === "unknown" ? null : a.severity) as Severity | null,
        reaction: a.reaction ?? "",
      },
    })),
    blank: () => ({ allergen: "", severity: null, reaction: "" }),
    toBody: (v) => ({ ...v, severity: v.severity ?? "unknown" }),
  });
  const removal = useRemoval(list, (v) => v.allergen.trim());
  return (
    <ListSection
      title="Allergies"
      icon={<TriangleAlert />}
      list={list}
      removal={removal}
      addLabel="Add an allergy"
    >
      {list.rows.map((row, index) => {
        const e = list.errors[row.key] ?? {};
        return (
          <div key={row.key} className={box}>
            <Field
              label={`Allergy ${index + 1}`}
              maxLength={100}
              value={row.values.allergen}
              error={e.allergen}
              onChange={(ev) => list.edit(row.key, { allergen: ev.target.value })}
            />
            <Segmented
              label="How bad is it?"
              options={SEVERITIES}
              value={row.values.severity}
              onChange={(severity) => list.edit(row.key, { severity })}
            />
            <Field
              label="Reaction"
              maxLength={200}
              value={row.values.reaction}
              error={e.reaction}
              onChange={(ev) => list.edit(row.key, { reaction: ev.target.value })}
            />
            <RemoveLink onClick={() => removal.ask(row)}>Remove allergy</RemoveLink>
          </div>
        );
      })}
    </ListSection>
  );
}

/** ⑤ Conditions. */
export function ConditionsEditor({ parent }: { parent: WizardParent }) {
  const list = useRowList({
    url: base(parent.id, "conditions"),
    initial: parent.conditions.map((c) => ({ id: c.id, values: { name: c.name } })),
    blank: () => ({ name: "" }),
    toBody: (v) => v,
  });
  const removal = useRemoval(list, (v) => v.name.trim());
  return (
    <ListSection
      title="Conditions"
      icon={<Stethoscope />}
      list={list}
      removal={removal}
      addLabel="Add a condition"
    >
      {list.rows.map((row, index) => (
        <div key={row.key} className="flex flex-col gap-1">
          <Field
            label={`Condition ${index + 1}`}
            maxLength={100}
            value={row.values.name}
            error={list.errors[row.key]?.name}
            onChange={(ev) => list.edit(row.key, { name: ev.target.value })}
          />
          <RemoveLink onClick={() => removal.ask(row)}>Remove condition</RemoveLink>
        </div>
      ))}
    </ListSection>
  );
}

/** ⑥ Doctors. The first one is the primary doctor. */
export function DoctorsEditor({ parent }: { parent: WizardParent }) {
  const list = useRowList({
    url: base(parent.id, "doctors"),
    initial: parent.doctors.map((d) => ({
      id: d.id,
      values: {
        name: d.name,
        officePhone: displayPhone(d.officePhone),
        afterHoursPhone: displayPhone(d.afterHoursPhone),
        specialty: d.specialty ?? "",
      },
    })),
    blank: () => ({ name: "", officePhone: "", afterHoursPhone: "", specialty: "" }),
    toBody: (v) => v,
  });
  const removal = useRemoval(list, (v) => doctorName(v.name.trim()));
  return (
    <ListSection
      title="Doctors"
      icon={<Stethoscope />}
      list={list}
      removal={removal}
      addLabel="Add a doctor"
    >
      {list.rows.map((row, index) => {
        const e = list.errors[row.key] ?? {};
        const edit = (change: Partial<typeof row.values>) => list.edit(row.key, change);
        return (
          <div key={row.key} className={box}>
            <p className="type-h3">{index === 0 ? "Primary doctor" : `Doctor ${index + 1}`}</p>
            <Field
              label="Doctor’s name"
              maxLength={100}
              value={row.values.name}
              error={e.name}
              onChange={(ev) => edit({ name: ev.target.value })}
            />
            <Field
              label="Office phone"
              type="tel"
              autoComplete="off"
              value={row.values.officePhone}
              error={e.officePhone}
              onChange={(ev) => edit({ officePhone: ev.target.value })}
            />
            <Field
              label="After-hours phone"
              type="tel"
              autoComplete="off"
              value={row.values.afterHoursPhone}
              error={e.afterHoursPhone}
              onChange={(ev) => edit({ afterHoursPhone: ev.target.value })}
            />
            <Field
              label="Specialty (optional)"
              maxLength={60}
              value={row.values.specialty}
              error={e.specialty}
              onChange={(ev) => edit({ specialty: ev.target.value })}
            />
            <RemoveLink onClick={() => removal.ask(row)}>Remove doctor</RemoveLink>
          </div>
        );
      })}
    </ListSection>
  );
}

type Kind = "medicare" | "medicaid" | "private" | "other";
const KINDS = [
  { value: "medicare", label: "Medicare" },
  { value: "medicaid", label: "Medicaid" },
  { value: "private", label: "Private" },
  { value: "other", label: "Other" },
] as const;
export type Plan = {
  id: string;
  kind: Kind;
  planName: string;
  memberId: string | null;
  groupNumber: string | null;
  frontDocumentId: string | null;
  backDocumentId: string | null;
};
type PlanValues = {
  kind: Kind | null;
  planName: string;
  memberId: string;
  groupNumber: string;
  frontDocumentId: string | null;
  backDocumentId: string | null;
};
type Photos = Record<string, { front?: PhotoState; back?: PhotoState }>;
const pending = (photo?: PhotoState) => photo?.state === "picked" || photo?.state === "failed";

/** ⑦ Insurance, one or more plans, each with its card photos. */
export function InsuranceEditor({ parent, plans }: { parent: WizardParent; plans: Plan[] }) {
  const [photos, setPhotos] = useState<Photos>({});
  const setPhoto = (key: string, side: "front" | "back", state: PhotoState) =>
    setPhotos((current) => ({ ...current, [key]: { ...current[key], [side]: state } }));

  const list = useRowList<PlanValues>({
    url: base(parent.id, "insurance"),
    initial: plans.map((p) => ({
      id: p.id,
      values: {
        kind: p.kind,
        planName: p.planName,
        memberId: p.memberId ?? "",
        groupNumber: p.groupNumber ?? "",
        frontDocumentId: p.frontDocumentId,
        backDocumentId: p.backDocumentId,
      },
    })),
    blank: () => ({
      kind: null,
      planName: "",
      memberId: "",
      groupNumber: "",
      frontDocumentId: null,
      backDocumentId: null,
    }),
    toBody: (v) => ({ ...v, kind: v.kind ?? "other" }),
    pendingExtra: (key) => pending(photos[key]?.front) || pending(photos[key]?.back),
    // Card photos upload first; the plan only points to them once their files exist.
    prepare: async (row) => {
      const values = { ...row.values };
      for (const side of ["front", "back"] as const) {
        const photo = photos[row.key]?.[side];
        if (!photo || (photo.state !== "picked" && photo.state !== "failed")) continue;
        const file = photo.file;
        try {
          setPhoto(row.key, side, { state: "uploading", file, progress: 0 });
          const id = await uploadFile(
            parent.id,
            file,
            "insurance",
            `Insurance card — ${side}`,
            (p) => setPhoto(row.key, side, { state: "uploading", file, progress: p }),
          );
          setPhoto(row.key, side, { state: "uploaded", src: URL.createObjectURL(file) });
          values[side === "front" ? "frontDocumentId" : "backDocumentId"] = id;
        } catch (error) {
          setPhoto(row.key, side, { state: "failed", file });
          return {
            ok: false,
            fields: {
              cardPhotos: uploadMessage(
                error,
                "A card photo didn’t upload. Tap Retry to try again.",
              ),
            },
          };
        }
      }
      return { ok: true, values, body: { ...values, kind: values.kind ?? "other" } };
    },
  });
  const removal = useRemoval(list, (v) => v.planName.trim());
  return (
    <ListSection
      title="Insurance"
      icon={<BadgeCheck />}
      list={list}
      removal={removal}
      addLabel="Add an insurance plan"
    >
      {list.rows.map((row) => {
        const e = list.errors[row.key] ?? {};
        const edit = (change: Partial<PlanValues>) => list.edit(row.key, change);
        const saved = [row.values.frontDocumentId && "front", row.values.backDocumentId && "back"];
        return (
          <div key={row.key} className={box}>
            <Segmented
              label="Kind"
              options={KINDS}
              value={row.values.kind}
              onChange={(kind) => edit({ kind })}
            />
            <Field
              label="Insurance company or plan"
              maxLength={100}
              value={row.values.planName}
              error={e.planName}
              onChange={(ev) => edit({ planName: ev.target.value })}
            />
            <Field
              label="Member ID"
              maxLength={50}
              value={row.values.memberId}
              error={e.memberId}
              onChange={(ev) => edit({ memberId: ev.target.value })}
            />
            <Field
              label="Group number"
              maxLength={50}
              value={row.values.groupNumber}
              error={e.groupNumber}
              onChange={(ev) => edit({ groupNumber: ev.target.value })}
            />
            <div className="flex gap-4">
              {(["front", "back"] as const).map((side) => {
                const state = photos[row.key]?.[side] ?? { state: "empty" };
                return (
                  <PhotoPicker
                    key={side}
                    label={`Card ${side}`}
                    value={state}
                    onPick={(file) => setPhoto(row.key, side, { state: "picked", file })}
                    onRetry={() =>
                      state.state === "failed" &&
                      setPhoto(row.key, side, { state: "picked", file: state.file })
                    }
                  />
                );
              })}
            </div>
            {saved.some(Boolean) && (
              <p className="type-caption text-ink-2">
                Saved: {saved.filter(Boolean).join(" and ")}. Choose a photo only to replace it.
              </p>
            )}
            {e.cardPhotos && (
              <p role="alert" className="type-caption font-bold text-alert-text">
                {e.cardPhotos}
              </p>
            )}
            <RemoveLink onClick={() => removal.ask(row)}>Remove plan</RemoveLink>
          </div>
        );
      })}
    </ListSection>
  );
}

type ContactValues = {
  name: string;
  relationship: string;
  phone: string;
  email: string;
  notifyOnMiss: boolean;
};

/** ⑨ Emergency contacts, in the order to call them. */
export function ContactsEditor({ parent }: { parent: WizardParent }) {
  const list = useRowList<ContactValues>({
    url: base(parent.id, "emergency-contacts"),
    ordered: true,
    initial: parent.emergencyContacts.map((c) => ({
      id: c.id,
      values: {
        name: c.name,
        relationship: c.relationship,
        phone: displayPhone(c.phone),
        email: c.email ?? "",
        notifyOnMiss: c.notifyOnMiss,
      },
    })),
    // Only the first contact is told about a missed check-in unless someone chooses otherwise.
    blank: (rows) => ({
      name: "",
      relationship: "",
      phone: "",
      email: "",
      notifyOnMiss: rows.length === 0,
    }),
    toBody: (v) => v,
  });
  const removal = useRemoval(list, (v) => v.name.trim());
  const count = list.rows.length;
  return (
    <ListSection
      title="Emergency contacts"
      icon={<Users />}
      list={list}
      removal={removal}
      addLabel="Add a contact"
    >
      {list.rows.map((row, index) => {
        const e = list.errors[row.key] ?? {};
        const edit = (change: Partial<ContactValues>) => list.edit(row.key, change);
        return (
          <div key={row.key} className={box}>
            <p className="type-h3">
              {index + 1} · {row.values.name.trim() || "New contact"}
            </p>
            <Field
              label="Name"
              maxLength={100}
              value={row.values.name}
              error={e.name}
              onChange={(ev) => edit({ name: ev.target.value })}
            />
            <Field
              label="Relationship"
              maxLength={50}
              value={row.values.relationship}
              error={e.relationship}
              onChange={(ev) => edit({ relationship: ev.target.value })}
            />
            <Field
              label="Phone"
              type="tel"
              autoComplete="off"
              value={row.values.phone}
              error={e.phone}
              onChange={(ev) => edit({ phone: ev.target.value })}
            />
            <Field
              label="Email (optional)"
              type="email"
              autoComplete="off"
              value={row.values.email}
              error={e.email}
              onChange={(ev) => edit({ email: ev.target.value })}
            />
            <label className="type-body-sm flex min-h-(--target-child) items-center gap-3">
              <input
                type="checkbox"
                className="size-6 accent-primary"
                checked={row.values.notifyOnMiss}
                onChange={(ev) => edit({ notifyOnMiss: ev.target.checked })}
              />
              Tell them about a missed check-in
            </label>
            <div className="flex flex-wrap gap-x-4">
              {index > 0 && (
                <button
                  type="button"
                  className={`${link} text-primary-dark`}
                  onClick={() => list.move(row.key, -1)}
                >
                  Move up
                </button>
              )}
              {index < count - 1 && (
                <button
                  type="button"
                  className={`${link} text-primary-dark`}
                  onClick={() => list.move(row.key, 1)}
                >
                  Move down
                </button>
              )}
              <RemoveLink onClick={() => removal.ask(row)}>Remove contact</RemoveLink>
            </div>
          </div>
        );
      })}
    </ListSection>
  );
}
