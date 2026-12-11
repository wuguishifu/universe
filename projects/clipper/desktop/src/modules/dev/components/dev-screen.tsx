import { useCallback, useEffect, useState } from 'react';

import { Button, Spinner } from '@libs/web-ui';

import {
  type AccountStatus,
  type DevInfo,
  devCommands,
  onAccountChanged,
} from '../../tauri/lib/commands';

/**
 * Signing in as the dev user, for trying Clipper Dev without typing a password (Claude's e2e
 * tests use it). Only routed in development (see router.tsx), so production bundles leave it out.
 */
export function DevScreen() {
  const [info, setInfo] = useState<DevInfo>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const refresh = useCallback(
    () =>
      devCommands
        .devInfo()
        .then((value) => {
          setInfo(value);
          setError(undefined);
        })
        .catch((e: unknown) => setError(String(e))),
    [],
  );
  useEffect(() => {
    void refresh();
    return onAccountChanged(() => void refresh());
  }, [refresh]);

  const run = async (action: () => Promise<unknown>) => {
    setPending(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    }
    setPending(false);
    await refresh();
  };

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-8">
      <div>
        <h1 className="text-xl font-semibold">Dev</h1>
        <p className="text-muted-foreground text-sm">
          Development builds only. Signs in as the dev user from .env.local.
        </p>
      </div>

      <div className="bg-card flex flex-col gap-3 rounded-lg border p-4">
        {!info && !error && <Spinner />}
        {info && (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Status</dt>
            <dd data-testid="dev-account-status">{describe(info.account)}</dd>
            <dt className="text-muted-foreground">Clipper grant</dt>
            <dd data-testid="dev-account-access">
              {info.account.state === 'signedIn'
                ? info.account.hasAccess
                  ? 'Yes'
                  : 'No'
                : '-'}
            </dd>
            <dt className="text-muted-foreground">Convex</dt>
            <dd className="break-all">{info.convexUrl ?? 'Not set'}</dd>
            <dt className="text-muted-foreground">Dev user</dt>
            <dd>
              {info.configured
                ? info.email
                : 'Not set: run nx setup environment'}
            </dd>
            <dt className="text-muted-foreground">Auto sign-in</dt>
            <dd>{info.autoSignIn ? 'On' : 'Off'}</dd>
          </dl>
        )}
        {error && <p className="text-destructive text-sm">{error}</p>}
        <div className="flex gap-2">
          <Button
            disabled={pending || !info?.configured}
            onClick={() => void run(devCommands.devSignIn)}
          >
            Sign in as dev user
          </Button>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => void run(devCommands.devSignOut)}
          >
            Sign out
          </Button>
          {pending && <Spinner />}
        </div>
      </div>
    </main>
  );
}

function describe(account: AccountStatus) {
  switch (account.state) {
    case 'signedIn':
      return `Signed in as ${account.email}`;
    case 'signedOut':
      return 'Signed out';
    case 'unconfigured':
      return 'No Convex URL in this build';
    case 'unreachable':
      return `Signed in, but unreachable: ${account.message}`;
  }
}
