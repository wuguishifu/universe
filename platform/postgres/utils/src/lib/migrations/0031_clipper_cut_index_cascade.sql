ALTER TABLE "clipper"."cut_embeddings" DROP CONSTRAINT "cut_embeddings_cut_id_cuts_id_fk";
--> statement-breakpoint
ALTER TABLE "clipper"."cut_transcripts" DROP CONSTRAINT "cut_transcripts_cut_id_cuts_id_fk";
--> statement-breakpoint
ALTER TABLE "clipper"."cut_embeddings" ADD CONSTRAINT "cut_embeddings_cut_id_cuts_id_fk" FOREIGN KEY ("cut_id") REFERENCES "clipper"."cuts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."cut_transcripts" ADD CONSTRAINT "cut_transcripts_cut_id_cuts_id_fk" FOREIGN KEY ("cut_id") REFERENCES "clipper"."cuts"("id") ON DELETE cascade ON UPDATE no action;