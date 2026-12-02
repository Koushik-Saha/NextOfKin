"use client";

import { Pill } from "lucide-react";
import Link from "next/link";
import { SectionLabel } from "@/components/ui/CardSection";
import { focusRing } from "@/components/ui/cx";
import type { WizardParent } from "@/components/wizard/shared";
import {
  AllergiesEditor,
  ConditionsEditor,
  ContactsEditor,
  DoctorsEditor,
  InsuranceEditor,
  type Plan,
} from "./ListSections";
import { DirectivesSection, PharmacySection, ProfileSection } from "./ParentSections";
import { UnsavedGuard } from "./UnsavedGuard";

/** S09: every section of the card in the card's own order, each saved on its own (D8). */
export function CardEditor({ parent, plans }: { parent: WizardParent; plans: Plan[] }) {
  return (
    <UnsavedGuard>
      <div className="flex flex-col gap-8">
        <ProfileSection parent={parent} />
        <AllergiesEditor parent={parent} />
        <DirectivesSection parent={parent} />
        <section className="flex flex-col gap-3">
          <SectionLabel icon={<Pill />}>Medications</SectionLabel>
          <div className="flex flex-col gap-2 rounded-card bg-card p-3 shadow-card">
            <p className="type-body-sm text-ink-2">
              Medicines are added and stopped on the Medications screen, which keeps their history.
            </p>
            <Link
              href={`/dashboard/parents/${parent.id}/medications`}
              className={`type-body-sm min-h-(--target-child) content-center font-bold text-primary-dark underline ${focusRing}`}
            >
              Go to Medications
            </Link>
          </div>
        </section>
        <ConditionsEditor parent={parent} />
        <DoctorsEditor parent={parent} />
        <InsuranceEditor parent={parent} plans={plans} />
        <PharmacySection parent={parent} />
        <ContactsEditor parent={parent} />
      </div>
    </UnsavedGuard>
  );
}
