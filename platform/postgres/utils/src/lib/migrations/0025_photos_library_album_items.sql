CREATE TABLE "janktm_album"."album_items" (
	"album_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "album_items_album_id_item_id_pk" PRIMARY KEY("album_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "memories"."album_items" (
	"album_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "album_items_album_id_item_id_pk" PRIMARY KEY("album_id","item_id")
);
--> statement-breakpoint
ALTER TABLE "janktm_album"."album_items" ADD CONSTRAINT "album_items_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "janktm_album"."albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "janktm_album"."album_items" ADD CONSTRAINT "album_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "janktm_album"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."album_items" ADD CONSTRAINT "album_items_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "memories"."albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories"."album_items" ADD CONSTRAINT "album_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "memories"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "album_items_item_id_idx" ON "janktm_album"."album_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "album_items_item_id_idx" ON "memories"."album_items" USING btree ("item_id");
--> statement-breakpoint
-- Keeps album_items matching items.album_id, which the stores write. A deleted item's row goes by
-- its foreign key.
CREATE FUNCTION "janktm_album"."mirror_album_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.album_id IS NOT DISTINCT FROM OLD.album_id THEN
      RETURN NULL;
    END IF;
    DELETE FROM "janktm_album"."album_items"
    WHERE album_id = OLD.album_id AND item_id = OLD.id;
  END IF;
  INSERT INTO "janktm_album"."album_items" (album_id, item_id)
  VALUES (NEW.album_id, NEW.id)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "items_mirror_album" AFTER INSERT OR UPDATE OF album_id
ON "janktm_album"."items"
FOR EACH ROW EXECUTE FUNCTION "janktm_album"."mirror_album_of_item"();
--> statement-breakpoint
-- Keeps album_items matching items.album_id, which the stores write. A deleted item's row goes by
-- its foreign key.
CREATE FUNCTION "memories"."mirror_album_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.album_id IS NOT DISTINCT FROM OLD.album_id THEN
      RETURN NULL;
    END IF;
    DELETE FROM "memories"."album_items"
    WHERE album_id = OLD.album_id AND item_id = OLD.id;
  END IF;
  INSERT INTO "memories"."album_items" (album_id, item_id)
  VALUES (NEW.album_id, NEW.id)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "items_mirror_album" AFTER INSERT OR UPDATE OF album_id
ON "memories"."items"
FOR EACH ROW EXECUTE FUNCTION "memories"."mirror_album_of_item"();
--> statement-breakpoint
-- The items there already. Creating the trigger locked out writes to items until this commits, so
-- none is missed.
INSERT INTO "janktm_album"."album_items" (album_id, item_id, added_at)
SELECT album_id, id, created_at FROM "janktm_album"."items"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "memories"."album_items" (album_id, item_id, added_at)
SELECT album_id, id, created_at FROM "memories"."items"
ON CONFLICT DO NOTHING;
