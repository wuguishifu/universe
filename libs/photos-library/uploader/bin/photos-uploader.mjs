#!/usr/bin/env node
// Runs the TypeScript as it is, from any directory.
import { existsSync } from 'node:fs';
import { register } from 'node:module';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../.env.local', import.meta.url));
if (existsSync(envFile)) loadEnvFile(envFile);
process.env.SWC_NODE_PROJECT = fileURLToPath(
  new URL('../tsconfig.app.json', import.meta.url),
);

// What `@swc-node/register/esm-register` does, but found from here rather than the current directory.
register('@swc-node/register/esm', import.meta.url);
const { main } = await import('../src/cli.ts');
await main(process.argv.slice(2));
