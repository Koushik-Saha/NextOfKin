CREATE TYPE "public"."insurance_kind" AS ENUM('medicare', 'medicaid', 'private', 'other');--> statement-breakpoint
ALTER TABLE "insurance" ADD COLUMN "kind" "insurance_kind" DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "insurance" ADD COLUMN "group_number" text;--> statement-breakpoint
ALTER TABLE "parents" ADD COLUMN "no_regular_meds" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "parents" ADD COLUMN "checklist_dismissed_at" timestamp with time zone;