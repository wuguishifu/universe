import 'dotenv/config';

import {
  type INestApplicationContext,
  Logger,
  type Type,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { parseArgs, type ParseArgsConfig } from 'node:util';

import { withLoggerOptions } from '@libs/nest-core';
import { errorMessage } from '@projects/insights-discord-scraper';

/** Long enough for the last analytics requests to go out. */
const EXIT_GRACE_MS = 1_000;

export class UsageError extends Error {}

/** A string option given once or more (`multiple: true`). */
export function stringList(value: ScriptArgs['values'][string]): string[] {
  if (value === undefined) return [];
  const values = Array.isArray(value) ? value : [value];
  return values.filter((item): item is string => typeof item === 'string');
}

export type ScriptArgs = {
  values: Record<string, string | boolean | (string | boolean)[] | undefined>;
  positionals: string[];
};

/**
 * Runs a script as a Nest standalone application (no HTTP server, no Discord gateway), then exits
 * non-zero if it threw.
 */
export async function runScript(
  module: Type,
  {
    usage,
    options,
  }: {
    usage: string;
    options: NonNullable<ParseArgsConfig['options']>;
  },
  main: (app: INestApplicationContext, args: ScriptArgs) => Promise<void>,
): Promise<void> {
  const logger = new Logger('Script');
  let args: ScriptArgs;
  try {
    args = parseArgs({ options, allowPositionals: true, strict: true });
  } catch (error) {
    console.error(`${errorMessage(error)}\n\nUsage: ${usage}`);
    process.exit(2);
  }

  const app = await NestFactory.createApplicationContext(
    module,
    withLoggerOptions(),
  );
  let exitCode = 0;
  try {
    await main(app, args);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n\nUsage: ${usage}`);
      exitCode = 2;
    } else {
      logger.error(errorMessage(error));
      exitCode = 1;
    }
  }
  await app.close();
  // Postgres and Redis clients keep the process alive after close; exit once analytics are out.
  setTimeout(() => process.exit(exitCode), EXIT_GRACE_MS);
}
