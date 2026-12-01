import { z } from 'zod';

export const DERIVATIVE_KINDS = [
  'thumb',
  'display',
  'hover',
  'preview',
] as const;
export const derivativeKindSchema = z.enum(DERIVATIVE_KINDS);
export type DerivativeKind = z.infer<typeof derivativeKindSchema>;

const itemIdsSchema = z.array(z.string().min(1)).min(1).max(500);

/** Which items a reprocess regenerates, as its job has it. */
export const reprocessSelectorSchema = z.union([
  z.object({ itemIds: itemIdsSchema }),
  z
    .object({
      album: z.string().min(1).optional(),
      kind: z.enum(['photo', 'video']).optional(),
      all: z.literal(true).optional(),
    })
    .refine((s) => s.album || s.kind || s.all, {
      message: 'Select items by itemIds, album, kind, or all: true',
    }),
]);
export type ReprocessSelector = z.infer<typeof reprocessSelectorSchema>;

/** Which items' backups a retry queues again. */
export const retryBackupsSelectorSchema = z.union([
  z.object({ itemIds: itemIdsSchema }),
  z.object({ failed: z.literal(true) }),
  z.object({ stuck: z.literal(true) }),
]);
export type RetryBackupsSelector = z.infer<typeof retryBackupsSelectorSchema>;
