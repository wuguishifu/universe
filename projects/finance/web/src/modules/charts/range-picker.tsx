'use client';

import { ToggleGroup, ToggleGroupItem } from '@libs/web-ui';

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
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      spacing={0}
      aria-label="Date range"
      value={value}
      onValueChange={(next) => {
        // Clicking the selected range again clears it (''); keep one selected.
        const range = RANGES.find(({ key }) => key === next);
        if (range) onChange(range.key);
      }}
    >
      {RANGES.map(({ key, label }) => (
        <ToggleGroupItem key={key} value={key}>
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
