ALTER TABLE "janktm_album"."uploads" ALTER COLUMN "album_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ALTER COLUMN "album_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "items_ready_uploaded_by_taken_at_idx" ON "janktm_album"."items" USING btree ("uploaded_by","taken_at","id") WHERE "janktm_album"."items"."status" = 'ready';--> statement-breakpoint
CREATE INDEX "items_ready_uploaded_by_taken_at_idx" ON "memories"."items" USING btree ("uploaded_by","taken_at","id") WHERE "memories"."items"."status" = 'ready';