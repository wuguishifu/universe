// Data migrations, with @convex-dev/migrations: batched, resumable, and safe to rerun. Define one
// with `migrations.define` next to the tables it changes, then run it with
//   nx convex convex-app -- run migrations:run '{"fn": "<folder>/migrations:<name>"}'
// (add --prod for production). See the component's README for status and dry runs.
import { Migrations } from '@convex-dev/migrations';

import { components } from './_generated/api';
import schema from './schema';

export const migrations = new Migrations(components.migrations, {
  schema,
});

/** Runs a migration (or several in order) by name, from the CLI or dashboard. */
export const run = migrations.runner();
