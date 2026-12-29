CREATE TABLE "memories"."collection_uploads" (
	"upload_id" uuid PRIMARY KEY NOT NULL,
	"collection_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "memories"."collection_uploads" ADD CONSTRAINT "collection_uploads_upload_id_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "memories"."uploads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."collection_uploads" ADD CONSTRAINT "collection_uploads_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "memories"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "collection_uploads_collection_id_idx" ON "memories"."collection_uploads" USING btree ("collection_id");