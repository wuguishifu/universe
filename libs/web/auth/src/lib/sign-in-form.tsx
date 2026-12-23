'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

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
} from '@libs/web-ui';

import { DEFAULT_HOME_PATH, type RequestableApp } from './paths';
import { RequestAccessForm } from './request-access-form';
import { MIN_PASSWORD_LENGTH, useSignInFlow } from './sign-in-flow';

/**
 * Email + password with Convex Auth (platform/convex/app/convex/auth.ts): sign in, sign up for an
 * invited email, verify the email with a code on the first sign-in, and reset a forgotten password.
 * Goes to `redirectTo` once signed in, where the proxy takes over. With `requestApp`, someone who
 * isn't invited can ask to be.
 */
export function SignInForm({
  appName,
  redirectTo = DEFAULT_HOME_PATH,
  requestApp,
}: {
  appName?: string;
  /** A path on this site. Pass the page's `redirectTo` search param through safeRedirectPath. */
  redirectTo?: string;
  /** This app, if people can ask for access to it. */
  requestApp?: RequestableApp;
}) {
  const router = useRouter();
  const { step, copy, sentTo, pending, error, uninvitedEmail, goTo, submit } =
    useSignInFlow({
      onSignedIn: () => router.replace(redirectTo),
    });
  /** Set while asking for access, to the email to start with. */
  const [requesting, setRequesting] = useState<{ email: string } | null>(null);

  if (requestApp && requesting) {
    return (
      <RequestAccessForm
        app={requestApp}
        appName={appName ?? 'this app'}
        defaultEmail={requesting.email}
        onBack={() => {
          setRequesting(null);
          goTo({ kind: 'signIn' });
        }}
      />
    );
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => {
      const value = form.get(name);
      return typeof value === 'string' ? value : undefined;
    };
    void submit({
      email: field('email'),
      password: field('password'),
      code: field('code'),
      newPassword: field('newPassword'),
    });
  };

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>
          {copy.title}
          {appName && step.kind === 'signIn' ? ` to ${appName}` : ''}
        </CardTitle>
        <CardDescription>
          {copy.description}
          {sentTo && (
            <>
              {' '}
              <span className="font-medium text-foreground">{sentTo}</span>.
            </>
          )}
        </CardDescription>
      </CardHeader>
      {/* Keyed by step so each step starts with empty fields. */}
      <form key={step.kind} onSubmit={onSubmit}>
        <CardContent className="space-y-4">
          {(step.kind === 'signIn' ||
            step.kind === 'signUp' ||
            step.kind === 'forgot') && (
            <Field
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
            />
          )}
          {(step.kind === 'signIn' || step.kind === 'signUp') && (
            <Field
              name="password"
              label="Password"
              type="password"
              autoComplete={
                step.kind === 'signUp' ? 'new-password' : 'current-password'
              }
              minLength={
                step.kind === 'signUp' ? MIN_PASSWORD_LENGTH : undefined
              }
            />
          )}
          {(step.kind === 'verify' || step.kind === 'reset') && (
            <Field
              name="code"
              label="Code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
            />
          )}
          {step.kind === 'reset' && (
            <Field
              name="newPassword"
              label="New password"
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
            />
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {requestApp && uninvitedEmail !== null && (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setRequesting({ email: uninvitedEmail })}
            >
              Request access
            </Button>
          )}
        </CardContent>
        <CardFooter className="mt-6 flex flex-col gap-2">
          <Button type="submit" className="w-full" disabled={pending}>
            {pending && <Spinner />}
            {copy.submit}
          </Button>
          {step.kind === 'signIn' && (
            <>
              <LinkButton onClick={() => goTo({ kind: 'signUp' })}>
                First time? Create your account
              </LinkButton>
              <LinkButton onClick={() => goTo({ kind: 'forgot' })}>
                Forgot your password?
              </LinkButton>
              {requestApp && (
                <LinkButton onClick={() => setRequesting({ email: '' })}>
                  Not invited yet? Request access
                </LinkButton>
              )}
            </>
          )}
          {step.kind !== 'signIn' && (
            <LinkButton onClick={() => goTo({ kind: 'signIn' })}>
              Back to sign in
            </LinkButton>
          )}
        </CardFooter>
      </form>
    </Card>
  );
}

function Field({
  name,
  label,
  ...input
}: { name: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} required {...input} />
    </div>
  );
}

function LinkButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button type="button" variant="link" size="sm" onClick={onClick}>
      {children}
    </Button>
  );
}
