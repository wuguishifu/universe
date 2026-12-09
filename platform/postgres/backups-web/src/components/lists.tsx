import {
  CircleAlert,
  CircleCheck,
  Clock,
  LoaderCircle,
  RotateCw,
} from 'lucide-react';
import { type ReactNode } from 'react';

import {
  Badge,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@libs/web-ui';
import {
  formatBytes,
  formatDuration,
  type Run,
  type StoredBackup,
  type TablesReport,
  type TableStatus,
} from '@platform/postgres-backups-contracts';

import { relativeTime } from '../lib/time';

const RUN_STATES: Record<
  Run['state'],
  { label: string; icon: ReactNode; className: string }
> = {
  waiting: {
    label: 'Waiting',
    icon: <Clock aria-hidden />,
    className: 'text-muted-foreground',
  },
  active: {
    label: 'Running',
    icon: <LoaderCircle className="animate-spin" aria-hidden />,
    className: 'text-primary',
  },
  retrying: {
    label: 'Retrying',
    icon: <RotateCw aria-hidden />,
    className: 'text-warning',
  },
  completed: {
    label: 'Done',
    icon: <CircleCheck aria-hidden />,
    className: 'text-good',
  },
  failed: {
    label: 'Failed',
    icon: <CircleAlert aria-hidden />,
    className: 'text-critical',
  },
};

const TABLE_STATUSES: Record<
  TableStatus,
  { label: string; variant: 'secondary' | 'outline' | 'destructive' }
> = {
  data: { label: 'Backed up', variant: 'secondary' },
  excluded: { label: 'Schema only', variant: 'outline' },
  unclassified: { label: 'Unclassified', variant: 'destructive' },
};

function Loading() {
  return (
    <div className="space-y-2 py-2">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
    </div>
  );
}

function Nothing({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function RunsTable({ runs, now }: { runs?: Run[]; now: number }) {
  if (!runs) return <Loading />;
  if (runs.length === 0) {
    return (
      <Nothing
        title="No runs yet"
        description="Backups show here once a schedule fires or you run one."
      />
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Schedule</TableHead>
          <TableHead>State</TableHead>
          <TableHead>Started</TableHead>
          <TableHead className="text-right">Took</TableHead>
          <TableHead className="text-right">Size</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((run) => {
          const state = RUN_STATES[run.state];
          const took =
            run.startedAt && run.finishedAt
              ? formatDuration(
                  Date.parse(run.finishedAt) - Date.parse(run.startedAt),
                )
              : null;
          return (
            <TableRow key={run.id}>
              <TableCell>
                <span className="capitalize">{run.schedule}</span>
                {run.trigger === 'manual' && (
                  <span className="text-muted-foreground"> · manual</span>
                )}
              </TableCell>
              <TableCell className="max-w-md">
                <span
                  className={`flex items-center gap-1.5 [&>svg]:h-4 [&>svg]:w-4 ${state.className}`}
                >
                  {state.icon}
                  {state.label}
                  {run.attemptsMade > 1 && (
                    <span className="text-muted-foreground">
                      (attempt {run.attemptsMade})
                    </span>
                  )}
                </span>
                {run.error && (
                  <p className="mt-1 text-xs whitespace-normal break-words text-muted-foreground">
                    {run.error}
                  </p>
                )}
              </TableCell>
              <TableCell title={run.startedAt ?? run.createdAt}>
                {relativeTime(run.startedAt ?? run.createdAt, now)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {took ?? '—'}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {run.sizeBytes === null ? '—' : formatBytes(run.sizeBytes)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function BackupsTable({
  backups,
  now,
}: {
  backups?: StoredBackup[];
  now: number;
}) {
  if (!backups) return <Loading />;
  if (backups.length === 0) {
    return (
      <Nothing
        title="No backups in the bucket"
        description="Finished backups show here until the bucket's lifecycle rules expire them."
      />
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Key</TableHead>
          <TableHead>Created</TableHead>
          <TableHead className="text-right">Tables with rows</TableHead>
          <TableHead className="text-right">Size</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {backups.map((backup) => (
          <TableRow key={backup.key}>
            <TableCell className="font-mono text-xs">{backup.key}</TableCell>
            <TableCell title={backup.createdAt}>
              {relativeTime(backup.createdAt, now)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {backup.manifest ? (
                `${backup.manifest.tables.withData.length} of ${
                  backup.manifest.tables.withData.length +
                  backup.manifest.tables.excluded.length +
                  backup.manifest.tables.unclassified.length
                }`
              ) : (
                <span className="text-muted-foreground">no manifest</span>
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatBytes(backup.sizeBytes)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function TablesTable({ report }: { report?: TablesReport }) {
  if (!report) return <Loading />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Table</TableHead>
          <TableHead>In backups</TableHead>
          <TableHead className="text-right">Rows (est.)</TableHead>
          <TableHead className="text-right">Size on server</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {report.tables.map((table) => {
          const status = TABLE_STATUSES[table.status];
          return (
            <TableRow key={table.name}>
              <TableCell className="font-mono text-xs">{table.name}</TableCell>
              <TableCell>
                <Badge variant={status.variant}>{status.label}</Badge>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {table.estimatedRows === null
                  ? '—'
                  : Math.round(table.estimatedRows).toLocaleString()}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatBytes(table.sizeBytes)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
