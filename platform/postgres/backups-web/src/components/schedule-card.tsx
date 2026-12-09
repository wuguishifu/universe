import { CircleAlert, CircleCheck, CircleDashed, Play } from 'lucide-react';

import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Spinner,
} from '@libs/web-ui';
import {
  formatBytes,
  formatDuration,
  type ScheduleStatus,
} from '@platform/postgres-backups-contracts';

import { useStartRun } from '../lib/queries';
import { relativeTime } from '../lib/time';

function Health({ schedule }: { schedule: ScheduleStatus }) {
  if (schedule.stale) {
    return (
      <span className="flex items-center gap-1.5 text-sm text-critical">
        <CircleAlert className="h-4 w-4" aria-hidden />
        Overdue
      </span>
    );
  }
  if (!schedule.latestBackupAt) {
    return (
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <CircleDashed className="h-4 w-4" aria-hidden />
        No backups yet
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-sm text-good">
      <CircleCheck className="h-4 w-4" aria-hidden />
      Up to date
    </span>
  );
}

export function ScheduleCard({
  schedule,
  now,
}: {
  schedule: ScheduleStatus;
  now: number;
}) {
  const startRun = useStartRun();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="capitalize">{schedule.name}</CardTitle>
        <CardDescription>
          <span className="font-mono">{schedule.cron}</span> (
          {schedule.timezone}) →{' '}
          <span className="font-mono">{schedule.prefix}</span>
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            size="sm"
            disabled={startRun.isPending}
            onClick={() => startRun.mutate(schedule.name)}
          >
            {startRun.isPending ? <Spinner /> : <Play aria-hidden />}
            Run now
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <Health schedule={schedule} />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Latest</dt>
          <dd className="text-right">
            {schedule.latestBackupAt
              ? relativeTime(schedule.latestBackupAt, now)
              : '—'}
          </dd>
          <dt className="text-muted-foreground">Next</dt>
          <dd className="text-right">
            {schedule.nextRunAt ? relativeTime(schedule.nextRunAt, now) : '—'}
          </dd>
          <dt className="text-muted-foreground">Kept</dt>
          <dd className="text-right tabular-nums">
            {schedule.backupCount} · {formatBytes(schedule.bytes)}
          </dd>
          {schedule.alertAfterMs !== null && (
            <>
              <dt className="text-muted-foreground">Alerts after</dt>
              <dd className="text-right">
                {formatDuration(schedule.alertAfterMs)}
              </dd>
            </>
          )}
        </dl>
      </CardContent>
    </Card>
  );
}
