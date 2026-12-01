import { index, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

// PROVISIONAL: users, parents, circles and memberships hold only the fields sign-in needs, all of
// them named in the task briefs. The full Spec §3 tables are a separate task. Extend these, and do
// not migrate a real database until that task is done.

const id = () => uuid("id").primaryKey().defaultRandom();
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: id(),
  /** Always trimmed and lower-cased before it gets here (src/lib/validation/email.ts). */
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  ...timestamps(),
});

export const parents = pgTable("parents", {
  id: id(),
  deletedAt: instant("deleted_at"),
  ...timestamps(),
});

export const circles = pgTable("circles", {
  id: id(),
  // UNIQUE: one parent per circle in v1.
  parentId: uuid("parent_id")
    .notNull()
    .unique()
    .references(() => parents.id, { onDelete: "cascade" }),
  ...timestamps(),
});

/** Only the roles named so far. Adding a value later is a safe migration. */
export const memberRole = pgEnum("member_role", ["viewer", "admin"]);

export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    circleId: uuid("circle_id")
      .notNull()
      .references(() => circles.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    ...timestamps(),
  },
  (t) => [unique().on(t.circleId, t.userId), index().on(t.userId)],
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

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: instant("expires_at").notNull(),
    revokedAt: instant("revoked_at"),
    ...timestamps(),
  },
  (t) => [index().on(t.userId)],
);

/** One row per counted request. Keys are keyed hashes, so no email or IP address is stored here. */
export const rateLimitEvents = pgTable(
  "rate_limit_events",
  { id: id(), keyHash: text("key_hash").notNull(), ...timestamps() },
  (t) => [index().on(t.keyHash, t.createdAt), index().on(t.createdAt)],
);
