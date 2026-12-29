CREATE TABLE "memories"."collection_items" (
	"album_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"collection_id" uuid NOT NULL,
	CONSTRAINT "collection_items_album_id_item_id_pk" PRIMARY KEY("album_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "memories"."collections" (
	"id" uuid PRIMARY KEY DEFAULT memories.uuidv7() NOT NULL,
	"album_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collections_album_id_id_unique" UNIQUE("album_id","id")
);
--> statement-breakpoint
ALTER TABLE "memories"."collection_items" ADD CONSTRAINT "collection_items_album_item_fk" FOREIGN KEY ("album_id","item_id") REFERENCES "memories"."album_items"("album_id","item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."collection_items" ADD CONSTRAINT "collection_items_album_collection_fk" FOREIGN KEY ("album_id","collection_id") REFERENCES "memories"."collections"("album_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."collections" ADD CONSTRAINT "collections_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "memories"."albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "collection_items_collection_id_idx" ON "memories"."collection_items" USING btree ("collection_id");