CREATE TYPE "public"."senior_door" AS ENUM('link', 'otp');--> statement-breakpoint
CREATE TYPE "public"."session_kind" AS ENUM('user', 'senior');--> statement-breakpoint
CREATE TABLE "phone_otps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone_hash" text NOT NULL,
	"membership_id" uuid,
	"code_hash" text,
	"expires_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "phone_otps_phone_hash_unique" UNIQUE("phone_hash")
);
--> statement-breakpoint
CREATE TABLE "retired_senior_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"membership_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retired_senior_links_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "kind" "session_kind" DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "membership_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "door" "senior_door";--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "door_hash" text;--> statement-breakpoint
ALTER TABLE "phone_otps" ADD CONSTRAINT "phone_otps_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retired_senior_links" ADD CONSTRAINT "retired_senior_links_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "phone_otps_membership_id_index" ON "phone_otps" USING btree ("membership_id");--> statement-breakpoint
CREATE INDEX "phone_otps_updated_at_index" ON "phone_otps" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "retired_senior_links_membership_id_index" ON "retired_senior_links" USING btree ("membership_id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_membership_id_index" ON "sessions" USING btree ("membership_id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_one_kind" CHECK (("sessions"."kind" = 'user' and "sessions"."user_id" is not null and num_nonnulls("sessions"."membership_id", "sessions"."door", "sessions"."door_hash") = 0)
        or ("sessions"."kind" = 'senior' and "sessions"."user_id" is null and num_nonnulls("sessions"."membership_id", "sessions"."door", "sessions"."door_hash") = 3));