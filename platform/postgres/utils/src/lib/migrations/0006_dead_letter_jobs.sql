CREATE SCHEMA "queue";
--> statement-breakpoint
CREATE TABLE "queue"."dead_letter_jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"queue_prefix" text NOT NULL,
	"queue_name" text NOT NULL,
	"job_name" text NOT NULL,
	"job_id" text NOT NULL,
	"parent_key" text,
	"data" jsonb NOT NULL,
	"opts" jsonb NOT NULL,
	"failed_reason" text NOT NULL,
	"stacktrace" text[] DEFAULT '{}'::text[] NOT NULL,
	"attempts_made" integer NOT NULL,
	"source" text NOT NULL,
	"failed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolution" text
);
--> statement-breakpoint
CREATE INDEX "dead_letter_jobs_unresolved_idx" ON "queue"."dead_letter_jobs" USING btree ("queue_prefix","queue_name","failed_at") WHERE "queue"."dead_letter_jobs"."resolved_at" is null;