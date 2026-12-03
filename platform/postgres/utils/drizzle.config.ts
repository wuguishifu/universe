import type { Config } from 'drizzle-kit';

// Each Postgres schema lives in its own lib next to the project that owns it, so a change to one
// only marks that project's apps as affected. drizzle-kit reads them all here to generate the
// migrations; a new schema lib must be matched by one of these globs or its tables get dropped.
export default {
  schema: [
    '../../../{projects,platform}/*/db-schema/src/schema.ts',
    '../queue-schema/src/schema.ts',
  ],
  out: './src/lib/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: '',
  },
} satisfies Config;
