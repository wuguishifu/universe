import type { z } from 'zod';

import { randomBytes } from 'node:crypto';

/** What an env var can be given as; numbers and booleans are passed as their string form. */
export type EnvValue = string | number | boolean;

/** A process's env. `undefined` leaves the key unset. */
export type EnvRecord = Record<string, EnvValue | undefined>;

/** `s3EndpointUrl` → `S3_ENDPOINT_URL`, the inverse of nest-core's `snakeToCamel`. */
export type SnakeCase<S extends string> = S extends `${infer Head}${infer Tail}`
  ? `${Head extends Lowercase<Head> ? Uppercase<Head> : `_${Head}`}${SnakeCase<Tail>}`
  : S;

/**
 * The env an app with this zod environment schema reads, as SNAKE_CASE keys: keys the schema
 * requires are required here too, and unknown keys are a type error. `Extra` names keys the app
 * reads outside its schema, such as `PORT`.
 *
 * Import the schema with `import type`, so the stack never loads the app's code.
 *
 * @example
 * import type { environmentSchema } from '../../service/src/config/environment';
 * env: (): SchemaEnv<typeof environmentSchema, 'PORT'> => ({ ... })
 */
export type SchemaEnv<
  Schema extends z.ZodType,
  Extra extends string = never,
> = {
  [Key in RequiredKeys<ShapeOf<Schema>> as SnakeCase<Key>]: EnvValue;
} & {
  [Key in OptionalKeys<ShapeOf<Schema>> as SnakeCase<Key>]?: EnvValue;
} & { [Key in Extra]?: EnvValue };

/** The object schema under any `.transform()`s (which wrap it in pipes). */
type ShapeOf<Schema> =
  Schema extends z.ZodPipe<infer Input, z.ZodType>
    ? ShapeOf<Input>
    : Schema extends z.ZodObject<infer Shape>
      ? Shape
      : never;

/**
 * Keys an app can start without. Read from the schemas rather than `z.input`, which types a
 * `.catch()` as required although it takes a missing value.
 */
type OptionalKeys<Shape> = {
  [Key in keyof Shape]-?: Shape[Key] extends
    z.ZodCatch | z.ZodDefault | z.ZodPrefault | z.ZodOptional
    ? Key
    : undefined extends z.input<Shape[Key]>
      ? Key
      : never;
}[keyof Shape] &
  string;
type RequiredKeys<Shape> = Exclude<keyof Shape & string, OptionalKeys<Shape>>;

/**
 * Sets each key to an empty string, for keys an app's `.env.local` has but the process doesn't
 * use: the stack refuses to start a process while its env files set keys the stack doesn't.
 */
export function unset(...keys: string[]): Record<string, ''> {
  return Object.fromEntries(keys.map((key) => [key, '' as const]));
}

/** A random hex token, new for every run of the stack. */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString('hex');
}

/**
 * A host port, picked when the stack starts: `preferred` if it's free, otherwise any free port.
 * Read `value` (or interpolate it) inside `env` functions, which run once every port is picked.
 */
export class Port {
  #value: number | undefined;

  constructor(readonly preferred?: number) {}

  get value(): number {
    if (this.#value === undefined) {
      throw new Error(
        "A port isn't picked until the stack starts: read ports inside `env` functions",
      );
    }
    return this.#value;
  }

  /** Called by the runner. */
  assign(value: number): void {
    this.#value = value;
  }

  toString(): string {
    return String(this.value);
  }
}

/** Turns an env record into the strings a process gets, leaving out `undefined`. */
export function toProcessEnv(env: EnvRecord): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) result[key] = String(value);
  }
  return result;
}
