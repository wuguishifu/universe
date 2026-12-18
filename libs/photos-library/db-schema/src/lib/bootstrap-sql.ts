const PG_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

/**
 * Generates the schema-scoped SQL function (`uuidv7()`) and triggers (`albums_touch`,
 * `items_touch_album`, `items_mirror_album`) that Drizzle cannot represent directly.
 *
 * Include the returned SQL in a new photos library schema's initial migration:
 * - Place `uuidv7Sql` right after `CREATE SCHEMA "<schema>";` (before `CREATE TABLE`).
 * - Place `triggersSql` after the `albums`, `items` and `album_items` tables are created.
 */
export function photosLibraryBootstrapSql(schemaName: string): {
  uuidv7Sql: string;
  triggersSql: string;
} {
  if (!PG_IDENTIFIER.test(schemaName)) {
    throw new Error(
      `Invalid Postgres schema name "${schemaName}": expected lowercase letters, digits, and underscores starting with a letter or underscore`,
    );
  }

  const uuidv7Sql = `-- A time-ordered UUID (version 7): the time in milliseconds, then random bits. Postgres 18 has
-- uuidv7() built in; this one also works on older servers.
CREATE FUNCTION "${schemaName}"."uuidv7"() RETURNS uuid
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
$$;`;

  const triggersSql = `-- An album's updated_at moves on with every edit to it, unless the edit sets it itself.
CREATE FUNCTION "${schemaName}"."touch_album"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "albums_touch" BEFORE UPDATE ON "${schemaName}"."albums"
FOR EACH ROW EXECUTE FUNCTION "${schemaName}"."touch_album"();
--> statement-breakpoint
-- And whenever one of its items starts or stops being listed: becomes ready, or a ready one is
-- deleted, unlisted or moved to another album. Reprocessing a ready item doesn't count.
CREATE FUNCTION "${schemaName}"."touch_album_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'ready' THEN
      UPDATE "${schemaName}"."albums" SET updated_at = now() WHERE id = NEW.album_id;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.status = 'ready' THEN
      UPDATE "${schemaName}"."albums" SET updated_at = now() WHERE id = OLD.album_id;
    END IF;
  ELSIF (OLD.status = 'ready') IS DISTINCT FROM (NEW.status = 'ready')
     OR (NEW.status = 'ready' AND NEW.album_id <> OLD.album_id) THEN
    UPDATE "${schemaName}"."albums" SET updated_at = now() WHERE id IN (OLD.album_id, NEW.album_id);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "items_touch_album" AFTER INSERT OR DELETE OR UPDATE OF status, album_id
ON "${schemaName}"."items"
FOR EACH ROW EXECUTE FUNCTION "${schemaName}"."touch_album_of_item"();
--> statement-breakpoint
-- Keeps album_items matching items.album_id, which the stores write. A deleted item's row goes by
-- its foreign key.
CREATE FUNCTION "${schemaName}"."mirror_album_of_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.album_id IS NOT DISTINCT FROM OLD.album_id THEN
      RETURN NULL;
    END IF;
    DELETE FROM "${schemaName}"."album_items"
    WHERE album_id = OLD.album_id AND item_id = OLD.id;
  END IF;
  INSERT INTO "${schemaName}"."album_items" (album_id, item_id)
  VALUES (NEW.album_id, NEW.id)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "items_mirror_album" AFTER INSERT OR UPDATE OF album_id
ON "${schemaName}"."items"
FOR EACH ROW EXECUTE FUNCTION "${schemaName}"."mirror_album_of_item"();`;

  return { uuidv7Sql, triggersSql };
}
