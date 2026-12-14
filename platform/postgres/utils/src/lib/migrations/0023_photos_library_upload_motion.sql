ALTER TABLE "janktm_album"."uploads" ADD COLUMN "motion_file_name" text;--> statement-breakpoint
ALTER TABLE "janktm_album"."uploads" ADD COLUMN "motion_size_bytes" bigint;--> statement-breakpoint
ALTER TABLE "janktm_album"."uploads" ADD COLUMN "motion_checksum_crc64nvme" text;--> statement-breakpoint
ALTER TABLE "janktm_album"."uploads" ADD COLUMN "motion_incoming_key" text;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD COLUMN "motion_file_name" text;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD COLUMN "motion_size_bytes" bigint;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD COLUMN "motion_checksum_crc64nvme" text;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD COLUMN "motion_incoming_key" text;--> statement-breakpoint
ALTER TABLE "janktm_album"."uploads" ADD CONSTRAINT "uploads_motion_check" CHECK (num_nonnulls("janktm_album"."uploads"."motion_file_name", "janktm_album"."uploads"."motion_size_bytes", "janktm_album"."uploads"."motion_checksum_crc64nvme", "janktm_album"."uploads"."motion_incoming_key") IN (0, 4));--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD CONSTRAINT "uploads_motion_check" CHECK (num_nonnulls("memories"."uploads"."motion_file_name", "memories"."uploads"."motion_size_bytes", "memories"."uploads"."motion_checksum_crc64nvme", "memories"."uploads"."motion_incoming_key") IN (0, 4));