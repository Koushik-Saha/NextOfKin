import type { ParentView } from "@/server/parents";

/** What the wizard steps receive from the server: the parent as the API returns it. */
export type WizardParent = Pick<
  ParentView,
  | "id"
  | "fullName"
  | "dateOfBirth"
  | "primaryLanguage"
  | "homeAddress"
  | "bloodType"
  | "notes"
  | "photoUrl"
  | "dnrStatus"
  | "proxyName"
  | "proxyPhone"
  | "pharmacyName"
  | "pharmacyPhone"
  | "preferredHospital"
  | "conditions"
  | "allergies"
  | "medications"
  | "noRegularMeds"
  | "emergencyContacts"
  | "doctors"
  | "insurance"
  | "phone"
  | "checkinTime"
  | "graceMinutes"
  | "family"
>;

export const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? fullName;

/** The senior's link is shown in this browser tab only, and only until setup is finished. */
export const seniorLinkKey = (parentId: string) => `nextofkin:senior-link:${parentId}`;

/** Lists come back from the server with "0.name"; the form keys them "conditions.0.name". */
export function prefixFields(
  prefix: string,
  fields: Record<string, string> = {},
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [`${prefix}.${key}`, value]),
  );
}

/** US numbers as people write them; anything else as stored. */
export function displayPhone(phone: string | null): string {
  if (!phone) return "";
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return us ? `(${us[1]}) ${us[2]}-${us[3]}` : phone;
}
