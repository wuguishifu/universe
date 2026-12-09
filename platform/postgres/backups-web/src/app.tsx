import { TriangleAlert } from 'lucide-react';
import { Toaster } from 'sonner';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@libs/web-ui';

import { BackupsTable, RunsTable, TablesTable } from './components/lists';
import { ScheduleCard } from './components/schedule-card';
import { StorageCard } from './components/storage-card';
import {
  useBackups,
  useNow,
  useOverview,
  useRuns,
  useTables,
} from './lib/queries';

export function App() {
  const now = useNow();
  const overview = useOverview();
  const runs = useRuns();
  const backups = useBackups();
  const tables = useTables();

  if (!overview.data) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-4 text-sm text-muted-foreground">
        {overview.error ? (
          <p className="flex items-center gap-2 text-critical">
            <TriangleAlert className="h-4 w-4" aria-hidden />
            Couldn't reach the service: {overview.error.message}
          </p>
        ) : (
          <Spinner />
        )}
      </main>
    );
  }

  const unclassified =
    tables.data?.tables.filter(({ status }) => status === 'unclassified') ?? [];
  const problems = tables.data?.problems ?? [];

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-semibold">
          Postgres backups{' '}
          <span className="font-normal text-muted-foreground">
            · {overview.data.database}
          </span>
        </h1>
        <span className="text-xs text-muted-foreground">
          {overview.data.version}
        </span>
      </header>

      {(unclassified.length > 0 || problems.length > 0) && (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertTitle>The backup config needs attention</AlertTitle>
          <AlertDescription>
            {unclassified.length > 0 && (
              <p>
                {unclassified.length === 1
                  ? "1 table isn't"
                  : `${unclassified.length} tables aren't`}{' '}
                in tables.include or tables.exclude, so their rows aren't backed
                up: {unclassified.map(({ name }) => name).join(', ')}.
              </p>
            )}
            {problems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </AlertDescription>
        </Alert>
      )}

      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <StorageCard overview={overview.data} />
        {overview.data.schedules.map((schedule) => (
          <ScheduleCard key={schedule.name} schedule={schedule} now={now} />
        ))}
      </section>

      <Tabs defaultValue="runs">
        <TabsList>
          <TabsTrigger value="runs">Runs</TabsTrigger>
          <TabsTrigger value="backups">Backups</TabsTrigger>
          <TabsTrigger value="tables">Tables</TabsTrigger>
        </TabsList>
        <TabsContent value="runs">
          <RunsTable runs={runs.data} now={now} />
        </TabsContent>
        <TabsContent value="backups">
          <BackupsTable backups={backups.data} now={now} />
        </TabsContent>
        <TabsContent value="tables">
          <TablesTable report={tables.data} />
        </TabsContent>
      </Tabs>

      <Toaster richColors position="bottom-right" />
    </main>
  );
}
