import type { ReactNode } from "react";
import { doctorName } from "@/components/emergency-card/names";
import { displayPhone } from "@/components/wizard/shared";
import { Document, Image, Page, StyleSheet, Text, View, renderPdf } from "@/lib/pdf";
import type { EmergencyCard } from "./emergency-card";

// Step 16: the printed emergency card (Wires §3, decision Q6). Page 1 is the fridge copy:
// identity, allergies, directives and medications, in that order. Everything else starts on page 2.
// Print rules: nothing under 14pt, black on white, and no meaning carried by colour. A long
// medication list runs onto the next page; the type is never made smaller to fit.
// Helvetica is the PDF's own built-in face: nothing to embed, and sharp on any printer.

export const MIN_PT = 14;
const INK = "black";
const PAPER = "white";
/** Half-inch margins on US Letter. The footer takes the band at the foot of every page. */
const MARGIN = 36;
const FOOTER_BAND = 72;
// No lineHeight anywhere: react-pdf inherits it as a fixed size, which overlaps larger type and
// throws the fixed footer off the page. Spacing comes from margins instead.

export const PDF_STYLES = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    fontSize: MIN_PT,
    color: INK,
    backgroundColor: PAPER,
    paddingTop: MARGIN,
    paddingHorizontal: MARGIN,
    // Room for the footer, which sits on every page.
    paddingBottom: FOOTER_BAND + 12,
  },
  title: { fontFamily: "Helvetica-Bold", fontSize: 22, marginBottom: 8 },
  heading: {
    fontFamily: "Helvetica-Bold",
    fontSize: 18,
    borderBottomWidth: 2,
    borderBottomColor: INK,
    paddingBottom: 2,
    marginTop: 14,
    marginBottom: 6,
  },
  bold: { fontFamily: "Helvetica-Bold" },
  name: { fontFamily: "Helvetica-Bold", fontSize: 24, marginBottom: 6 },
  identity: { flexDirection: "row", gap: 14 },
  photo: { width: 96, height: 96, objectFit: "cover", border: `1pt solid ${INK}` },
  allergyBox: { borderWidth: 3, borderColor: INK, padding: 10, marginTop: 14 },
  allergyTag: {
    fontFamily: "Helvetica-Bold",
    fontSize: 18,
    marginBottom: 6,
  },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: INK, paddingVertical: 4 },
  cell: { paddingRight: 6 },
  item: { marginBottom: 6 },
  footer: {
    position: "absolute",
    left: MARGIN,
    right: MARGIN,
    bottom: MARGIN - 12,
    height: FOOTER_BAND - MARGIN + 12,
    borderTopWidth: 1,
    borderTopColor: INK,
    paddingTop: 4,
  },
});

/** The medication columns: what it is, how much, when, and what for. */
const MED_COLUMNS = [
  ["Medication", "30%"],
  ["Dose", "18%"],
  ["When", "27%"],
  ["For", "25%"],
] as const;

const NOT_RECORDED = "Not recorded";
const INSURANCE_KINDS = {
  medicare: "Medicare",
  medicaid: "Medicaid",
  private: "Private",
  other: "Other",
};
const SEVERITY = { severe: "SEVERE", moderate: "Moderate", mild: "Mild", unknown: null };

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const footerDate = (date: Date, timeZone: string) =>
  date.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });

const footerText = (card: EmergencyCard, timeZone: string) =>
  `Last updated ${card.meta.lastUpdatedAt ? footerDate(card.meta.lastUpdatedAt, timeZone) : "not recorded"} · Not a medical device. In an emergency call 911.`;

function Section({
  title,
  children,
  breakBefore = false,
}: {
  title: string;
  children: ReactNode;
  breakBefore?: boolean;
}) {
  return (
    <View break={breakBefore}>
      {/* A heading never sits alone at the foot of a page. */}
      <Text style={PDF_STYLES.heading} minPresenceAhead={40}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Line({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <Text style={PDF_STYLES.item}>
      <Text style={PDF_STYLES.bold}>{label}: </Text>
      {value || NOT_RECORDED}
    </Text>
  );
}

function Identity({ card, photo }: { card: EmergencyCard; photo: CardPhoto | null }) {
  const { profile } = card;
  return (
    <View style={PDF_STYLES.identity}>
      {photo && (
        // A PDF image has no alt text; the name beside it says who this is.
        // eslint-disable-next-line jsx-a11y/alt-text
        <Image
          style={PDF_STYLES.photo}
          src={{ data: Buffer.from(photo.data), format: photo.format }}
        />
      )}
      <View style={{ flex: 1 }}>
        <Text style={PDF_STYLES.name}>{profile.fullName}</Text>
        <Text style={PDF_STYLES.item}>
          Born {longDate(profile.dateOfBirth)} · Age {profile.age}
        </Text>
        <Line label="Address" value={profile.homeAddress} />
        <Line label="Blood type" value={profile.bloodType} />
        <Line label="Language" value={profile.primaryLanguage} />
      </View>
    </View>
  );
}

function Allergies({ card }: { card: EmergencyCard }) {
  return (
    <View style={PDF_STYLES.allergyBox}>
      <Text style={PDF_STYLES.allergyTag} minPresenceAhead={40}>
        ALLERGIES — TELL STAFF FIRST
      </Text>
      {card.allergies.length === 0 ? (
        <Text>No allergies recorded</Text>
      ) : (
        card.allergies.map((allergy) => (
          <Text key={allergy.id} style={PDF_STYLES.item}>
            <Text style={PDF_STYLES.bold}>{allergy.allergen}</Text>
            {[SEVERITY[allergy.severity], allergy.reaction]
              .filter(Boolean)
              .map((part) => ` — ${part}`)}
          </Text>
        ))
      )}
    </View>
  );
}

function Directives({ card }: { card: EmergencyCard }) {
  const { dnrStatus, proxyName, proxyPhone, documentId } = card.directives;
  const dnr =
    dnrStatus === "unknown" ? "Not recorded — ask the family" : dnrStatus === "yes" ? "YES" : "NO";
  return (
    <Section title="Directives">
      <Text style={[PDF_STYLES.item, PDF_STYLES.bold]}>DNR on file: {dnr}</Text>
      <Line
        label="Health care proxy"
        value={[proxyName, displayPhone(proxyPhone)].filter(Boolean).join(" · ")}
      />
      {documentId && (
        <Text style={PDF_STYLES.item}>A signed directive is on file with the family.</Text>
      )}
    </Section>
  );
}

function Medications({ card }: { card: EmergencyCard }) {
  const meds = card.medications;
  return (
    <Section title={`Medications (${meds.length})`}>
      {meds.length === 0 ? (
        <Text style={card.profile.noRegularMeds ? PDF_STYLES.bold : undefined}>
          {card.profile.noRegularMeds ? "No regular medications" : "No medications recorded"}
        </Text>
      ) : (
        <View>
          <View style={PDF_STYLES.row} wrap={false}>
            {MED_COLUMNS.map(([label, width]) => (
              <Text key={label} style={[PDF_STYLES.cell, PDF_STYLES.bold, { width }]}>
                {label}
              </Text>
            ))}
          </View>
          {meds.map((med) => (
            // One medication is never split across two pages.
            <View key={med.id} style={PDF_STYLES.row} wrap={false}>
              {[med.name, med.dose, med.schedule, med.purpose ?? ""].map((value, index) => (
                <Text
                  key={MED_COLUMNS[index][0]}
                  style={[
                    PDF_STYLES.cell,
                    { width: MED_COLUMNS[index][1] },
                    index === 0 ? PDF_STYLES.bold : {},
                  ]}
                >
                  {value}
                </Text>
              ))}
            </View>
          ))}
        </View>
      )}
    </Section>
  );
}

function Rest({ card }: { card: EmergencyCard }) {
  const { profile } = card;
  return (
    <>
      <Section title="Conditions" breakBefore>
        {card.conditions.length === 0 ? (
          <Text>No conditions recorded</Text>
        ) : (
          card.conditions.map((condition) => (
            <Text key={condition.id} style={PDF_STYLES.item}>
              • {condition.name}
            </Text>
          ))
        )}
      </Section>
      <Section title="Doctors">
        {card.doctors.length === 0 ? (
          <Text>No doctors recorded</Text>
        ) : (
          card.doctors.map((doctor, index) => (
            <View key={doctor.id} style={PDF_STYLES.item} wrap={false}>
              <Text style={PDF_STYLES.bold}>
                {[doctorName(doctor.name), index === 0 && "Primary doctor", doctor.specialty]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <Text>Office: {displayPhone(doctor.officePhone)}</Text>
              <Text>After hours: {displayPhone(doctor.afterHoursPhone) || NOT_RECORDED}</Text>
            </View>
          ))
        )}
      </Section>
      <Section title="Insurance">
        {card.insurance.length === 0 ? (
          <Text>{NOT_RECORDED}</Text>
        ) : (
          card.insurance.map((plan) => (
            <View key={plan.id} style={PDF_STYLES.item} wrap={false}>
              <Text style={PDF_STYLES.bold}>
                {plan.planName} ({INSURANCE_KINDS[plan.kind]})
              </Text>
              <Text>Member ID: {plan.memberId || NOT_RECORDED}</Text>
              <Text>Group: {plan.groupNumber || NOT_RECORDED}</Text>
            </View>
          ))
        )}
      </Section>
      <Section title="Pharmacy & Hospital">
        <Line
          label="Pharmacy"
          value={[profile.pharmacyName, displayPhone(profile.pharmacyPhone)]
            .filter(Boolean)
            .join(" · ")}
        />
        <Line label="Preferred hospital" value={profile.preferredHospital} />
      </Section>
      <Section title="Emergency contacts — call in order">
        {card.emergencyContacts.length === 0 ? (
          <Text>No emergency contacts recorded</Text>
        ) : (
          card.emergencyContacts.map((contact, index) => (
            <Text key={contact.id} style={PDF_STYLES.item}>
              <Text style={PDF_STYLES.bold}>
                {index + 1}. {contact.name}
              </Text>{" "}
              ({contact.relationship}) · {displayPhone(contact.phone)}
            </Text>
          ))
        )}
      </Section>
    </>
  );
}

export type CardPhoto = { data: Uint8Array; format: "jpg" | "png" };

/** The card as a printable PDF. Built only from the server's aggregate (Step 7), never client state. */
export function renderCardPdf(
  card: EmergencyCard,
  { timeZone, photo = null }: { timeZone: string; photo?: CardPhoto | null },
): Promise<Buffer> {
  const footer = footerText(card, timeZone);
  return renderPdf(
    <Document
      title={`Emergency card — ${card.profile.fullName}`}
      author="NextOfKin"
      language="en-US"
    >
      <Page size="LETTER" style={PDF_STYLES.page}>
        <View style={PDF_STYLES.footer} fixed>
          <Text>{footer}</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              `${card.profile.fullName} · Page ${pageNumber} of ${totalPages}`
            }
          />
        </View>
        <Text style={PDF_STYLES.title}>Emergency card</Text>
        <Identity card={card} photo={photo} />
        <Allergies card={card} />
        <Directives card={card} />
        <Medications card={card} />
        <Rest card={card} />
      </Page>
    </Document>,
  );
}
