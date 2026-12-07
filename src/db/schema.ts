import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

// Spec §3 with the §8 and §9 additions. Soft delete exists only on parents.deleted_at; rows are
// removed for good only by the purge, where deleting a parent cascades to everything below it.

const id = () => uuid("id").primaryKey().defaultRandom();
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
const instant = (name: string) => timestamp(name, { withTimezone: true });
const flag = (name: string, start: boolean) => boolean(name).notNull().default(start);

const parentId = () =>
  uuid("parent_id")
    .notNull()
    .references(() => parents.id, { onDelete: "cascade" });
/** Who did something. Kept as "someone" if that account is later deleted. */
const actor = (name: string) => uuid(name).references(() => users.id, { onDelete: "set null" });
const document = (name: string) =>
  uuid(name).references((): AnyPgColumn => documents.id, { onDelete: "set null" });

export const dnrStatus = pgEnum("dnr_status", ["yes", "no", "unknown"]);
export const memberRole = pgEnum("member_role", ["viewer", "admin", "senior"]);
export const memberStatus = pgEnum("member_status", ["invited", "active", "declined", "removed"]);
export const allergySeverity = pgEnum("allergy_severity", [
  "severe",
  "moderate",
  "mild",
  "unknown",
]);
export const documentKind = pgEnum("document_kind", [
  "insurance",
  "advance_directive",
  "id",
  "other",
  "photo",
]);
export const checkinStatus = pgEnum("checkin_status", ["pending", "ok", "missed"]);
export const checkinMethod = pgEnum("checkin_method", ["link", "sms"]);
export const checkinResolution = pgEnum("checkin_resolution", [
  "reached_by_phone",
  "neighbor_checked",
  "false_alarm",
  // Step 13: the senior answered after the family was told; nobody closes these by hand.
  "checked_in_late",
]);
export const insuranceKind = pgEnum("insurance_kind", ["medicare", "medicaid", "private", "other"]);
export const alertChannel = pgEnum("alert_channel", ["push", "sms", "email"]);
/** "cancelled": a miss alert not yet sent when someone acknowledged (Step 13: the first ack stops the rest). */
export const alertStatus = pgEnum("alert_status", ["queued", "sent", "failed", "cancelled"]);
/** What a message is about: the miss itself, its resolution, or the all-clear after a late check-in. */
export const alertKind = pgEnum("alert_kind", ["miss", "resolution", "all_clear"]);
export const sessionKind = pgEnum("session_kind", ["user", "senior"]);
/** "day": the one-day link in that morning's check-in text (Step 11); it reaches check-in only. */
export const seniorDoor = pgEnum("senior_door", ["link", "otp", "day"]);
export const removalStatus = pgEnum("removal_status", ["pending", "done", "dismissed"]);

export const users = pgTable("users", {
  id: id(),
  /** Always trimmed and lower-cased before it gets here (src/lib/validation/email.ts). */
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  phone: text("phone"),
  ...timestamps(),
});

export const parents = pgTable("parents", {
  id: id(),
  fullName: text("full_name").notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }).notNull(),
  primaryLanguage: text("primary_language").notNull(),
  homeAddress: text("home_address"),
  bloodType: text("blood_type"),
  notes: text("notes"),
  photoDocumentId: document("photo_document_id"),
  /** Where check-in texts go. */
  phone: text("phone"),
  // §8.1
  pharmacyName: text("pharmacy_name"),
  pharmacyPhone: text("pharmacy_phone"),
  preferredHospital: text("preferred_hospital"),
  // §8.2. "unknown" is stated on the card, never treated as "no".
  dnrStatus: dnrStatus("dnr_status").notNull().default("unknown"),
  proxyName: text("proxy_name"),
  proxyPhone: text("proxy_phone"),
  // Check-in times follow the senior (Q7): the time zone last reported by their own device.
  // There is deliberately no time zone that a child can set.
  checkinTime: time("checkin_time"),
  graceMinutes: integer("grace_minutes").notNull().default(120),
  seniorTimezone: text("senior_timezone"),
  /**
   * Step 11: the time zone of the child's browser when the check-in was set up. Used only until the
   * senior's own device reports one, and every day it is used is written to the audit log.
   */
  setupTimezone: text("setup_timezone"),
  smsPromptEnabled: flag("sms_prompt_enabled", true),
  missAlertsEnabled: flag("miss_alerts_enabled", true),
  cardUpdatedAt: instant("card_updated_at"),
  cardUpdatedByUserId: actor("card_updated_by_user_id"),
  medsUpdatedAt: instant("meds_updated_at"),
  /** Said out loud on the card: "No regular medications". Not the same as nothing entered yet. */
  noRegularMeds: flag("no_regular_meds", false),
  /** The dashboard setup checklist was hidden on purpose. */
  checklistDismissedAt: instant("checklist_dismissed_at"),
  deletedAt: instant("deleted_at"),
  ...timestamps(),
});

export const circles = pgTable("circles", {
  id: id(),
  // UNIQUE: one parent per circle in v1.
  parentId: parentId().unique(),
  ...timestamps(),
});

/** Only `active` rows grant access. Everything else is a record of an invite or a past member. */
export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    circleId: uuid("circle_id")
      .notNull()
      .references(() => circles.id, { onDelete: "cascade" }),
    /** Empty for the senior, who has no account, and for invites nobody has accepted yet. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    status: memberStatus("status").notNull().default("invited"),
    relationship: text("relationship"),
    invitedName: text("invited_name"),
    inviteTokenHash: text("invite_token_hash").unique(),
    inviteExpiresAt: instant("invite_expires_at"),
    // Step 10: who sent the invite (S04 names them), and when it was accepted (consent).
    invitedByUserId: uuid("invited_by_user_id").references((): AnyPgColumn => users.id, {
      onDelete: "set null",
    }),
    consentAt: instant("consent_at"),
    /** The senior's personal check-in link. Clearing or replacing it revokes the link. */
    linkTokenHash: text("link_token_hash").unique(),
    ...timestamps(),
  },
  (t) => [
    unique().on(t.circleId, t.userId),
    index().on(t.userId),
    // Compared as text: a new enum value cannot be used in the same transaction that adds it.
    check(
      "memberships_senior_has_no_user",
      sql`${t.role}::text <> 'senior' or ${t.userId} is null`,
    ),
    check(
      "memberships_active_has_user",
      sql`${t.status}::text <> 'active' or ${t.role}::text = 'senior' or ${t.userId} is not null`,
    ),
  ],
);

export const conditions = pgTable(
  "conditions",
  { id: id(), parentId: parentId(), name: text("name").notNull(), ...timestamps() },
  (t) => [index().on(t.parentId)],
);

export const allergies = pgTable(
  "allergies",
  {
    id: id(),
    parentId: parentId(),
    allergen: text("allergen").notNull(),
    severity: allergySeverity("severity").notNull().default("unknown"),
    reaction: text("reaction"),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

/** Stopping a medication sets active = false. It is never deleted. */
export const medications = pgTable(
  "medications",
  {
    id: id(),
    parentId: parentId(),
    name: text("name").notNull(),
    dose: text("dose").notNull(),
    schedule: text("schedule").notNull(),
    purpose: text("purpose"),
    doctorId: uuid("doctor_id").references(() => doctors.id, { onDelete: "set null" }),
    // S10 (Step 8): optional times of day as "HH:MM", and a photo of the bottle.
    times: jsonb("times").$type<string[]>().notNull().default([]),
    bottleDocumentId: uuid("bottle_document_id").references((): AnyPgColumn => documents.id, {
      onDelete: "set null",
    }),
    active: flag("active", true),
    stoppedAt: instant("stopped_at"),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

export const doctors = pgTable(
  "doctors",
  {
    id: id(),
    parentId: parentId(),
    name: text("name").notNull(),
    officePhone: text("office_phone").notNull(),
    // §8.3
    afterHoursPhone: text("after_hours_phone"),
    specialty: text("specialty"),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

export const insurance = pgTable(
  "insurance",
  {
    id: id(),
    parentId: parentId(),
    kind: insuranceKind("kind").notNull().default("other"),
    planName: text("plan_name").notNull(),
    memberId: text("member_id"),
    groupNumber: text("group_number"),
    frontDocumentId: document("front_document_id"),
    backDocumentId: document("back_document_id"),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

export const emergencyContacts = pgTable(
  "emergency_contacts",
  {
    id: id(),
    parentId: parentId(),
    name: text("name").notNull(),
    relationship: text("relationship").notNull(),
    phone: text("phone").notNull(),
    callOrder: integer("call_order").notNull(),
    email: text("email"),
    /** S13: the master switch for telling this contact about a missed check-in. */
    notifyOnMiss: flag("notify_on_miss", false),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

export const documents = pgTable(
  "documents",
  {
    id: id(),
    parentId: parentId(),
    title: text("title").notNull(),
    kind: documentKind("kind").notNull(),
    storageKey: text("storage_key").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedByUserId: actor("uploaded_by_user_id"),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

/** One row per parent per day. The UNIQUE rule is what lets the sweep run twice without harm. */
export const checkins = pgTable(
  "checkins",
  {
    id: id(),
    parentId: parentId(),
    /** The senior's own calendar day. A string, so no time zone can shift it. */
    localDate: date("local_date", { mode: "string" }).notNull(),
    status: checkinStatus("status").notNull().default("pending"),
    dueAt: instant("due_at").notNull(),
    graceEndsAt: instant("grace_ends_at").notNull(),
    checkedInAt: instant("checked_in_at"),
    method: checkinMethod("method"),
    resolvedAt: instant("resolved_at"),
    resolvedByUserId: actor("resolved_by_user_id"),
    resolution: checkinResolution("resolution"),
    resolutionNote: text("resolution_note"),
    // Step 11. The zone the day was worked out in, and the morning text with its one-day link.
    timeZone: text("time_zone"),
    // Step 13: when the family was told, and who took it on first (that stops any later sends).
    escalatedAt: instant("escalated_at"),
    acknowledgedAt: instant("acknowledged_at"),
    acknowledgedByUserId: actor("acknowledged_by_user_id"),
    promptSentAt: instant("prompt_sent_at"),
    promptTokenHash: text("prompt_token_hash").unique(),
    promptLinkExpiresAt: instant("prompt_link_expires_at"),
    promptAttempts: integer("prompt_attempts").notNull().default(0),
    promptError: text("prompt_error"),
    ...timestamps(),
  },
  (t) => [unique().on(t.parentId, t.localDate)],
);

/**
 * Every send of a miss alert, to a member or to an emergency contact (D5). Neither recipient can be
 * deleted from under its log: only deleting the whole parent removes both together.
 */
export const alerts = pgTable(
  "alerts",
  {
    id: id(),
    checkinId: uuid("checkin_id")
      .notNull()
      .references(() => checkins.id, { onDelete: "cascade" }),
    // Step 13: the log keeps who was told even after a contact or account is deleted.
    membershipId: uuid("membership_id").references(() => memberships.id, { onDelete: "set null" }),
    emergencyContactId: uuid("emergency_contact_id").references(() => emergencyContacts.id, {
      onDelete: "set null",
    }),
    recipientName: text("recipient_name"),
    kind: alertKind("kind").notNull().default("miss"),
    channel: alertChannel("channel").notNull(),
    status: alertStatus("status").notNull().default("queued"),
    sentAt: instant("sent_at"),
    providerId: text("provider_id"),
    error: text("error"),
    ...timestamps(),
  },
  (t) => [
    index().on(t.checkinId),
    // One message of each kind, per person, per channel: re-running the sweep never sends twice.
    unique("alerts_once_per_member").on(t.checkinId, t.kind, t.channel, t.membershipId),
    unique("alerts_once_per_contact").on(t.checkinId, t.kind, t.channel, t.emergencyContactId),
    check(
      "alerts_one_recipient",
      sql`num_nonnulls(${t.membershipId}, ${t.emergencyContactId}) <= 1`,
    ),
  ],
);

/**
 * S13 (Step 11): who is told about a missed check-in, on which channel. One row per recipient and
 * channel; no row means the channel's default (on). Admins have push, text and email; emergency
 * contacts have text and email, and their own master switch (emergency_contacts.notify_on_miss).
 * Viewers are never alerted (decision 3), so they have no rows.
 */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: id(),
    membershipId: uuid("membership_id").references(() => memberships.id, { onDelete: "cascade" }),
    emergencyContactId: uuid("emergency_contact_id").references(() => emergencyContacts.id, {
      onDelete: "cascade",
    }),
    channel: alertChannel("channel").notNull(),
    enabled: boolean("enabled").notNull(),
    ...timestamps(),
  },
  (t) => [
    unique().on(t.membershipId, t.channel),
    unique().on(t.emergencyContactId, t.channel),
    index().on(t.emergencyContactId),
    check(
      "notification_preferences_one_recipient",
      sql`num_nonnulls(${t.membershipId}, ${t.emergencyContactId}) = 1`,
    ),
    check(
      "notification_preferences_no_contact_push",
      sql`${t.emergencyContactId} is null or ${t.channel} <> 'push'`,
    ),
  ],
);

export const shareLinks = pgTable(
  "share_links",
  {
    id: id(),
    parentId: parentId(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: instant("expires_at")
      .notNull()
      .default(sql`now() + interval '30 days'`),
    revokedAt: instant("revoked_at"),
    createdByUserId: actor("created_by_user_id"),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

/** parent_id is empty only for the one line that outlives a purge: that a profile was deleted. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    parentId: uuid("parent_id").references(() => parents.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    /** Empty when the card was opened through a public link. */
    actorUserId: actor("actor_user_id"),
    shareLinkId: uuid("share_link_id").references(() => shareLinks.id, { onDelete: "set null" }),
    details: jsonb("details").$type<Record<string, unknown>>(),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

/** Unused until phase 5. No billing code until the owner asks. */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    ...timestamps(),
  },
  (t) => [index().on(t.userId)],
);

/** §9 and Q3: the senior asks, an Admin acts. This row is the ask, and changes nothing by itself. */
export const removalRequests = pgTable(
  "removal_requests",
  {
    id: id(),
    parentId: parentId(),
    requestedByMembershipId: uuid("requested_by_membership_id")
      .notNull()
      .references(() => memberships.id),
    targetMembershipId: uuid("target_membership_id")
      .notNull()
      .references(() => memberships.id),
    status: removalStatus("status").notNull().default("pending"),
    resolvedAt: instant("resolved_at"),
    resolvedByUserId: actor("resolved_by_user_id"),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

export const magicLinkTokens = pgTable(
  "magic_link_tokens",
  {
    id: id(),
    /** Filled in when the link is used; asking for a link never looks the user up. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: instant("expires_at").notNull(),
    usedAt: instant("used_at"),
    ...timestamps(),
  },
  (t) => [index().on(t.email)],
);

/** A session is either a person with an account or a senior, never both: the database enforces it. */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    kind: sessionKind("kind").notNull().default("user"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id").references(() => memberships.id, { onDelete: "cascade" }),
    /** Which way the senior came in, and the hash of that exact link or phone number. */
    door: seniorDoor("door"),
    doorHash: text("door_hash"),
    expiresAt: instant("expires_at").notNull(),
    revokedAt: instant("revoked_at"),
    ...timestamps(),
  },
  (t) => [
    index().on(t.userId),
    index().on(t.membershipId),
    check(
      "sessions_one_kind",
      sql`(${t.kind} = 'user' and ${t.userId} is not null and num_nonnulls(${t.membershipId}, ${t.door}, ${t.doorHash}) = 0)
        or (${t.kind} = 'senior' and ${t.userId} is null and num_nonnulls(${t.membershipId}, ${t.door}, ${t.doorHash}) = 3)`,
    ),
  ],
);

/** Old personal links, so someone holding one is told whom to call instead of hitting a dead end. */
export const retiredSeniorLinks = pgTable(
  "retired_senior_links",
  {
    id: id(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    ...timestamps(),
  },
  (t) => [index().on(t.membershipId)],
);

/**
 * One row per phone number that was ever typed in, matched or not, so both behave the same. Holds
 * keyed hashes only: no phone number and no code.
 */
export const phoneOtps = pgTable(
  "phone_otps",
  {
    id: id(),
    phoneHash: text("phone_hash").notNull().unique(),
    /** Empty when the number matches nobody, so there is never a code to guess. */
    codeHash: text("code_hash"),
    expiresAt: instant("expires_at"),
    attempts: integer("attempts").notNull().default(0),
    lastAttemptAt: instant("last_attempt_at"),
    lockedUntil: instant("locked_until"),
    ...timestamps(),
  },
  (t) => [index().on(t.updatedAt)],
);

/**
 * Step 24: each text Twilio delivered that acted on a parent, by Twilio's own message id. Twilio's
 * signature has no time in it, so the same signed OK could be posted again on a later day; a known
 * id does nothing. The id alone, never the number or the text; gone with the parent.
 */
export const smsInbound = pgTable(
  "sms_inbound",
  {
    id: id(),
    messageSid: text("message_sid").notNull().unique(),
    parentId: uuid("parent_id")
      .notNull()
      .references(() => parents.id, { onDelete: "cascade" }),
    ...timestamps(),
  },
  (t) => [index().on(t.parentId)],
);

/** One row per counted request. Keys are keyed hashes, so no email or IP address is stored here. */
export const rateLimitEvents = pgTable(
  "rate_limit_events",
  { id: id(), keyHash: text("key_hash").notNull(), ...timestamps() },
  (t) => [index().on(t.keyHash, t.createdAt), index().on(t.createdAt)],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    ...timestamps(),
  },
  (t) => [index().on(t.userId)],
);
