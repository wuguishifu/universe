CREATE TABLE "insights"."image_embeddings" (
	"image_id" bigint NOT NULL,
	"model" text NOT NULL,
	"input_hash" text NOT NULL,
	"embedding" halfvec(2048) NOT NULL,
	"tokens" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "image_embeddings_image_id_model_pk" PRIMARY KEY("image_id","model")
);
--> statement-breakpoint
CREATE TABLE "insights"."images" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"message_id" bigint NOT NULL,
	"source_image_id" text NOT NULL,
	"kind" text NOT NULL,
	"source_url" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"content_type" text,
	"object_key" text NOT NULL,
	"master_sha256" text,
	"copied_at" timestamp with time zone,
	"copy_queued_at" timestamp with time zone,
	"copy_failed_at" timestamp with time zone,
	"copy_error" text,
	"embed_queued_at" timestamp with time zone,
	"embed_queued_hash" text,
	"embed_failed_at" timestamp with time zone,
	"embed_failed_hash" text,
	"embed_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "insights"."messages" ADD COLUMN "image_extractor_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "insights"."image_embeddings" ADD CONSTRAINT "image_embeddings_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "insights"."images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights"."images" ADD CONSTRAINT "images_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "insights"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "image_embeddings_embedding_idx" ON "insights"."image_embeddings" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "images_message_source_image_idx" ON "insights"."images" USING btree ("message_id","source_image_id");--> statement-breakpoint
CREATE INDEX "images_uncopied_idx" ON "insights"."images" USING btree ("id") WHERE "insights"."images"."copied_at" is null and "insights"."images"."copy_failed_at" is null;--> statement-breakpoint
CREATE INDEX "messages_image_extractor_version_idx" ON "insights"."messages" USING btree ("image_extractor_version");