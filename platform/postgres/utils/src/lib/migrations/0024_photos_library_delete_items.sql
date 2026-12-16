ALTER TABLE "janktm_album"."item_backups" DROP CONSTRAINT "item_backups_item_id_items_id_fk";
--> statement-breakpoint
ALTER TABLE "memories"."item_backups" DROP CONSTRAINT "item_backups_item_id_items_id_fk";
--> statement-breakpoint
ALTER TABLE "janktm_album"."pending_deletes" ADD COLUMN "backup_item_id" uuid;--> statement-breakpoint
ALTER TABLE "memories"."pending_deletes" ADD COLUMN "backup_item_id" uuid;--> statement-breakpoint
CREATE INDEX "uploads_item_id_idx" ON "janktm_album"."uploads" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "uploads_duplicate_of_item_id_idx" ON "janktm_album"."uploads" USING btree ("duplicate_of_item_id");--> statement-breakpoint
CREATE INDEX "uploads_item_id_idx" ON "memories"."uploads" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "uploads_duplicate_of_item_id_idx" ON "memories"."uploads" USING btree ("duplicate_of_item_id");