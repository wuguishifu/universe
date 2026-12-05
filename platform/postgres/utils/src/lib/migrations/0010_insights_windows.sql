CREATE TABLE "insights"."window_embeddings" (
	"window_id" bigint NOT NULL,
	"model" text NOT NULL,
	"input_hash" text NOT NULL,
	"embedding" halfvec(1024) NOT NULL,
	"tokens" integer NOT NULL,
	"truncated" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "window_embeddings_window_id_model_pk" PRIMARY KEY("window_id","model")
);
--> statement-breakpoint
CREATE TABLE "insights"."windows" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"conversation_id" text NOT NULL,
	"parent_conversation_id" text,
	"first_message_id" bigint NOT NULL,
	"last_message_id" bigint NOT NULL,
	"first_created_at" timestamp with time zone NOT NULL,
	"last_created_at" timestamp with time zone NOT NULL,
	"message_count" integer NOT NULL,
	"complete" boolean NOT NULL,
	"embed_text" text NOT NULL,
	"embed_text_hash" text NOT NULL,
	"windower_version" integer NOT NULL,
	"embed_queued_at" timestamp with time zone,
	"embed_queued_hash" text,
	"embed_failed_at" timestamp with time zone,
	"embed_failed_hash" text,
	"embed_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "insights"."conversations" ADD COLUMN "windows_dirty_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "insights"."conversations" ADD COLUMN "windows_dirty_seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "insights"."window_embeddings" ADD CONSTRAINT "window_embeddings_window_id_windows_id_fk" FOREIGN KEY ("window_id") REFERENCES "insights"."windows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights"."windows" ADD CONSTRAINT "windows_first_message_id_messages_id_fk" FOREIGN KEY ("first_message_id") REFERENCES "insights"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights"."windows" ADD CONSTRAINT "windows_last_message_id_messages_id_fk" FOREIGN KEY ("last_message_id") REFERENCES "insights"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "window_embeddings_embedding_idx" ON "insights"."window_embeddings" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "windows_first_message_idx" ON "insights"."windows" USING btree ("first_message_id");--> statement-breakpoint
CREATE INDEX "windows_last_message_idx" ON "insights"."windows" USING btree ("last_message_id");--> statement-breakpoint
CREATE INDEX "windows_conversation_last_created_at_idx" ON "insights"."windows" USING btree ("source","conversation_id","last_created_at");--> statement-breakpoint
CREATE INDEX "windows_parent_conversation_idx" ON "insights"."windows" USING btree ("source","parent_conversation_id");--> statement-breakpoint
-- Everything already stored gets windowed: from the Discord epoch, which is before any message.
UPDATE "insights"."conversations" SET "windows_dirty_from" = '2015-01-01T00:00:00Z', "windows_dirty_seq" = 1;
