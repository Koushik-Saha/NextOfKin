ALTER TABLE "phone_otps" DROP CONSTRAINT "phone_otps_membership_id_memberships_id_fk";
--> statement-breakpoint
DROP INDEX "phone_otps_membership_id_index";--> statement-breakpoint
ALTER TABLE "phone_otps" DROP COLUMN "membership_id";