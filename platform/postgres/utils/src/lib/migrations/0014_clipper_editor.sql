ALTER TYPE "clipper"."run_source" ADD VALUE 'edit';--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "thumbnail_bucket" text;--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "thumbnail_key" text;--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "raw_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "edit_clip_job_id" uuid;--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD CONSTRAINT "clips_edit_clip_job_id_clip_jobs_id_fk" FOREIGN KEY ("edit_clip_job_id") REFERENCES "clipper"."clip_jobs"("id") ON DELETE no action ON UPDATE no action;