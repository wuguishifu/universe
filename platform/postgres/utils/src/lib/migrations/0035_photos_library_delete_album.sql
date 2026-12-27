ALTER TABLE "janktm_album"."items" DROP CONSTRAINT "items_album_id_albums_id_fk";
--> statement-breakpoint
ALTER TABLE "janktm_album"."uploads" DROP CONSTRAINT "uploads_album_id_albums_id_fk";
--> statement-breakpoint
ALTER TABLE "memories"."items" DROP CONSTRAINT "items_album_id_albums_id_fk";
--> statement-breakpoint
ALTER TABLE "memories"."uploads" DROP CONSTRAINT "uploads_album_id_albums_id_fk";
--> statement-breakpoint
ALTER TABLE "janktm_album"."items" ADD CONSTRAINT "items_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "janktm_album"."albums"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "janktm_album"."uploads" ADD CONSTRAINT "uploads_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "janktm_album"."albums"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."items" ADD CONSTRAINT "items_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "memories"."albums"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."uploads" ADD CONSTRAINT "uploads_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "memories"."albums"("id") ON DELETE set null ON UPDATE no action;