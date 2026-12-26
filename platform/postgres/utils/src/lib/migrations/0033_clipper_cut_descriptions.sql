CREATE TABLE "clipper"."cut_description_charges" (
	"id" uuid PRIMARY KEY DEFAULT clipper.uuidv7() NOT NULL,
	"cut_id" uuid NOT NULL,
	"cost_usd" numeric(14, 8) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clipper"."cut_descriptions" (
	"cut_id" uuid PRIMARY KEY NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"error" text,
	"version" integer,
	"model" text,
	"text" text,
	"described_at" timestamp with time zone,
	"embed_attempt" integer DEFAULT 0 NOT NULL,
	"embed_queued_at" timestamp with time zone,
	"embed_failed_at" timestamp with time zone,
	"embed_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clipper"."cut_embeddings" (
	"cut_id" uuid NOT NULL,
	"model" text NOT NULL,
	"input_hash" text NOT NULL,
	"embedding" halfvec(1024) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cut_embeddings_cut_id_model_pk" PRIMARY KEY("cut_id","model")
);
--> statement-breakpoint
ALTER TABLE "clipper"."cut_descriptions" ADD CONSTRAINT "cut_descriptions_cut_id_cuts_id_fk" FOREIGN KEY ("cut_id") REFERENCES "clipper"."cuts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."cut_embeddings" ADD CONSTRAINT "cut_embeddings_cut_id_cuts_id_fk" FOREIGN KEY ("cut_id") REFERENCES "clipper"."cuts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cut_description_charges_created_at_idx" ON "clipper"."cut_description_charges" USING btree ("created_at");