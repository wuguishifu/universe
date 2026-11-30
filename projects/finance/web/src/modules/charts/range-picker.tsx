'use client';

import { cn } from '@libs/web-ui';

import { RANGES, type RangeKey } from './ranges';

/** Date-range presets, as a segmented control. Scopes every chart below it. */
export function RangePicker({
  value,
  onChange,
}: {
  value: RangeKey;
  onChange: (range: RangeKey) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Date range"
      className="inline-flex rounded-md border p-0.5"
    >
      {RANGES.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => onChange(key)}
          className={cn(
            'rounded-sm px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden',
            value === key && 'bg-accent text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
