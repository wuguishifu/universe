'use client';

import { useAction, useQuery } from 'convex/react';
import { type FormEvent, useCallback, useState } from 'react';

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Spinner,
  Textarea,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import type { RequestableApp } from './paths';
import { requestErrorMessage } from './request-errors';
import { TurnstileWidget } from './turnstile-widget';

/** The longest note `access.requests.create` takes. */
const MAX_NOTE_LENGTH = 280;

/**
 * Asks for access to `app` for an email, for someone who can't sign up yet. SignInForm shows it.
 *
 * It says the same thing whatever the email's situation is, as `access.requests.create` does.
 */
export function RequestAccessForm({
  app,
  appName,
  defaultEmail = '',
  onBack,
}: {
  app: RequestableApp;
  appName: string;
  defaultEmail?: string;
  /** Back to signing in. */
  onBack: () => void;
}) {
  const create = useAction(api.access.requests.create);
  const [sentFor, setSentFor] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const siteKey = useQuery(api.access.requests.turnstileSiteKey);
  const [token, setToken] = useState<string | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const onCheckError = useCallback(() => setCheckFailed(true), []);
  /** Goes up with each try, since a token only works once. */
  const [attempt, setAttempt] = useState(0);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const note = String(form.get('note') ?? '').trim();
    setPending(true);
    setError(null);
    try {
      await create({
        app,
        email,
        note: note || undefined,
        turnstileToken: token,
      });
      setSentFor(email);
    } catch (caught) {
      setError(requestErrorMessage(caught));
      setToken(null);
      setAttempt((current) => current + 1);
    } finally {
      setPending(false);
    }
  };

  if (sentFor !== null) {
    return (
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Request sent</CardTitle>
          <CardDescription>
            We&apos;ll email{' '}
            <span className="font-medium break-words text-foreground">
              {sentFor}
            </span>{' '}
            if it&apos;s approved. If you already have access, just sign in.
          </CardDescription>
        </CardHeader>
        <CardFooter className="mt-6">
          <Button className="w-full" variant="outline" onClick={onBack}>
            Back to sign in
          </Button>
        </CardFooter>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Request access to {appName}</CardTitle>
        <CardDescription>
          We&apos;ll email you if you&apos;re approved, and you can create your
          account then.
        </CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit}>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              defaultValue={defaultEmail}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="note">
              Who are you?
              <span className="font-normal text-muted-foreground">
                Optional
              </span>
            </Label>
            <Textarea
              id="note"
              name="note"
              maxLength={MAX_NOTE_LENGTH}
              placeholder="Your name, or how we know each other"
            />
          </div>
          {siteKey && (
            <TurnstileWidget
              key={attempt}
              siteKey={siteKey}
              action="request-access"
              onToken={setToken}
              onError={onCheckError}
            />
          )}
          {!token && (checkFailed || siteKey === null) && (
            <p role="alert" className="text-sm text-destructive">
              Couldn&apos;t check that you&apos;re a person. Reload the page, or
              try without an ad blocker.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </CardContent>
        <CardFooter className="mt-6 flex flex-col gap-2">
          <Button type="submit" className="w-full" disabled={pending || !token}>
            {pending && <Spinner />}
            Request access
          </Button>
          <Button type="button" variant="link" size="sm" onClick={onBack}>
            Back to sign in
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
