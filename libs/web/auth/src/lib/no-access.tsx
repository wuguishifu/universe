'use client';

import { useAuthActions } from '@convex-dev/auth/react';
import { useMutation, useQuery } from 'convex/react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import {
  DEFAULT_HOME_PATH,
  DEFAULT_SIGN_IN_PATH,
  type RequestableApp,
} from './paths';
import { requestErrorMessage } from './request-errors';

/**
 * For the app's no-access page, where the proxy sends someone who's signed in but has no grant for
 * the app. Lets them sign out to try another account and, with `requestApp`, ask for access: the
 * page then waits, and goes to `homePath` once they're approved.
 */
export function NoAccess({
  appName,
  signInPath = DEFAULT_SIGN_IN_PATH,
  homePath = DEFAULT_HOME_PATH,
  requestApp,
}: {
  appName: string;
  signInPath?: string;
  homePath?: string;
  /** This app, if people can ask for access to it. */
  requestApp?: RequestableApp;
}) {
  const { signOut } = useAuthActions();
  const router = useRouter();
  const viewer = useQuery(api.users.viewer);
  const requestArgs = requestApp ? { app: requestApp } : 'skip';
  const requested = useQuery(api.access.requests.hasRequested, requestArgs);
  const access = useQuery(api.access.viewer.status, requestArgs);
  const create = useMutation(api.access.requests.create);
  const [pending, setPending] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const approved = access?.status === 'ok';
  useEffect(() => {
    if (approved) router.replace(homePath);
  }, [approved, homePath, router]);

  const onSignOut = async () => {
    setPending(true);
    try {
      await signOut();
    } finally {
      router.replace(signInPath);
    }
  };

  const onRequest = async (app: RequestableApp, email: string) => {
    setRequesting(true);
    setError(null);
    try {
      await create({ app, email });
    } catch (caught) {
      setError(requestErrorMessage(caught));
    } finally {
      setRequesting(false);
    }
  };

  const email = viewer?.email;
  // Approving deletes the request, so `requested` is false again on the way into the app.
  const waiting = requested === true || approved;

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>You don&apos;t have access</CardTitle>
        <CardDescription>
          {viewer?.email ? (
            <>
              <span className="font-medium text-foreground">
                {viewer.email}
              </span>{' '}
              isn&apos;t invited to {appName}.
            </>
          ) : (
            <>This account isn&apos;t invited to {appName}.</>
          )}{' '}
          {!requestApp
            ? 'Ask for an invite, or sign in with a different account.'
            : waiting
              ? "You've asked for access. We'll email you if you're approved."
              : 'Request access, or sign in with a different account.'}
        </CardDescription>
      </CardHeader>
      {error && (
        <CardContent>
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        </CardContent>
      )}
      <CardFooter className="mt-6 flex flex-col gap-2">
        {requestApp && !waiting && (
          <Button
            className="w-full"
            onClick={() => email && void onRequest(requestApp, email)}
            disabled={!email || requested === undefined || requesting}
          >
            {requesting && <Spinner />}
            Request access
          </Button>
        )}
        <Button
          className="w-full"
          variant={requestApp ? 'outline' : 'default'}
          onClick={onSignOut}
          disabled={pending}
        >
          {pending && <Spinner />}
          Sign out
        </Button>
      </CardFooter>
    </Card>
  );
}
