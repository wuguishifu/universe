CREATE TYPE "clipper"."proxy_source" AS ENUM('desktop', 'ffmpeg');--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "proxy_source" "clipper"."proxy_source";--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "proxy_version" integer;--> statement-breakpoint
ALTER TABLE "clipper"."clips" ADD COLUMN "proxy_duration_sec" double precision;