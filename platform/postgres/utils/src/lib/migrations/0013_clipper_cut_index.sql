CREATE TABLE "clipper"."cut_embeddings" (
	"cut_id" uuid NOT NULL,
	"model" text NOT NULL,
	"input_hash" text NOT NULL,
	"embedding" halfvec(1024) NOT NULL,
	"tokens" integer NOT NULL,
	"truncated" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cut_embeddings_cut_id_model_pk" PRIMARY KEY("cut_id","model")
);
--> statement-breakpoint
CREATE TABLE "clipper"."cut_transcripts" (
	"cut_id" uuid PRIMARY KEY NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"error" text,
	"version" integer,
	"model" text,
	"language" text,
	"text" text,
	"segments" jsonb,
	"words" jsonb,
	"transcribed_at" timestamp with time zone,
	"embed_attempt" integer DEFAULT 0 NOT NULL,
	"embed_queued_at" timestamp with time zone,
	"embed_queued_hash" text,
	"embed_failed_at" timestamp with time zone,
	"embed_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clipper"."cut_embeddings" ADD CONSTRAINT "cut_embeddings_cut_id_cuts_id_fk" FOREIGN KEY ("cut_id") REFERENCES "clipper"."cuts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."cut_transcripts" ADD CONSTRAINT "cut_transcripts_cut_id_cuts_id_fk" FOREIGN KEY ("cut_id") REFERENCES "clipper"."cuts"("id") ON DELETE no action ON UPDATE no action;