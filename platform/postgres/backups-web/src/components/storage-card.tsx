import { HardDrive } from 'lucide-react';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Progress,
} from '@libs/web-ui';
import {
  formatBytes,
  type Overview,
} from '@platform/postgres-backups-contracts';

export function StorageCard({ overview }: { overview: Overview }) {
  const { storage, bucket } = overview;
  const share =
    storage.warnAtBytes === null
      ? null
      : Math.min(100, (storage.totalBytes / storage.warnAtBytes) * 100);
  const over =
    storage.warnAtBytes !== null && storage.totalBytes >= storage.warnAtBytes;
  const rows = [
    ...storage.prefixes,
    ...(storage.other.objects > 0
      ? [{ prefix: 'other', ...storage.other }]
      : []),
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-muted-foreground" aria-hidden />
          Storage
        </CardTitle>
        <CardDescription>
          {storage.objectCount} objects in {bucket}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <p className="text-2xl font-semibold tabular-nums">
            {formatBytes(storage.totalBytes)}
            {storage.warnAtBytes !== null && (
              <span className="text-sm font-normal text-muted-foreground">
                {' '}
                of {formatBytes(storage.warnAtBytes)} warning
              </span>
            )}
          </p>
          {share !== null && (
            <Progress
              value={share}
              className={over ? '[&>*]:bg-critical mt-2' : 'mt-2'}
              aria-label="Share of the size warning used"
            />
          )}
          {over && (
            <p className="mt-2 text-sm text-critical">Over the size warning</p>
          )}
        </div>
        <dl className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-sm">
          {rows.map(({ prefix, bytes, objects }) => (
            <div key={prefix} className="contents">
              <dt className="font-mono text-muted-foreground">{prefix}</dt>
              <dd className="text-right tabular-nums text-muted-foreground">
                {objects} objects
              </dd>
              <dd className="text-right tabular-nums">{formatBytes(bytes)}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
