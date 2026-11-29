export type DeadLetterConfig = {
  /** Who wrote the row, e.g. `backups-worker`. */
  source: string;
};

export const DEAD_LETTER_CONFIG = 'DEAD_LETTER_CONFIG';
