ALTER TABLE "janktm_album"."items" ALTER COLUMN "album_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "memories"."items" ALTER COLUMN "album_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "items_checksum_size_idx" ON "janktm_album"."items" USING btree ("checksum_crc64nvme","original_size_bytes");--> statement-breakpoint
CREATE INDEX "items_checksum_size_idx" ON "memories"."items" USING btree ("checksum_crc64nvme","original_size_bytes");
--> statement-breakpoint
DROP TRIGGER "items_touch_album" ON "janktm_album"."items";
--> statement-breakpoint
DROP FUNCTION "janktm_album"."touch_album_of_item"();
--> statement-breakpoint
-- And whenever one of its items starts or stops being listed: becomes ready, or a ready one is
-- deleted. Before the delete, while album_items still has its albums. Reprocessing a ready item
-- doesn't count. Albums are locked in order, so two of these can't deadlock.
CREATE FUNCTION "janktm_album"."touch_albums_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  touched uuid[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.status = 'ready') IS NOT DISTINCT FROM (NEW.status = 'ready') THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status <> 'ready' THEN
    RETURN OLD;
  END IF;
  SELECT array_agg(album_id) INTO touched
  FROM "janktm_album"."album_items" WHERE item_id = OLD.id;
  PERFORM 1 FROM "janktm_album"."albums" WHERE id = ANY (touched) ORDER BY id FOR NO KEY UPDATE;
  UPDATE "janktm_album"."albums" SET updated_at = now() WHERE id = ANY (touched);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "items_touch_albums" BEFORE UPDATE OF status OR DELETE
ON "janktm_album"."items"
FOR EACH ROW EXECUTE FUNCTION "janktm_album"."touch_albums_of_item"();
--> statement-breakpoint
-- And when ready items are added to it or taken out. An item that's being deleted is gone by the
-- time its album_items rows go, so it isn't counted twice.
CREATE FUNCTION "janktm_album"."touch_albums_of_changed"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  touched uuid[];
BEGIN
  SELECT array_agg(DISTINCT c.album_id) INTO touched
  FROM changed c JOIN "janktm_album"."items" i ON i.id = c.item_id
  WHERE i.status = 'ready';
  PERFORM 1 FROM "janktm_album"."albums" WHERE id = ANY (touched) ORDER BY id FOR NO KEY UPDATE;
  UPDATE "janktm_album"."albums" SET updated_at = now() WHERE id = ANY (touched);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "album_items_added" AFTER INSERT ON "janktm_album"."album_items"
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION "janktm_album"."touch_albums_of_changed"();
--> statement-breakpoint
CREATE TRIGGER "album_items_removed" AFTER DELETE ON "janktm_album"."album_items"
REFERENCING OLD TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION "janktm_album"."touch_albums_of_changed"();
--> statement-breakpoint
-- Copies anything written to items.album_id into album_items. An item without one is left as it is.
CREATE OR REPLACE FUNCTION "janktm_album"."mirror_album_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.album_id IS NOT DISTINCT FROM OLD.album_id THEN
      RETURN NULL;
    END IF;
    DELETE FROM "janktm_album"."album_items"
    WHERE album_id = OLD.album_id AND item_id = OLD.id;
  END IF;
  IF NEW.album_id IS NOT NULL THEN
    INSERT INTO "janktm_album"."album_items" (album_id, item_id)
    VALUES (NEW.album_id, NEW.id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
DROP TRIGGER "items_touch_album" ON "memories"."items";
--> statement-breakpoint
DROP FUNCTION "memories"."touch_album_of_item"();
--> statement-breakpoint
-- And whenever one of its items starts or stops being listed: becomes ready, or a ready one is
-- deleted. Before the delete, while album_items still has its albums. Reprocessing a ready item
-- doesn't count. Albums are locked in order, so two of these can't deadlock.
CREATE FUNCTION "memories"."touch_albums_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  touched uuid[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.status = 'ready') IS NOT DISTINCT FROM (NEW.status = 'ready') THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status <> 'ready' THEN
    RETURN OLD;
  END IF;
  SELECT array_agg(album_id) INTO touched
  FROM "memories"."album_items" WHERE item_id = OLD.id;
  PERFORM 1 FROM "memories"."albums" WHERE id = ANY (touched) ORDER BY id FOR NO KEY UPDATE;
  UPDATE "memories"."albums" SET updated_at = now() WHERE id = ANY (touched);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "items_touch_albums" BEFORE UPDATE OF status OR DELETE
ON "memories"."items"
FOR EACH ROW EXECUTE FUNCTION "memories"."touch_albums_of_item"();
--> statement-breakpoint
-- And when ready items are added to it or taken out. An item that's being deleted is gone by the
-- time its album_items rows go, so it isn't counted twice.
CREATE FUNCTION "memories"."touch_albums_of_changed"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  touched uuid[];
BEGIN
  SELECT array_agg(DISTINCT c.album_id) INTO touched
  FROM changed c JOIN "memories"."items" i ON i.id = c.item_id
  WHERE i.status = 'ready';
  PERFORM 1 FROM "memories"."albums" WHERE id = ANY (touched) ORDER BY id FOR NO KEY UPDATE;
  UPDATE "memories"."albums" SET updated_at = now() WHERE id = ANY (touched);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "album_items_added" AFTER INSERT ON "memories"."album_items"
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION "memories"."touch_albums_of_changed"();
--> statement-breakpoint
CREATE TRIGGER "album_items_removed" AFTER DELETE ON "memories"."album_items"
REFERENCING OLD TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION "memories"."touch_albums_of_changed"();
--> statement-breakpoint
-- Copies anything written to items.album_id into album_items. An item without one is left as it is.
CREATE OR REPLACE FUNCTION "memories"."mirror_album_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.album_id IS NOT DISTINCT FROM OLD.album_id THEN
      RETURN NULL;
    END IF;
    DELETE FROM "memories"."album_items"
    WHERE album_id = OLD.album_id AND item_id = OLD.id;
  END IF;
  IF NEW.album_id IS NOT NULL THEN
    INSERT INTO "memories"."album_items" (album_id, item_id)
    VALUES (NEW.album_id, NEW.id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;
