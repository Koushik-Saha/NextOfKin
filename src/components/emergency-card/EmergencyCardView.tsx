import {
  BadgeCheck,
  Building2,
  FileSignature,
  IdCard,
  Pill,
  Stethoscope,
  TriangleAlert,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { Banner } from "@/components/ui/Banner";
import { AllergiesSection, CardSection, cardRowShell } from "@/components/ui/CardSection";
import { cx, focusRing } from "@/components/ui/cx";
import type { EmergencyCard } from "@/server/emergency-card";
import { CallRow } from "./CallRow";
import { doctorName } from "./names";

// S08. The section order is fixed by the wireframes: do not reorder, merge or "improve" it.
//   ① Identity ② Allergies ③ Directives ④ Medications ⑤ Conditions ⑥ Doctors ⑦ Insurance
//   ⑧ Pharmacy & Hospital ⑨ Emergency contacts

const NOT_RECORDED = "Not recorded";
const INSURANCE_KINDS = {
  medicare: "Medicare",
  medicaid: "Medicaid",
  private: "Private",
  other: "Other",
} as const;

export const birthDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const shortDate = (date: Date) =>
  date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** An empty section folds to one line. Admins are told how to fill it; nobody sees a blank. */
function Empty({ children, isAdmin }: { children: string; isAdmin: boolean }) {
  return (
    <p className="type-body-sm py-3 text-ink-2">
      {children}
      {isAdmin && " — tap Edit to add"}
    </p>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div key={label} className={cx("flex items-start justify-between gap-4", cardRowShell)}>
          <dt className="type-banner text-muted">{label}</dt>
          <dd className="type-body-sm text-right break-words">{value || NOT_RECORDED}</dd>
        </div>
      ))}
    </dl>
  );
}

function Identity({ card }: { card: EmergencyCard }) {
  const { profile, meta } = card;
  return (
    <CardSection label="Identity" icon={<IdCard />} variant="identity">
      <div className="flex items-center gap-4">
        {profile.photoUrl ? (
          // Signed, short-lived URLs: next/image would cache them.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.photoUrl}
            alt={`Photo of ${profile.fullName}`}
            className="size-20 shrink-0 rounded-card object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="type-h1 flex size-20 shrink-0 items-center justify-center rounded-card bg-avatar-bg text-avatar-text"
          >
            {profile.fullName.trim().charAt(0).toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <p className="type-h2 break-words">{profile.fullName}</p>
          <p className="type-body-sm">
            Born {birthDate(profile.dateOfBirth)} · Age {profile.age}
          </p>
        </div>
      </div>
      <dl className="type-body-sm mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="font-bold">Address</dt>
        <dd className="break-words">{profile.homeAddress || NOT_RECORDED}</dd>
        <dt className="font-bold">Blood type</dt>
        <dd>{profile.bloodType?.replace("-", "−") || NOT_RECORDED}</dd>
        <dt className="font-bold">Language</dt>
        <dd className="break-words">{profile.primaryLanguage}</dd>
      </dl>
      {meta.lastUpdatedAt && (
        <p className="type-micro mt-3 text-ink-2">Last updated {shortDate(meta.lastUpdatedAt)}</p>
      )}
    </CardSection>
  );
}

function Directives({
  card,
  parentId,
  readOnly,
}: {
  card: EmergencyCard;
  parentId: string;
  readOnly: boolean;
}) {
  const { dnrStatus, proxyName, proxyPhone, documentId } = card.directives;
  return (
    <CardSection label="Directives" icon={<FileSignature />}>
      <div className="flex flex-col gap-3 py-3">
        <p className="type-body-lg font-bold">
          DNR on file:{" "}
          {dnrStatus === "unknown"
            ? "Not recorded — ask the family"
            : dnrStatus === "yes"
              ? "YES"
              : "NO"}
        </p>
        <p className="type-body-sm">
          <span className="font-bold">Health care proxy: </span>
          {proxyName || NOT_RECORDED}
        </p>
        {proxyPhone && <CallRow label={`Call ${proxyName || "the proxy"}`} phone={proxyPhone} />}
        {/* A share link opens the card only, never the family's documents. */}
        {documentId && readOnly && (
          <p className="type-body-sm">A signed directive is on file with the family.</p>
        )}
        {documentId && !readOnly && (
          <a
            href={`/api/v1/parents/${parentId}/documents/${documentId}`}
            className={cx(
              "type-body-sm min-h-(--target-child) content-center font-bold text-primary-dark underline",
              focusRing,
            )}
          >
            See the signed directive
          </a>
        )}
      </div>
    </CardSection>
  );
}

function Medications({ card, isAdmin }: { card: EmergencyCard; isAdmin: boolean }) {
  const meds = card.medications;
  return (
    <CardSection label={`Medications (${meds.length})`} icon={<Pill />}>
      {meds.length === 0 ? (
        card.profile.noRegularMeds ? (
          <p className="type-body-lg py-3 font-bold">No regular medications</p>
        ) : (
          <Empty isAdmin={isAdmin}>No medications recorded</Empty>
        )
      ) : (
        <ul>
          {meds.map((med) => (
            <li key={med.id} className={cardRowShell}>
              <p className="type-body-lg font-bold break-words">
                {med.name} <span className="font-normal">{med.dose}</span>
              </p>
              <p className="type-body-sm break-words">{med.schedule}</p>
              {med.purpose && (
                <p className="type-caption break-words text-ink-2">For {med.purpose}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </CardSection>
  );
}

function Conditions({ card, isAdmin }: { card: EmergencyCard; isAdmin: boolean }) {
  return (
    <CardSection label="Conditions" icon={<Stethoscope />}>
      {card.conditions.length === 0 ? (
        <Empty isAdmin={isAdmin}>No conditions recorded</Empty>
      ) : (
        <ul>
          {card.conditions.map((condition) => (
            <li key={condition.id} className={cx("type-body-lg break-words", cardRowShell)}>
              {condition.name}
            </li>
          ))}
        </ul>
      )}
    </CardSection>
  );
}

function Doctors({ card, isAdmin }: { card: EmergencyCard; isAdmin: boolean }) {
  return (
    <CardSection label="Doctors" icon={<Stethoscope />}>
      {card.doctors.length === 0 ? (
        <Empty isAdmin={isAdmin}>No doctors recorded</Empty>
      ) : (
        <ul>
          {card.doctors.map((doctor, index) => {
            const name = doctorName(doctor.name);
            return (
              <li key={doctor.id} className={cx("flex flex-col gap-2", cardRowShell)}>
                <p className="type-body-sm">
                  <span className="font-bold break-words">{name}</span>
                  {[index === 0 && "Primary doctor", doctor.specialty]
                    .filter(Boolean)
                    .map((part) => ` · ${part}`)}
                </p>
                <CallRow label={`Call ${name} — office`} phone={doctor.officePhone} />
                {doctor.afterHoursPhone ? (
                  <CallRow label={`Call ${name} — after hours`} phone={doctor.afterHoursPhone} />
                ) : (
                  <p className="type-caption text-ink-2">After hours: {NOT_RECORDED}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </CardSection>
  );
}

function Insurance({ card }: { card: EmergencyCard }) {
  return (
    <CardSection label="Insurance" icon={<BadgeCheck />}>
      {card.insurance.length === 0 ? (
        <Rows rows={[["Insurance", NOT_RECORDED]]} />
      ) : (
        card.insurance.map((plan) => (
          <div key={plan.id} className={cardRowShell}>
            <Rows
              rows={[
                ["Provider", plan.planName],
                ["Type", INSURANCE_KINDS[plan.kind]],
                ["Member ID", plan.memberId],
                ["Group", plan.groupNumber],
              ]}
            />
            {(plan.frontPhotoUrl || plan.backPhotoUrl) && (
              <div className="flex gap-3 pb-3">
                {(
                  [
                    ["front", plan.frontPhotoUrl],
                    ["back", plan.backPhotoUrl],
                  ] as const
                ).map(([side, url]) =>
                  url ? (
                    <a key={side} href={url} className={cx("rounded-card", focusRing)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={`Insurance card, ${side}`}
                        className="h-20 w-32 rounded-card object-cover"
                      />
                    </a>
                  ) : null,
                )}
              </div>
            )}
          </div>
        ))
      )}
    </CardSection>
  );
}

function PharmacyAndHospital({ card, isAdmin }: { card: EmergencyCard; isAdmin: boolean }) {
  const { pharmacyName, pharmacyPhone, preferredHospital } = card.profile;
  return (
    <CardSection label="Pharmacy & Hospital" icon={<Building2 />}>
      {!pharmacyName && !pharmacyPhone && !preferredHospital ? (
        <Empty isAdmin={isAdmin}>No pharmacy or hospital recorded</Empty>
      ) : (
        <div className="flex flex-col gap-2 pb-3">
          <Rows
            rows={[
              ["Pharmacy", pharmacyName],
              ["Preferred hospital", preferredHospital],
            ]}
          />
          {pharmacyPhone && (
            <CallRow label={`Call ${pharmacyName || "the pharmacy"}`} phone={pharmacyPhone} />
          )}
        </div>
      )}
    </CardSection>
  );
}

function EmergencyContacts({ card, isAdmin }: { card: EmergencyCard; isAdmin: boolean }) {
  return (
    <CardSection label="Emergency contacts — call in order" icon={<Users />}>
      {card.emergencyContacts.length === 0 ? (
        <Empty isAdmin={isAdmin}>No emergency contacts recorded</Empty>
      ) : (
        <ol className="flex flex-col gap-2 py-3">
          {card.emergencyContacts.map((contact, index) => (
            <li key={contact.id}>
              <CallRow
                number={index + 1}
                label={`Call ${contact.name} (${contact.relationship})`}
                phone={contact.phone}
              />
            </li>
          ))}
        </ol>
      )}
    </CardSection>
  );
}

/** The whole card, server-drawn: no client fetching, so it is readable as soon as it arrives. */
export function EmergencyCardView({
  card,
  isAdmin,
  editHref,
  editable = true,
}: {
  card: EmergencyCard;
  isAdmin: boolean;
  editHref?: string;
  /** false on the public share page (S05): read-only, nothing that needs a family account. */
  editable?: boolean;
}) {
  const parentId = card.profile.id;
  return (
    <div className="flex flex-col gap-6">
      <Identity card={card} />
      {card.meta.isStale && (
        <Banner
          kind="warning"
          actions={
            isAdmin && editable && editHref ? [{ label: "Review the card", href: editHref }] : []
          }
        >
          Last updated {card.meta.staleDays} days ago. Please check the medications and conditions
          are still right.
        </Banner>
      )}
      {card.allergies.length === 0 ? (
        <CardSection label="Allergies" icon={<TriangleAlert />}>
          <Empty isAdmin={isAdmin}>No allergies recorded</Empty>
        </CardSection>
      ) : (
        <AllergiesSection
          allergies={card.allergies.map((allergy) => ({
            name: allergy.allergen,
            severity: allergy.severity === "unknown" ? undefined : allergy.severity,
            reaction: allergy.reaction ?? undefined,
          }))}
        />
      )}
      <Directives card={card} parentId={parentId} readOnly={!editable} />
      <Medications card={card} isAdmin={isAdmin} />
      <Conditions card={card} isAdmin={isAdmin} />
      <Doctors card={card} isAdmin={isAdmin} />
      <Insurance card={card} />
      <PharmacyAndHospital card={card} isAdmin={isAdmin} />
      <EmergencyContacts card={card} isAdmin={isAdmin} />
      <p className="type-caption text-center text-ink-2">
        Not a medical device. In an emergency call 911.
      </p>
    </div>
  );
}
