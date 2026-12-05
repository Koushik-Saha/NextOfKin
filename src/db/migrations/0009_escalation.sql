CREATE TYPE "public"."alert_kind" AS ENUM('miss', 'resolution', 'all_clear');--> statement-breakpoint
ALTER TYPE "public"."alert_status" ADD VALUE 'cancelled';--> statement-breakpoint
ALTER TYPE "public"."checkin_resolution" ADD VALUE 'checked_in_late';--> statement-breakpoint
ALTER TABLE "alerts" DROP CONSTRAINT "alerts_one_recipient";--> statement-breakpoint
ALTER TABLE "alerts" DROP CONSTRAINT "alerts_membership_id_memberships_id_fk";
--> statement-breakpoint
ALTER TABLE "alerts" DROP CONSTRAINT "alerts_emergency_contact_id_emergency_contacts_id_fk";
--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "recipient_name" text;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "kind" "alert_kind" DEFAULT 'miss' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "escalated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "acknowledged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "acknowledged_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_emergency_contact_id_emergency_contacts_id_fk" FOREIGN KEY ("emergency_contact_id") REFERENCES "public"."emergency_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_acknowledged_by_user_id_users_id_fk" FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_once_per_member" UNIQUE("checkin_id","kind","channel","membership_id");--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_once_per_contact" UNIQUE("checkin_id","kind","channel","emergency_contact_id");--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_one_recipient" CHECK (num_nonnulls("alerts"."membership_id", "alerts"."emergency_contact_id") <= 1);