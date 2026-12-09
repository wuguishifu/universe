// Only imports zod, so the spec can run this file on Node's type stripping.
import { z } from 'zod';

const DURATION_UNITS_MS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

const SIZE_UNITS: Record<string, number> = {
  b: 1,
  kb: 1000,
  mb: 1000 ** 2,
  gb: 1000 ** 3,
  tb: 1000 ** 4,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
};

/** "90s", "30m", "2h", "7d" or "1.5h" → milliseconds. Null if it isn't one. */
export function parseDuration(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*([smhd])$/i.exec(value.trim());
  if (!match?.[1] || !match[2]) return null;
  const unit = DURATION_UNITS_MS[match[2].toLowerCase()];
  return unit === undefined ? null : Math.round(Number(match[1]) * unit);
}

/**
 * "10GiB", "500 MB", "1.5TB" or a plain number of bytes → bytes. KB/MB/GB/TB are powers of 1000,
 * KiB/MiB/GiB/TiB powers of 1024. Null if it isn't one.
 */
export function parseSize(value: string | number): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  }
  const match = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/i.exec(value.trim());
  if (!match?.[1]) return null;
  const unit = SIZE_UNITS[(match[2] || 'b').toLowerCase()];
  return unit === undefined ? null : Math.floor(Number(match[1]) * unit);
}

// MARK: config file

const HOUR_MS = 60 * 60 * 1000;

const durationSchema = z.string().transform((value, ctx) => {
  const ms = parseDuration(value);
  if (ms === null || ms <= 0) {
    ctx.addIssue({
      code: 'custom',
      message: `"${value}" isn't a duration like 30m, 2h or 7d`,
    });
    return z.NEVER;
  }
  return ms;
});

const sizeSchema = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const bytes = parseSize(value);
  if (bytes === null || bytes <= 0) {
    ctx.addIssue({
      code: 'custom',
      message: `"${value}" isn't a size like 500MB or 10GiB`,
    });
    return z.NEVER;
  }
  return bytes;
});

/** `schema.table`, where either part may use `*` for any run of characters. */
const tablePatternSchema = z
  .string()
  .regex(
    /^[^.\s"]+\.[^.\s"]+$/,
    'A table pattern is schema.table; either part can use * as a wildcard',
  );

const scheduleSchema = z.strictObject({
  /** When to back up, in cron syntax (5 fields, or 6 with seconds first). */
  cron: z.string().min(1),
  /** Where its backups go in the bucket, e.g. "hourly/". The bucket's lifecycle rules expire them. */
  prefix: z.string().min(1),
  /** Alert if the latest backup is older than this. */
  alertAfter: durationSchema.optional(),
});

const timezoneSchema = z.string().refine((timeZone) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}, "Not a time zone, e.g. 'UTC' or 'America/Chicago'");

export const backupConfigSchema = z
  .strictObject({
    tables: z.strictObject({
      /** Tables whose rows are backed up. */
      include: z.array(tablePatternSchema).min(1),
      /**
       * Tables whose rows are left out on purpose. Wins over `include`. A table in neither list is
       * "unclassified": left out too, but reported and alerted on.
       */
      exclude: z.array(tablePatternSchema).default([]),
    }),
    /** By name; names are lowercase letters, digits and dashes. */
    schedules: z
      .record(
        z
          .string()
          .regex(
            /^[a-z0-9][a-z0-9-]*$/,
            'Schedule names are lowercase letters, digits and dashes',
          ),
        scheduleSchema,
      )
      .refine((schedules) => Object.keys(schedules).length > 0, {
        message: 'Configure at least one schedule',
      }),
    /** For the schedules' cron expressions. */
    timezone: timezoneSchema.default('UTC'),
    alerts: z
      .strictObject({
        /** Alert when everything in the bucket adds up to at least this. */
        totalSizeWarning: sizeSchema.optional(),
        /** How soon the same alert can be sent again while it still holds. */
        repeatAfter: durationSchema.default(12 * HOUR_MS),
      })
      .prefault({}),
  })
  .superRefine(({ schedules }, ctx) => {
    // Backups are told apart by prefix, so no prefix may contain another's.
    const entries = Object.entries(schedules);
    for (const [name, { prefix }] of entries) {
      for (const [otherName, other] of entries) {
        if (name !== otherName && prefix.startsWith(other.prefix)) {
          ctx.addIssue({
            code: 'custom',
            path: ['schedules', name, 'prefix'],
            message: `"${prefix}" starts with ${otherName}'s prefix "${other.prefix}"; prefixes can't overlap`,
          });
        }
      }
    }
  })
  .transform(({ schedules, ...config }) => ({
    ...config,
    schedules: Object.entries(schedules).map(([name, schedule]) => ({
      name,
      cron: schedule.cron,
      prefix: schedule.prefix,
      alertAfterMs: schedule.alertAfter ?? null,
    })),
  }));

export type BackupConfig = z.output<typeof backupConfigSchema>;
export type BackupSchedule = BackupConfig['schedules'][number];
