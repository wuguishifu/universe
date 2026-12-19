CREATE TYPE "memories"."thread_item_role" AS ENUM('screenshot', 'context');--> statement-breakpoint
CREATE TABLE "memories"."thread_items" (
	"thread_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"role" "memories"."thread_item_role" NOT NULL,
	"position" integer NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thread_items_thread_id_item_id_pk" PRIMARY KEY("thread_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "memories"."threads" (
	"id" uuid PRIMARY KEY DEFAULT memories.uuidv7() NOT NULL,
	"owner_id" text NOT NULL,
	"title" text,
	"note" text DEFAULT '' NOT NULL,
	"people" text[] DEFAULT '{}' NOT NULL,
	"happened_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "memories"."thread_items" ADD CONSTRAINT "thread_items_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "memories"."threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."thread_items" ADD CONSTRAINT "thread_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "memories"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thread_items_item_id_idx" ON "memories"."thread_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "threads_owner_id_idx" ON "memories"."threads" USING btree ("owner_id");