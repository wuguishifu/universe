ALTER TYPE "janktm_album"."taken_at_source" ADD VALUE 'sidecar' BEFORE 'metadata';--> statement-breakpoint
ALTER TYPE "memories"."taken_at_source" ADD VALUE 'sidecar' BEFORE 'metadata';--> statement-breakpoint
ALTER TABLE "janktm_album"."uploads" ADD COLUMN "sidecar_taken_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD COLUMN "sidecar_taken_at" timestamp with time zone;