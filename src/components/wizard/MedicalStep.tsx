"use client";

import { useState } from "react";
import { prefixFields, firstName, displayPhone, type WizardParent } from "./shared";
import { send, type SaveResult } from "@/components/forms/api";
import { Segmented } from "@/components/forms/Segmented";
import { WizardFrame, stepUrl } from "@/components/forms/WizardFrame";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { Field } from "@/components/ui/Field";
import { SectionLabel } from "@/components/ui/CardSection";
import { Plus, TriangleAlert, Stethoscope, Building2 } from "lucide-react";

type Severity = "mild" | "moderate" | "severe";
type AllergyRow = { id?: string; allergen: string; severity: Severity | null; reaction: string };

const SEVERITIES = [
  { value: "mild", label: "Mild" },
  { value: "moderate", label: "Moderate" },
  { value: "severe", label: "Severe" },
] as const;
const DNR = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unknown", label: "Not sure" },
] as const;

function RemoveRow({ onClick, what }: { onClick: () => void; what: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="type-body-sm min-h-(--target-child) self-start font-bold text-danger underline"
    >
      Remove {what}
    </button>
  );
}

/** Step 2: conditions, allergies, DNR and proxy, pharmacy and hospital (D1, D2). */
export function MedicalStep({ parent }: { parent: WizardParent }) {
  const name = firstName(parent.fullName);
  const [conditions, setConditions] = useState<{ id?: string; name: string }[]>(
    parent.conditions.map(({ id, name }) => ({ id, name })),
  );
  const [allergies, setAllergies] = useState<AllergyRow[]>(
    parent.allergies.map((a) => ({
      id: a.id,
      allergen: a.allergen,
      severity: a.severity === "unknown" ? null : a.severity,
      reaction: a.reaction ?? "",
    })),
  );
  const [card, setCard] = useState({
    dnrStatus: parent.dnrStatus,
    proxyName: parent.proxyName ?? "",
    proxyPhone: displayPhone(parent.proxyPhone),
    pharmacyName: parent.pharmacyName ?? "",
    pharmacyPhone: displayPhone(parent.pharmacyPhone),
    preferredHospital: parent.preferredHospital ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setField = (key: keyof typeof card) => (value: string) =>
    setCard((current) => ({ ...current, [key]: value }));

  async function save(): Promise<SaveResult<string>> {
    setErrors({});
    const steps: [string, string, unknown, string][] = [
      [`/api/v1/parents/${parent.id}/conditions`, "PUT", conditions, "conditions"],
      [
        `/api/v1/parents/${parent.id}/allergies`,
        "PUT",
        allergies.map((a) => ({ ...a, severity: a.severity ?? "unknown" })),
        "allergies",
      ],
      [`/api/v1/parents/${parent.id}`, "PATCH", card, ""],
    ];
    for (const [url, method, body, prefix] of steps) {
      const result = await send(url, method, body);
      if (!result.ok) {
        if (result.fields) setErrors(prefix ? prefixFields(prefix, result.fields) : result.fields);
        return result;
      }
    }
    return { ok: true, data: stepUrl(parent.id, 3) };
  }

  return (
    <WizardFrame step={2} parentId={parent.id} title="Medical" onSave={save}>
      <section className="flex flex-col gap-3">
        <SectionLabel icon={<Stethoscope />}>Conditions</SectionLabel>
        {conditions.map((row, index) => (
          <div key={row.id ?? `new-${index}`} className="flex flex-col gap-1">
            <Field
              label={`Condition ${index + 1}`}
              maxLength={100}
              value={row.name}
              error={errors[`conditions.${index}.name`]}
              onChange={(e) =>
                setConditions((rows) =>
                  rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r)),
                )
              }
            />
            <RemoveRow
              what="condition"
              onClick={() => setConditions((rows) => rows.filter((_, i) => i !== index))}
            />
          </div>
        ))}
        <Btn
          variant="secondary"
          icon={<Plus />}
          label="Add a condition"
          onClick={() => setConditions((rows) => [...rows, { name: "" }])}
        />
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel icon={<TriangleAlert />}>Allergies</SectionLabel>
        {allergies.map((row, index) => {
          const update = (change: Partial<AllergyRow>) =>
            setAllergies((rows) => rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
          return (
            <div
              key={row.id ?? `new-${index}`}
              className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
            >
              <Field
                label={`Allergy ${index + 1}`}
                maxLength={100}
                value={row.allergen}
                error={errors[`allergies.${index}.allergen`]}
                onChange={(e) => update({ allergen: e.target.value })}
              />
              <Segmented
                label="How bad is it?"
                options={SEVERITIES}
                value={row.severity}
                onChange={(severity) => update({ severity })}
              />
              <Field
                label="Reaction"
                maxLength={200}
                value={row.reaction}
                error={errors[`allergies.${index}.reaction`]}
                hint="For example: trouble breathing."
                onChange={(e) => update({ reaction: e.target.value })}
              />
              <RemoveRow
                what="allergy"
                onClick={() => setAllergies((rows) => rows.filter((_, i) => i !== index))}
              />
            </div>
          );
        })}
        <Btn
          variant="secondary"
          icon={<Plus />}
          label="Add an allergy"
          onClick={() =>
            setAllergies((rows) => [...rows, { allergen: "", severity: null, reaction: "" }])
          }
        />
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel icon={<TriangleAlert />}>Directives</SectionLabel>
        <Segmented
          label="Is there a DNR order on file?"
          options={DNR}
          value={card.dnrStatus}
          onChange={(dnrStatus) => setCard((c) => ({ ...c, dnrStatus }))}
        />
        {card.dnrStatus === "yes" && !card.proxyName.trim() && (
          <Banner kind="info">
            Hospitals often ask who can speak for {name}. Add a health care proxy if there is one.
          </Banner>
        )}
        <Field
          label="Health care proxy"
          maxLength={100}
          value={card.proxyName}
          error={errors.proxyName}
          onChange={(e) => setField("proxyName")(e.target.value)}
        />
        <Field
          label="Proxy’s phone"
          type="tel"
          autoComplete="off"
          value={card.proxyPhone}
          error={errors.proxyPhone}
          onChange={(e) => setField("proxyPhone")(e.target.value)}
        />
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel icon={<Building2 />}>Pharmacy & hospital</SectionLabel>
        <Field
          label="Pharmacy"
          maxLength={100}
          value={card.pharmacyName}
          error={errors.pharmacyName}
          onChange={(e) => setField("pharmacyName")(e.target.value)}
        />
        <Field
          label="Pharmacy phone"
          type="tel"
          autoComplete="off"
          value={card.pharmacyPhone}
          error={errors.pharmacyPhone}
          onChange={(e) => setField("pharmacyPhone")(e.target.value)}
        />
        <Field
          label="Preferred hospital"
          maxLength={100}
          value={card.preferredHospital}
          error={errors.preferredHospital}
          onChange={(e) => setField("preferredHospital")(e.target.value)}
        />
      </section>
    </WizardFrame>
  );
}
