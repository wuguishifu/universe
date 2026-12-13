CREATE SCHEMA "memories";
--> statement-breakpoint
-- A time-ordered UUID (version 7): the time in milliseconds, then random bits. Postgres 18 has
-- uuidv7() built in; this one also works on older servers.
CREATE FUNCTION "memories"."uuidv7"() RETURNS uuid
LANGUAGE sql VOLATILE PARALLEL SAFE AS $$
  SELECT encode(
    set_bit(
      set_bit(
        overlay(
          uuid_send(gen_random_uuid())
          PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
          FROM 1 FOR 6
        ),
        52, 1
      ),
      53, 1
    ),
    'hex'
  )::uuid
$$;
--> statement-breakpoint
CREATE TYPE "memories"."album_role" AS ENUM('owner', 'member');--> statement-breakpoint
CREATE TYPE "memories"."backup_status" AS ENUM('queued', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "memories"."derivative_kind" AS ENUM('thumb', 'display', 'hover', 'preview');--> statement-breakpoint
CREATE TYPE "memories"."item_kind" AS ENUM('photo', 'video');--> statement-breakpoint
CREATE TYPE "memories"."item_status" AS ENUM('pending', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "memories"."job_state" AS ENUM('queued', 'failed');--> statement-breakpoint
CREATE TYPE "memories"."taken_at_source" AS ENUM('metadata', 'metadataLocal', 'mvhd', 'filename', 'folder', 'lastModified');--> statement-breakpoint
CREATE TYPE "memories"."upload_status" AS ENUM('uploading', 'uploaded', 'done', 'duplicate', 'failed', 'aborted');--> statement-breakpoint
CREATE TABLE "memories"."album_members" (
	"album_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" "memories"."album_role" NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "album_members_album_id_user_id_pk" PRIMARY KEY("album_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "memories"."albums" (
	"id" uuid PRIMARY KEY DEFAULT memories.uuidv7() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"cover_item_id" uuid,
	"happened_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "albums_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "memories"."derivatives" (
	"item_id" uuid NOT NULL,
	"kind" "memories"."derivative_kind" NOT NULL,
	"bucket" text NOT NULL,
	"key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	CONSTRAINT "derivatives_item_id_kind_pk" PRIMARY KEY("item_id","kind")
);
--> statement-breakpoint
CREATE TABLE "memories"."item_backups" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"status" "memories"."backup_status" NOT NULL,
	"queued_at" timestamp with time zone,
	"bucket" text,
	"key" text,
	"version_id" text,
	"checksum_crc64nvme" text,
	"size_bytes" bigint,
	"storage_class" text,
	"backed_up_at" timestamp with time zone,
	"error" text,
	"failed_at" timestamp with time zone,
	CONSTRAINT "item_backups_status_check" CHECK (CASE "memories"."item_backups"."status"
        WHEN 'queued' THEN "memories"."item_backups"."queued_at" IS NOT NULL
        WHEN 'done' THEN num_nonnulls("memories"."item_backups"."bucket", "memories"."item_backups"."key", "memories"."item_backups"."checksum_crc64nvme", "memories"."item_backups"."size_bytes", "memories"."item_backups"."storage_class", "memories"."item_backups"."backed_up_at") = 6
        WHEN 'failed' THEN "memories"."item_backups"."error" IS NOT NULL AND "memories"."item_backups"."failed_at" IS NOT NULL
      END)
);
--> statement-breakpoint
CREATE TABLE "memories"."item_embeddings" (
	"item_id" uuid NOT NULL,
	"model" text NOT NULL,
	"input_key" text NOT NULL,
	"embedding" halfvec(2048) NOT NULL,
	"tokens" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_embeddings_item_id_model_pk" PRIMARY KEY("item_id","model")
);
--> statement-breakpoint
CREATE TABLE "memories"."item_jobs" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"token" uuid NOT NULL,
	"state" "memories"."job_state" DEFAULT 'queued' NOT NULL,
	"derivatives" "memories"."derivative_kind"[] NOT NULL,
	"error" text,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_jobs_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "memories"."items" (
	"id" uuid PRIMARY KEY DEFAULT memories.uuidv7() NOT NULL,
	"album_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"kind" "memories"."item_kind" NOT NULL,
	"status" "memories"."item_status" DEFAULT 'pending' NOT NULL,
	"original_bucket" text NOT NULL,
	"original_key" text NOT NULL,
	"original_etag" text NOT NULL,
	"original_size_bytes" bigint NOT NULL,
	"checksum_crc64nvme" text NOT NULL,
	"motion_bucket" text,
	"motion_key" text,
	"motion_etag" text,
	"motion_size_bytes" bigint,
	"media_width" integer,
	"media_height" integer,
	"duration_ms" integer,
	"orientation" smallint,
	"rotation_deg" smallint,
	"hdr" boolean,
	"motion_hdr" boolean,
	"taken_at" timestamp with time zone NOT NULL,
	"taken_at_source" "memories"."taken_at_source" NOT NULL,
	"width" integer,
	"height" integer,
	"uploaded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "items_album_id_checksum_size_unique" UNIQUE("album_id","checksum_crc64nvme","original_size_bytes"),
	CONSTRAINT "items_motion_check" CHECK (num_nonnulls("memories"."items"."motion_bucket", "memories"."items"."motion_key", "memories"."items"."motion_etag", "memories"."items"."motion_size_bytes") IN (0, 4))
);
--> statement-breakpoint
CREATE TABLE "memories"."pending_deletes" (
	"bucket" text NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_deletes_bucket_key_pk" PRIMARY KEY("bucket","key")
);
--> statement-breakpoint
CREATE TABLE "memories"."uploads" (
	"id" uuid PRIMARY KEY DEFAULT memories.uuidv7() NOT NULL,
	"album_id" uuid NOT NULL,
	"uploader_id" text NOT NULL,
	"file_name" text NOT NULL,
	"kind" "memories"."item_kind" NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"last_modified" timestamp with time zone,
	"incoming_bucket" text NOT NULL,
	"incoming_key" text NOT NULL,
	"part_count" integer,
	"s3_upload_id" text,
	"status" "memories"."upload_status" DEFAULT 'uploading' NOT NULL,
	"item_id" uuid,
	"duplicate_of_item_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "memories"."album_members" ADD CONSTRAINT "album_members_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "memories"."albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."albums" ADD CONSTRAINT "albums_cover_item_id_items_id_fk" FOREIGN KEY ("cover_item_id") REFERENCES "memories"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."derivatives" ADD CONSTRAINT "derivatives_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "memories"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."item_backups" ADD CONSTRAINT "item_backups_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "memories"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."item_embeddings" ADD CONSTRAINT "item_embeddings_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "memories"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."item_jobs" ADD CONSTRAINT "item_jobs_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "memories"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."items" ADD CONSTRAINT "items_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "memories"."albums"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD CONSTRAINT "uploads_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "memories"."albums"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD CONSTRAINT "uploads_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "memories"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD CONSTRAINT "uploads_duplicate_of_item_id_items_id_fk" FOREIGN KEY ("duplicate_of_item_id") REFERENCES "memories"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "album_members_user_id_idx" ON "memories"."album_members" USING btree ("user_id","album_id");--> statement-breakpoint
CREATE INDEX "item_backups_unfinished_idx" ON "memories"."item_backups" USING btree ("status","queued_at") WHERE "memories"."item_backups"."status" <> 'done';--> statement-breakpoint
CREATE INDEX "item_embeddings_embedding_idx" ON "memories"."item_embeddings" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE INDEX "items_ready_album_id_taken_at_idx" ON "memories"."items" USING btree ("album_id","taken_at","id") WHERE "memories"."items"."status" = 'ready';--> statement-breakpoint
CREATE INDEX "uploads_status_created_at_idx" ON "memories"."uploads" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "uploads_uploader_id_status_idx" ON "memories"."uploads" USING btree ("uploader_id","status");
--> statement-breakpoint
-- An album's updated_at moves on with every edit to it, unless the edit sets it itself.
CREATE FUNCTION "memories"."touch_album"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "albums_touch" BEFORE UPDATE ON "memories"."albums"
FOR EACH ROW EXECUTE FUNCTION "memories"."touch_album"();
--> statement-breakpoint
-- And whenever one of its items starts or stops being listed: becomes ready, or a ready one is
-- deleted, unlisted or moved to another album. Reprocessing a ready item doesn't count.
CREATE FUNCTION "memories"."touch_album_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'ready' THEN
      UPDATE "memories"."albums" SET updated_at = now() WHERE id = NEW.album_id;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.status = 'ready' THEN
      UPDATE "memories"."albums" SET updated_at = now() WHERE id = OLD.album_id;
    END IF;
  ELSIF (OLD.status = 'ready') IS DISTINCT FROM (NEW.status = 'ready')
     OR (NEW.status = 'ready' AND NEW.album_id <> OLD.album_id) THEN
    UPDATE "memories"."albums" SET updated_at = now() WHERE id IN (OLD.album_id, NEW.album_id);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "items_touch_album" AFTER INSERT OR DELETE OR UPDATE OF status, album_id
ON "memories"."items"
FOR EACH ROW EXECUTE FUNCTION "memories"."touch_album_of_item"();
