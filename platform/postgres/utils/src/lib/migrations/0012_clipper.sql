CREATE SCHEMA "clipper";
--> statement-breakpoint
-- A time-ordered UUID (version 7): the time in milliseconds, then random bits. Postgres 18 has
-- uuidv7() built in; this one also works on older servers.
CREATE FUNCTION "clipper"."uuidv7"() RETURNS uuid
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
CREATE TYPE "clipper"."category" AS ENUM('funny', 'clutch', 'skill', 'fail', 'chaos', 'other');--> statement-breakpoint
CREATE TYPE "clipper"."clip_job_state" AS ENUM('queued', 'processing', 'done', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "clipper"."outcome" AS ENUM('found', 'not_found');--> statement-breakpoint
CREATE TYPE "clipper"."pipeline_stage" AS ENUM('proxying', 'analyzing', 'cutting', 'ready', 'nothing_found', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "clipper"."run_source" AS ENUM('manual', 'auto');--> statement-breakpoint
CREATE TYPE "clipper"."visibility" AS ENUM('private', 'public');--> statement-breakpoint
CREATE TABLE "clipper"."clip_job_attempts" (
	"id" uuid PRIMARY KEY DEFAULT clipper.uuidv7() NOT NULL,
	"clip_job_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"audio_input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"thinking_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(14, 8) DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "clip_job_attempts_clip_job_id_attempt_unique" UNIQUE("clip_job_id","attempt")
);
--> statement-breakpoint
CREATE TABLE "clipper"."clip_jobs" (
	"id" uuid PRIMARY KEY DEFAULT clipper.uuidv7() NOT NULL,
	"run_id" uuid NOT NULL,
	"clip_id" uuid NOT NULL,
	"state" "clipper"."clip_job_state" DEFAULT 'queued' NOT NULL,
	"outcome" "clipper"."outcome",
	"not_found_reason" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clip_jobs_run_id_clip_id_unique" UNIQUE("run_id","clip_id")
);
--> statement-breakpoint
CREATE TABLE "clipper"."clips" (
	"id" uuid PRIMARY KEY DEFAULT clipper.uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"duration_sec" double precision NOT NULL,
	"original_path" text NOT NULL,
	"game" text,
	"recorded_at" timestamp(3),
	"checksum_crc64nvme" text,
	"size_bytes" bigint,
	"raw_bucket" text,
	"raw_key" text,
	"raw_size_bytes" bigint,
	"proxy_bucket" text,
	"proxy_key" text,
	"upload_id" text,
	"upload_started_at" timestamp with time zone,
	"pipeline_clip_job_id" uuid,
	"pipeline_stage" "clipper"."pipeline_stage",
	"pipeline_failed_stage" "clipper"."pipeline_stage",
	"pipeline_error" text,
	"pipeline_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clips_user_id_checksum_size_unique" UNIQUE("user_id","checksum_crc64nvme","size_bytes")
);
--> statement-breakpoint
CREATE TABLE "clipper"."cuts" (
	"id" uuid PRIMARY KEY DEFAULT clipper.uuidv7() NOT NULL,
	"segment_id" uuid NOT NULL,
	"clip_id" uuid NOT NULL,
	"title" text NOT NULL,
	"video_bucket" text NOT NULL,
	"video_key" text NOT NULL,
	"thumbnail_bucket" text NOT NULL,
	"thumbnail_key" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"duration_sec" double precision,
	"width" integer,
	"height" integer,
	"embed_bucket" text,
	"embed_key" text,
	"embed_size_bytes" bigint,
	"embed_width" integer,
	"embed_height" integer,
	"visibility" "clipper"."visibility" NOT NULL,
	"visibility_version" integer DEFAULT 0 NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cuts_segment_id_unique" UNIQUE("segment_id")
);
--> statement-breakpoint
CREATE TABLE "clipper"."runs" (
	"id" uuid PRIMARY KEY DEFAULT clipper.uuidv7() NOT NULL,
	"label" text,
	"source" "clipper"."run_source" NOT NULL,
	"options" jsonb NOT NULL,
	"prompt_version" integer NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clipper"."segments" (
	"id" uuid PRIMARY KEY DEFAULT clipper.uuidv7() NOT NULL,
	"clip_job_id" uuid NOT NULL,
	"index" integer NOT NULL,
	"start_sec" double precision NOT NULL,
	"end_sec" double precision NOT NULL,
	"title" text NOT NULL,
	"category" "clipper"."category" NOT NULL,
	"confidence" double precision NOT NULL,
	"reasoning" text NOT NULL,
	CONSTRAINT "segments_clip_job_id_index_unique" UNIQUE("clip_job_id","index")
);
--> statement-breakpoint
CREATE TABLE "clipper"."settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"default_cut_visibility" "clipper"."visibility" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clipper"."clip_job_attempts" ADD CONSTRAINT "clip_job_attempts_clip_job_id_clip_jobs_id_fk" FOREIGN KEY ("clip_job_id") REFERENCES "clipper"."clip_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."clip_jobs" ADD CONSTRAINT "clip_jobs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "clipper"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."clip_jobs" ADD CONSTRAINT "clip_jobs_clip_id_clips_id_fk" FOREIGN KEY ("clip_id") REFERENCES "clipper"."clips"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD CONSTRAINT "clips_pipeline_clip_job_id_clip_jobs_id_fk" FOREIGN KEY ("pipeline_clip_job_id") REFERENCES "clipper"."clip_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."cuts" ADD CONSTRAINT "cuts_segment_id_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "clipper"."segments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."cuts" ADD CONSTRAINT "cuts_clip_id_clips_id_fk" FOREIGN KEY ("clip_id") REFERENCES "clipper"."clips"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper"."segments" ADD CONSTRAINT "segments_clip_job_id_clip_jobs_id_fk" FOREIGN KEY ("clip_job_id") REFERENCES "clipper"."clip_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clip_job_attempts_finished_at_idx" ON "clipper"."clip_job_attempts" USING btree ("finished_at");--> statement-breakpoint
CREATE INDEX "clip_jobs_run_id_state_idx" ON "clipper"."clip_jobs" USING btree ("run_id","state");--> statement-breakpoint
CREATE INDEX "clip_jobs_clip_id_idx" ON "clipper"."clip_jobs" USING btree ("clip_id");--> statement-breakpoint
CREATE INDEX "clip_jobs_state_started_at_idx" ON "clipper"."clip_jobs" USING btree ("state","started_at");--> statement-breakpoint
CREATE INDEX "clips_user_id_recorded_at_idx" ON "clipper"."clips" USING btree ("user_id","recorded_at");--> statement-breakpoint
CREATE INDEX "clips_user_id_created_at_idx" ON "clipper"."clips" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "cuts_clip_id_idx" ON "clipper"."cuts" USING btree ("clip_id");--> statement-breakpoint
CREATE INDEX "cuts_current_clip_id_idx" ON "clipper"."cuts" USING btree ("clip_id") WHERE "clipper"."cuts"."superseded_at" IS NULL;--> statement-breakpoint
CREATE INDEX "runs_source_created_at_idx" ON "clipper"."runs" USING btree ("source","created_at");