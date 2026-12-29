CREATE TYPE "clipper"."kept_by" AS ENUM('editor', 'owner', 'edit', 'auto');--> statement-breakpoint
CREATE TABLE "clipper"."cut_backups" (
	"cut_id" uuid PRIMARY KEY NOT NULL,
	"bucket" text NOT NULL,
	"key" text NOT NULL,
	"attempt" integer NOT NULL,
	"queued_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"error" text,
	"backed_up_at" timestamp with time zone,
	"size_bytes" bigint,
	"checksum_crc64nvme" text,
	"storage_class" text,
	"delete_requested_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clipper"."cuts" ADD COLUMN "kept_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clipper"."cuts" ADD COLUMN "kept_by" "clipper"."kept_by";