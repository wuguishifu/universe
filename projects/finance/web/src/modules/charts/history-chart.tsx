'use client';

import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  XAxis,
  YAxis,
} from 'recharts';

import {
  Button,
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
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

const DAY_MS = 24 * 60 * 60 * 1000;

const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`);

/**
 * A single series of daily values (USD) as a line, with a tooltip on hover or arrow keys, and the
 * same numbers in a table below. `label` names the series, for the tooltip, the table and screen
 * readers.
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
  // x is the day as a timestamp, so gaps in the history show as gaps in time.
  const data = useMemo(
    () => points.map((point) => ({ ...point, day: toDay(point.date) })),
    [points],
  );
  const config = useMemo(
    () => ({ value: { label, color: 'var(--primary)' } }) satisfies ChartConfig,
    [label],
  );

  const first = data[0];
  const last = data[data.length - 1];
  if (!first || !last || data.length < 2) {
    return (
      <Empty className="border" style={{ height }}>
        <EmptyDescription>
          {first
            ? `History starts ${formatDay(first.date, 'long')}.`
            : 'No history yet.'}
        </EmptyDescription>
      </Empty>
    );
  }

  const money = (value: number) => formatMoney(value, 'USD', { cents: false });
  const dayStyle = last.day - first.day > 180 * DAY_MS ? 'month' : 'short';
  const summary = `${label} from ${money(first.value)} on ${formatDay(first.date, 'long')} to ${money(last.value)} on ${formatDay(last.date, 'long')}.`;

  return (
    <figure className="space-y-2">
      <ChartContainer
        config={config}
        className="aspect-auto w-full"
        style={{ height }}
      >
        <LineChart
          data={data}
          margin={{ top: 12, right: 16, bottom: 0, left: 0 }}
          title={summary}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="day"
            type="number"
            scale="time"
            domain={['dataMin', 'dataMax']}
            // Every day is a candidate; minTickGap thins them to what fits.
            ticks={data.map(({ day }) => day)}
            interval="preserveStartEnd"
            minTickGap={40}
            tickFormatter={(day: number) =>
              formatDay(new Date(day).toISOString().slice(0, 10), dayStyle)
            }
            tickLine={false}
            axisLine={false}
            tickMargin={8}
          />
          <YAxis
            domain={['auto', 'auto']}
            tickFormatter={formatCompactMoney}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            width="auto"
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const date: unknown = payload[0]?.payload?.date;
                  return typeof date === 'string'
                    ? formatDay(date, 'long')
                    : null;
                }}
                formatter={(value) => (
                  <div className="flex w-full items-center justify-between gap-4">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-medium text-foreground tabular-nums">
                      {typeof value === 'number'
                        ? formatMoney(value, 'USD')
                        : String(value)}
                    </span>
                  </div>
                )}
              />
            }
          />
          <Line
            dataKey="value"
            type="linear"
            stroke="var(--color-value)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, stroke: 'var(--background)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
          {/* Marks where the line ends: today's value. */}
          <ReferenceDot
            x={last.day}
            y={last.value}
            r={4}
            fill="var(--color-value)"
            stroke="var(--background)"
            strokeWidth={2}
          />
        </LineChart>
      </ChartContainer>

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
