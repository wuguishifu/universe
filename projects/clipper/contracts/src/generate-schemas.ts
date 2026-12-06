// Writes DESKTOP_JSON_SCHEMA_PATH: `nx generate-schemas clipper-contracts`.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DESKTOP_JSON_SCHEMA_PATH, desktopJsonSchema } from './lib/json-schema';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
writeFileSync(join(root, DESKTOP_JSON_SCHEMA_PATH), desktopJsonSchema());
process.stdout.write(`Wrote ${DESKTOP_JSON_SCHEMA_PATH}
`);
