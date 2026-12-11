'use client';

import { useMutation, useQuery } from 'convex/react';
import { ExternalLinkIcon, TriangleAlertIcon } from 'lucide-react';
import { useState } from 'react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

/**
 * The link schemes clipper-desktop registers (src-tauri/src/variant.rs): `clipper` for Clipper,
 * `clipper-dev` for a dev build. Only these, so the page can't be made to open any other app.
 */
const DESKTOP_SCHEMES = ['clipper', 'clipper-dev'] as const;
type DesktopScheme = (typeof DESKTOP_SCHEMES)[number];

/** The scheme in `?scheme=`, or `clipper` for anything else (older builds don't send one). */
export function desktopScheme(scheme: unknown): DesktopScheme {
  return DESKTOP_SCHEMES.find((known) => known === scheme) ?? 'clipper';
}

/**
 * Hands clipper-desktop a code to sign in with, as whoever's signed in here. The code is made when
 * it's clicked, not when the page loads, so leaving the page open doesn't leave one lying around.
 */
export function OpenInClipper({
  challenge,
  scheme,
}: {
  challenge: string | null;
  scheme: DesktopScheme;
}) {
  const viewer = useQuery(api.access.viewer.status, { app: 'clipper' });
  const createCode = useMutation(api.access.desktopSignIn.create);
  const [state, setState] = useState<'idle' | 'pending' | 'opened'>('idle');
  const [error, setError] = useState<string | null>(null);

  if (!challenge) {
    return (
      <Alert variant="destructive" className="max-w-sm">
        <TriangleAlertIcon />
        <AlertTitle>This link isn&apos;t from Clipper</AlertTitle>
        <AlertDescription>
          Open Clipper, go to Settings → Account and choose{' '}
          <strong>Sign in with web</strong>.
        </AlertDescription>
      </Alert>
    );
  }

  const open = async () => {
    setError(null);
    setState('pending');
    try {
      const { code } = await createCode({ app: 'clipper', challenge });
      window.location.href = `${scheme}://sign-in?${new URLSearchParams({ code })}`;
      setState('opened');
    } catch {
      setError("Couldn't make a sign-in link. Try again.");
      setState('idle');
    }
  };

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Sign in to Clipper</CardTitle>
        <CardDescription>
          {viewer === undefined ? (
            <Spinner />
          ) : (
            <>
              Clipper will be signed in as{' '}
              <span className="font-medium text-foreground">
                {viewer.email}
              </span>
              .
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Button
          disabled={state === 'pending'}
          onClick={() => void open()}
          className="w-full"
        >
          {state === 'pending' ? <Spinner /> : <ExternalLinkIcon />}
          {state === 'opened' ? 'Open in Clipper again' : 'Open in Clipper'}
        </Button>
        {state === 'opened' && (
          <p className="text-sm text-muted-foreground">
            Clipper should be signed in now. You can close this tab.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
