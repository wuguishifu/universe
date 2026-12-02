-- pgvector, for insights.message_embeddings. Needs a role that may create extensions.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE SCHEMA "insights";
--> statement-breakpoint
CREATE TABLE "insights"."authors" (
	"source" text NOT NULL,
	"container_id" text NOT NULL,
	"source_user_id" text NOT NULL,
	"username" text NOT NULL,
	"global_name" text,
	"nickname" text,
	"avatar" text,
	"is_bot" boolean DEFAULT false NOT NULL,
	"left_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "authors_source_container_id_source_user_id_pk" PRIMARY KEY("source","container_id","source_user_id")
);
--> statement-breakpoint
CREATE TABLE "insights"."conversations" (
	"source" text NOT NULL,
	"source_conversation_id" text NOT NULL,
	"container_id" text NOT NULL,
	"parent_conversation_id" text,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"backfill_before_id" text,
	"backfill_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_source_source_conversation_id_pk" PRIMARY KEY("source","source_conversation_id")
);
--> statement-breakpoint
CREATE TABLE "insights"."message_embeddings" (
	"message_id" bigint NOT NULL,
	"model" text NOT NULL,
	"input_hash" text NOT NULL,
	"embedding" halfvec(1024) NOT NULL,
	"tokens" integer NOT NULL,
	"truncated" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_embeddings_message_id_model_pk" PRIMARY KEY("message_id","model")
);
--> statement-breakpoint
CREATE TABLE "insights"."messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"source_message_id" text NOT NULL,
	"container_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"parent_conversation_id" text,
	"author_id" text NOT NULL,
	"author_name" text NOT NULL,
	"author_is_bot" boolean NOT NULL,
	"type" integer NOT NULL,
	"content" text NOT NULL,
	"reply_to_source_message_id" text,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"edited_at" timestamp with time zone,
	"raw" jsonb NOT NULL,
	"embed_text" text,
	"embed_text_hash" text,
	"normalizer_version" integer NOT NULL,
	"embed_queued_at" timestamp with time zone,
	"embed_queued_hash" text,
	"embed_failed_at" timestamp with time zone,
	"embed_failed_hash" text,
	"embed_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "insights"."message_embeddings" ADD CONSTRAINT "message_embeddings_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "insights"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_parent_idx" ON "insights"."conversations" USING btree ("source","parent_conversation_id");--> statement-breakpoint
CREATE INDEX "message_embeddings_embedding_idx" ON "insights"."message_embeddings" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "messages_source_message_idx" ON "insights"."messages" USING btree ("source","source_message_id");--> statement-breakpoint
CREATE INDEX "messages_conversation_created_at_idx" ON "insights"."messages" USING btree ("source","conversation_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_parent_conversation_idx" ON "insights"."messages" USING btree ("source","parent_conversation_id");--> statement-breakpoint
CREATE INDEX "messages_reply_to_idx" ON "insights"."messages" USING btree ("source","reply_to_source_message_id");--> statement-breakpoint
CREATE INDEX "messages_normalizer_version_idx" ON "insights"."messages" USING btree ("normalizer_version");