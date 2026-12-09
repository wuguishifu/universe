import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';

import { type CatalogTable, type ForeignKey } from './table-selection';

export type Catalog = {
  database: string;
  serverVersion: string;
  serverMajor: number;
  extensions: string[];
  tables: CatalogTable[];
  foreignKeys: ForeignKey[];
};

/** What the database holds now: its tables, the foreign keys between them, and its extensions. */
@Injectable()
export class CatalogService {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  public async read(): Promise<Catalog> {
    const [server] = await this.db.execute<{
      database: string;
      server_version: string;
      server_major: number;
    }>(sql`
      select current_database() as database,
             current_setting('server_version') as server_version,
             current_setting('server_version_num')::int / 10000 as server_major
    `);
    if (!server) throw new Error("Couldn't read the server's version");

    // Ordinary and partitioned tables, leaving out the system's and those an extension owns (which
    // pg_dump leaves to the extension's CREATE EXTENSION). Each partition comes with the root of
    // its tree, since it's backed up as the root is.
    const tables = await this.db.execute<{
      schema: string;
      table: string;
      estimated_rows: number;
      size_bytes: number;
      root_schema: string | null;
      root_table: string | null;
    }>(sql`
      select n.nspname as schema,
             c.relname as "table",
             c.reltuples::float8 as estimated_rows,
             pg_total_relation_size(c.oid)::float8 as size_bytes,
             rn.nspname as root_schema,
             rc.relname as root_table
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_class rc on c.relispartition and rc.oid = pg_partition_root(c.oid)
      left join pg_namespace rn on rn.oid = rc.relnamespace
      where c.relkind in ('r', 'p')
        and n.nspname not in ('pg_catalog', 'information_schema')
        and n.nspname !~ '^pg_(toast|temp)'
        and not exists (
          select 1 from pg_depend d
          where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
        )
      order by 1, 2
    `);

    const foreignKeys = await this.db.execute<ForeignKey>(sql`
      select con.conname as name,
             format('%s.%s', fn.nspname, fc.relname) as "from",
             format('%s.%s', tn.nspname, tc.relname) as "to"
      from pg_constraint con
      join pg_class fc on fc.oid = con.conrelid
      join pg_namespace fn on fn.oid = fc.relnamespace
      join pg_class tc on tc.oid = con.confrelid
      join pg_namespace tn on tn.oid = tc.relnamespace
      -- Leaves out the copies Postgres makes of a partitioned table's key on each partition.
      where con.contype = 'f' and con.conparentid = 0
      order by 2, 1
    `);

    const extensions = await this.db.execute<{ name: string }>(
      sql`select extname as name from pg_extension order by 1`,
    );

    return {
      database: server.database,
      serverVersion: server.server_version,
      serverMajor: Number(server.server_major),
      extensions: extensions.map(({ name }) => name),
      tables: tables.map((row) => ({
        schema: row.schema,
        table: row.table,
        // -1 until the table is first analyzed (or vacuumed).
        estimatedRows:
          Number(row.estimated_rows) < 0 ? null : Number(row.estimated_rows),
        sizeBytes: Number(row.size_bytes),
        partitionOf:
          row.root_schema && row.root_table
            ? { schema: row.root_schema, table: row.root_table }
            : null,
      })),
      foreignKeys: foreignKeys.map(({ name, from, to }) => ({
        name,
        from,
        to,
      })),
    };
  }
}
