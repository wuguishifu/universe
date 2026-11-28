// Grants an email every app on the deployment platform/convex/app/.env.local points at, so a fresh
// (usually local) deployment has someone who can sign in and invite others from admin-web.
//
// Usage: nx grant environment --email=you@example.com
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { email: { type: 'string' } },
  strict: false,
});
if (typeof values.email !== 'string' || !values.email.includes('@')) {
  console.error('Usage: nx grant environment --email=you@example.com');
  process.exit(1);
}

const result = spawnSync(
  'npx',
  [
    'convex',
    'run',
    'access/internal:grantAll',
    JSON.stringify({ email: values.email }),
  ],
  {
    cwd: join(
      dirname(fileURLToPath(import.meta.url)),
      '../../platform/convex/app',
    ),
    stdio: 'inherit',
  },
);
if (result.error) {
  console.error(`ERROR: couldn't run npx: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
