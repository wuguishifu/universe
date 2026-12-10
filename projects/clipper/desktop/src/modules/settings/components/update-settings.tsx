import { CircleAlert, CircleCheck, Download, RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Progress,
  Spinner,
  Switch,
} from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import {
  type AvailableUpdate,
  commands,
  type UpdateStatus,
} from '../../tauri/lib/commands';
import { useUpdateStatus } from '../../updates/hooks/use-update-status';
import {
  selectSettings,
  setAutoDownloadUpdates,
  setPrereleaseUpdates,
} from '../store/settings-slice';

/** Clipper's version, a newer one if there is one, and how updates are downloaded. */
export function UpdateSettings() {
  const status = useUpdateStatus();
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Update</h2>
        <p className="text-muted-foreground text-sm">
          {status
            ? `You're on Clipper ${status.currentVersion}.`
            : 'Checking which version this is…'}
        </p>
      </div>
      {status && <UpdateCard status={status} />}
      {status?.enabled && (
        <>
          <AutoDownload />
          <Prereleases />
        </>
      )}
    </section>
  );
}

function UpdateCard({ status }: { status: UpdateStatus }) {
  if (!status.enabled) {
    return (
      <div className="bg-card rounded-lg border p-4 text-sm">
        This build of Clipper doesn't update itself. Install new versions from
        the downloads page.
      </div>
    );
  }
  if (status.update) {
    return <AvailableCard update={status.update} />;
  }
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {status.checking ? (
          <span className="flex items-center gap-2 text-sm font-medium">
            <Spinner className="size-4" aria-hidden />
            Checking for updates…
          </span>
        ) : status.checkError ? (
          <span className="flex items-center gap-2 text-sm font-medium">
            <CircleAlert className="text-critical size-4" aria-hidden />
            Couldn't check for updates
          </span>
        ) : (
          <span className="flex items-center gap-2 text-sm font-medium">
            <CircleCheck className="size-4" aria-hidden />
            {status.lastChecked === null
              ? "Clipper hasn't checked for updates yet"
              : 'Clipper is up to date'}
          </span>
        )}
        {status.checkError && !status.checking && (
          <p className="text-muted-foreground text-sm break-words">
            {status.checkError}
          </p>
        )}
        {status.lastChecked !== null && (
          <p className="text-muted-foreground text-sm">
            Last checked {formatChecked(status.lastChecked)}
          </p>
        )}
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={status.checking}
        onClick={() => void commands.checkForUpdate()}
      >
        <RefreshCw aria-hidden />
        Check now
      </Button>
    </div>
  );
}

/**
 * A newer version: how its download's going, with **Install** once it's downloaded, and
 * **Download** when it isn't downloading by itself.
 */
function AvailableCard({ update }: { update: AvailableUpdate }) {
  const [installError, setInstallError] = useState<string>();
  const { download } = update;
  const install = () => {
    setInstallError(undefined);
    // Settles only if it couldn't: installing ends Clipper.
    commands.installUpdate().catch((e: unknown) => setInstallError(String(e)));
  };

  return (
    <div className="bg-card flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">
            {download.state === 'ready' || download.state === 'installing'
              ? `Clipper ${update.version} is ready to install`
              : `Clipper ${update.version} is available`}
          </span>
          {update.date && (
            <p className="text-muted-foreground text-sm">
              Released {new Date(update.date).toLocaleDateString()}
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {(download.state === 'notStarted' || download.state === 'failed') && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void commands.downloadUpdate()}
            >
              <Download aria-hidden />
              {download.state === 'failed' ? 'Try again' : 'Download'}
            </Button>
          )}
          <Button
            size="sm"
            disabled={download.state !== 'ready'}
            onClick={install}
          >
            {download.state === 'installing' && <Spinner aria-hidden />}
            Install
          </Button>
        </div>
      </div>

      {download.state === 'downloading' && (
        <div className="flex flex-col gap-1.5">
          <Progress
            value={
              download.total
                ? (download.downloaded / download.total) * 100
                : undefined
            }
            aria-label="Download progress"
          />
          <p className="text-muted-foreground text-sm">
            Downloading… {formatMegabytes(download.downloaded)}
            {download.total !== null &&
              ` of ${formatMegabytes(download.total)}`}
          </p>
        </div>
      )}

      {(download.state === 'ready' || download.state === 'installing') && (
        <p className="text-muted-foreground text-sm">
          Installing closes Clipper and opens it again on the new version, so
          the last two minutes it's holding for a clip are lost. If you don't
          install it now, it installs the next time Clipper's reopened.
        </p>
      )}

      {download.state === 'failed' && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertTitle>The update didn't download</AlertTitle>
          <AlertDescription className="break-words">
            {download.message}
          </AlertDescription>
        </Alert>
      )}
      {installError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertTitle>The update didn't install</AlertTitle>
          <AlertDescription className="break-words">
            {installError}
          </AlertDescription>
        </Alert>
      )}

      {update.notes && (
        <details className="text-sm">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer">
            What's new
          </summary>
          <p className="text-muted-foreground mt-2 break-words whitespace-pre-wrap">
            {update.notes}
          </p>
        </details>
      )}
    </div>
  );
}

function AutoDownload() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { updates } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Automatically download new updates
        </label>
        <p className="text-muted-foreground text-sm">
          Clipper still asks before installing one. An update that's downloaded
          installs by itself the next time Clipper's fully reopened (after
          quitting it from the tray).
        </p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={updates.autoDownload}
        onCheckedChange={(on) => dispatch(setAutoDownloadUpdates(on))}
      />
    </div>
  );
}

function Prereleases() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { updates } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Get prerelease updates
        </label>
        <p className="text-muted-foreground text-sm">
          Prereleases are built from every change as it's made, before it's in a
          stable release, so they're newer but less tested.
        </p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={updates.prereleases}
        onCheckedChange={(on) => dispatch(setPrereleaseUpdates(on))}
      />
    </div>
  );
}

function formatChecked(ms: number): string {
  const date = new Date(ms);
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? `at ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : `on ${date.toLocaleDateString()}`;
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
