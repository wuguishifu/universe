'use client';

import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useMemo,
  useState,
} from 'react';

import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Empty,
  EmptyDescription,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@libs/web-ui';
import type { HistoryPoint } from '@projects/finance-contracts';

import { formatCompactMoney, formatDay, formatMoney } from '../format';

const MARGIN = { top: 12, right: 16, bottom: 28, left: 56 };
const DAY_MS = 24 * 60 * 60 * 1000;
/** Fewer x labels than this many pixels apart would collide. */
const X_LABEL_SPACING = 88;

const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Round ticks covering [min, max], about `count` of them. */
function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) {
    const pad = Math.abs(min) * 0.05 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  const step =
    (normalized <= 1
      ? 1
      : normalized <= 2
        ? 2
        : normalized <= 2.5
          ? 2.5
          : normalized <= 5
            ? 5
            : 10) * magnitude;
  const low = Math.floor(min / step);
  const high = Math.ceil(max / step);
  return Array.from({ length: high - low + 1 }, (_, i) => (low + i) * step);
}

/** A callback ref, and the width of whichever element it's on once laid out. */
function useWidth() {
  const [width, setWidth] = useState<number | null>(null);
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * A single series of daily values (USD) as a line, with a crosshair and tooltip on hover or arrow
 * keys, and the same numbers in a table below. `label` names the series, for the tooltip, the table
 * and screen readers.
 */
export function HistoryChart({
  points,
  label,
  height = 220,
}: {
  points: HistoryPoint[];
  label: string;
  height?: number;
}) {
  const [containerRef, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);

  const chart = useMemo(() => {
    if (!width || points.length < 2) return null;
    const plotWidth = width - MARGIN.left - MARGIN.right;
    const plotHeight = height - MARGIN.top - MARGIN.bottom;

    const days = points.map((point) => toDay(point.date));
    const start = days[0] ?? 0;
    const span = Math.max((days[days.length - 1] ?? start) - start, DAY_MS);
    const values = points.map((point) => point.value);
    const ticks = niceTicks(Math.min(...values), Math.max(...values));
    const low = ticks[0] ?? 0;
    const high = ticks[ticks.length - 1] ?? 1;

    const x = (i: number) =>
      MARGIN.left + (((days[i] ?? start) - start) / span) * plotWidth;
    const y = (value: number) =>
      MARGIN.top + (1 - (value - low) / (high - low)) * plotHeight;

    const line = points
      .map(
        (point, i) =>
          `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(point.value).toFixed(1)}`,
      )
      .join('');

    // Evenly spaced by index, always including the last day.
    const labelCount = Math.max(
      2,
      Math.min(points.length, Math.floor(plotWidth / X_LABEL_SPACING)),
    );
    const xLabels = [
      ...new Set(
        Array.from({ length: labelCount }, (_, i) =>
          Math.round((i * (points.length - 1)) / (labelCount - 1)),
        ),
      ),
    ];
    const dayStyle = span > 180 * DAY_MS ? 'month' : 'short';

    return { x, y, line, ticks, xLabels, dayStyle, plotWidth } as const;
  }, [width, height, points]);

  const first = points[0];
  const last = points[points.length - 1];
  const money = (value: number) => formatMoney(value, 'USD', { cents: false });

  if (!first || !last || points.length < 2) {
    return (
      // Measured even while empty, so the chart can draw once there's data.
      <Empty ref={containerRef} className="border" style={{ height }}>
        <EmptyDescription>
          {first
            ? `History starts ${formatDay(first.date, 'long')}.`
            : 'No history yet.'}
        </EmptyDescription>
      </Empty>
    );
  }

  const nearest = (event: PointerEvent<SVGSVGElement>) => {
    if (!chart) return null;
    const rect = event.currentTarget.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    let best = 0;
    points.forEach((_, i) => {
      if (Math.abs(chart.x(i) - pointerX) < Math.abs(chart.x(best) - pointerX))
        best = i;
    });
    return best;
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const step =
      event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    setActive((current) =>
      Math.min(
        points.length - 1,
        Math.max(0, (current ?? points.length) + step),
      ),
    );
  };

  const activePoint = active === null ? undefined : points[active];
  const summary = `${label} from ${money(first.value)} on ${formatDay(first.date, 'long')} to ${money(last.value)} on ${formatDay(last.date, 'long')}.`;

  return (
    <figure className="space-y-2">
      <div ref={containerRef} className="relative" style={{ height }}>
        {chart && width && (
          <svg
            width={width}
            height={height}
            className="block touch-none overflow-visible rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
            role="img"
            aria-label={summary}
            tabIndex={0}
            onPointerMove={(event) => setActive(nearest(event))}
            onPointerLeave={() => setActive(null)}
            onKeyDown={onKeyDown}
            onBlur={() => setActive(null)}
          >
            {chart.ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={chart.y(tick)}
                  y2={chart.y(tick)}
                  className="stroke-border"
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text
                  x={MARGIN.left - 8}
                  y={chart.y(tick)}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {formatCompactMoney(tick)}
                </text>
              </g>
            ))}
            {chart.xLabels.map((index, i) => {
              const point = points[index];
              if (!point) return null;
              const anchor =
                i === 0
                  ? 'start'
                  : i === chart.xLabels.length - 1
                    ? 'end'
                    : 'middle';
              return (
                <text
                  key={point.date}
                  x={chart.x(index)}
                  y={height - 8}
                  textAnchor={anchor}
                  className="fill-muted-foreground text-[11px]"
                >
                  {formatDay(point.date, chart.dayStyle)}
                </text>
              );
            })}

            <path
              d={chart.line}
              fill="none"
              className="stroke-primary"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {activePoint && active !== null ? (
              <>
                <line
                  x1={chart.x(active)}
                  x2={chart.x(active)}
                  y1={MARGIN.top}
                  y2={height - MARGIN.bottom}
                  className="stroke-muted-foreground/60"
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <circle
                  cx={chart.x(active)}
                  cy={chart.y(activePoint.value)}
                  r={4}
                  className="fill-primary stroke-background"
                  strokeWidth={2}
                />
              </>
            ) : (
              <circle
                cx={chart.x(points.length - 1)}
                cy={chart.y(last.value)}
                r={4}
                className="fill-primary stroke-background"
                strokeWidth={2}
              />
            )}
          </svg>
        )}

        {chart && activePoint && active !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-sm"
            style={{
              left: Math.min(
                Math.max(chart.x(active), MARGIN.left + 60),
                (width ?? 0) - MARGIN.right - 60,
              ),
              transform: 'translateX(-50%)',
            }}
          >
            <p className="flex items-center gap-1.5 text-sm font-semibold tabular-nums">
              <span aria-hidden className="inline-block h-0.5 w-3 bg-primary" />
              {formatMoney(activePoint.value, 'USD')}
            </p>
            <p className="text-muted-foreground">
              {label} · {formatDay(activePoint.date, 'long')}
            </p>
          </div>
        )}
      </div>

      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs text-muted-foreground"
          >
            Show as table
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          {/* The table's own container scrolls, so its header can stick. */}
          <div className="mt-2 rounded-md border *:data-[slot=table-container]:max-h-60">
            <Table className="text-xs">
              <TableHeader className="sticky top-0 bg-background">
                <TableRow>
                  <TableHead className="h-8 px-3">Date</TableHead>
                  <TableHead className="h-8 px-3 text-right">{label}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...points].reverse().map((point) => (
                  <TableRow key={point.date}>
                    <TableCell className="px-3 py-1">
                      {formatDay(point.date, 'long')}
                    </TableCell>
                    <TableCell className="px-3 py-1 text-right tabular-nums">
                      {formatMoney(point.value, 'USD')}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </figure>
  );
}
