ALTER TABLE "medications" ADD COLUMN "times" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "medications" ADD COLUMN "bottle_document_id" uuid;--> statement-breakpoint
ALTER TABLE "medications" ADD CONSTRAINT "medications_bottle_document_id_documents_id_fk" FOREIGN KEY ("bottle_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;