ALTER TYPE "public"."senior_door" ADD VALUE 'day';--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"membership_id" uuid,
	"emergency_contact_id" uuid,
	"channel" "alert_channel" NOT NULL,
	"enabled" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_membership_id_channel_unique" UNIQUE("membership_id","channel"),
	CONSTRAINT "notification_preferences_emergency_contact_id_channel_unique" UNIQUE("emergency_contact_id","channel"),
	CONSTRAINT "notification_preferences_one_recipient" CHECK (num_nonnulls("notification_preferences"."membership_id", "notification_preferences"."emergency_contact_id") = 1),
	CONSTRAINT "notification_preferences_no_contact_push" CHECK ("notification_preferences"."emergency_contact_id" is null or "notification_preferences"."channel" <> 'push')
);
--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "prompt_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "prompt_token_hash" text;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "prompt_link_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "prompt_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "prompt_error" text;--> statement-breakpoint
ALTER TABLE "emergency_contacts" ADD COLUMN "notify_on_miss" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "parents" ADD COLUMN "setup_timezone" text;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_emergency_contact_id_emergency_contacts_id_fk" FOREIGN KEY ("emergency_contact_id") REFERENCES "public"."emergency_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_preferences_emergency_contact_id_index" ON "notification_preferences" USING btree ("emergency_contact_id");--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_prompt_token_hash_unique" UNIQUE("prompt_token_hash");--> statement-breakpoint
-- Each contact who was set to be told about a missed check-in keeps that, as the new master switch.
UPDATE "emergency_contacts" SET "notify_on_miss" = ("notify_sms" OR "notify_email");