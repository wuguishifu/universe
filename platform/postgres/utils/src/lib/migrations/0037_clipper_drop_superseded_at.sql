DROP INDEX "clipper"."cuts_current_clip_id_idx";--> statement-breakpoint
ALTER TABLE "clipper"."cuts" DROP COLUMN "superseded_at";