import { cn } from 'cn';

import type { CutIndexStatus } from '@projects/clipper-contracts';

/** How each index status reads, and what it means for search. A ready cut shows nothing. */
export const INDEX_STATUS_TEXT: Record<
  Exclude<CutIndexStatus, 'ready'>,
  { label: string; description: string }
> = {
  not_indexed: {
    label: 'Not indexed',
    description: "Search finds it by its title only, until it's indexed.",
  },
  transcribing: {
    label: 'Transcribing…',
    description: "Search finds it by its title only, until it's indexed.",
  },
  indexing: {
    label: 'Indexing…',
    description: 'Search finds it by what was said, and soon by meaning.',
  },
  failed: {
    label: 'Index failed',
    description: "It couldn't be indexed, so search may not find it.",
  },
};

/** A cut's index status on its thumbnail, unless it's ready. */
export function IndexBadge({
  status,
  className,
}: {
  status: CutIndexStatus;
  className?: string;
}) {
  if (status === 'ready') return null;
  const { label, description } = INDEX_STATUS_TEXT[status];
  return (
    <span
      title={description}
      className={cn(
        'rounded-md bg-black/70 px-1.5 py-0.5 text-xs text-white',
        status === 'failed' && 'bg-destructive/90',
        className,
      )}
    >
      {label}
    </span>
  );
}
