DROP INDEX "janktm_album"."items_checksum_size_idx";--> statement-breakpoint
DROP INDEX "memories"."items_checksum_size_idx";--> statement-breakpoint
ALTER TABLE "janktm_album"."items" ADD CONSTRAINT "items_checksum_size_uploaded_by_unique" UNIQUE("checksum_crc64nvme","original_size_bytes","uploaded_by");--> statement-breakpoint
ALTER TABLE "memories"."items" ADD CONSTRAINT "items_checksum_size_uploaded_by_unique" UNIQUE("checksum_crc64nvme","original_size_bytes","uploaded_by");