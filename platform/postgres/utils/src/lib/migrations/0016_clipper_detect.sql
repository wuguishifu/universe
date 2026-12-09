ALTER TYPE "clipper"."run_source" ADD VALUE 'detect';--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "detect_clip_job_id" uuid;--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD CONSTRAINT "clips_detect_clip_job_id_clip_jobs_id_fk" FOREIGN KEY ("detect_clip_job_id") REFERENCES "clipper"."clip_jobs"("id") ON DELETE no action ON UPDATE no action;