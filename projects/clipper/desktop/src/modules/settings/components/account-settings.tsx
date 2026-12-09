import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';

import { Badge, Button, Input, Label, Spinner, Switch } from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import {
  type AccountStatus,
  commands,
  type StepResult,
} from '../../tauri/lib/commands';
import {
  selectSettings,
  setDeleteAfterUpload,
  setUploadAutomatically,
} from '../store/settings-slice';

type Step =
  | { kind: 'signIn' }
  | { kind: 'signUp' }
  /** A code was emailed to verify the address (first sign-in, or right after sign-up). */
  | { kind: 'verify'; email: string }
  | { kind: 'forgot' }
  /** A code was emailed to reset the password. */
  | { kind: 'reset'; email: string };

const COPY: Record<
  Step['kind'],
  { title: string; description: string; submit: string }
> = {
  signIn: {
    title: 'Sign in',
    description: 'Use the email and password you signed up with.',
    submit: 'Sign in',
  },
  signUp: {
    title: 'Create your account',
    description: 'Sign-ups are invite-only.',
    submit: 'Create account',
  },
  verify: {
    title: 'Check your email',
    description: 'We sent a code to',
    submit: 'Verify',
  },
  forgot: {
    title: 'Reset your password',
    description: "We'll email you a code to reset it with.",
    submit: 'Send code',
  },
  reset: {
    title: 'Choose a new password',
    description: 'We sent a code to',
    submit: 'Reset password',
  },
};

/** Signing in, to send clips to Clipper's server. The same accounts as the web apps. */
export function AccountSettings() {
  const [status, setStatus] = useState<AccountStatus>();
  const refresh = useCallback(
    () => commands.accountStatus().then(setStatus),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Account</h2>
        <p className="text-muted-foreground text-sm">
          Sign in to send clips to Clipper's server, which finds the moments
          worth posting.
        </p>
      </div>
      <div className="bg-card rounded-lg border p-4">
        {!status && <Spinner />}
        {status?.state === 'unconfigured' && (
          <p className="text-muted-foreground text-sm">
            This build of Clipper doesn't know where to sign in (it was built
            without CLIPPER_CONVEX_URL).
          </p>
        )}
        {status?.state === 'signedOut' && <SignInForm onSignedIn={refresh} />}
        {(status?.state === 'signedIn' || status?.state === 'unreachable') && (
          <SignedIn status={status} onSignedOut={refresh} onRetry={refresh} />
        )}
      </div>
      <UploadAutomatically />
      <DeleteAfterUpload />
    </section>
  );
}

function UploadAutomatically() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { uploads } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Upload clips automatically
        </label>
        <p className="text-muted-foreground text-sm">
          Each clip uploads as it's saved, once you're signed in. Off, clips
          upload when you choose to.
        </p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={uploads.automatic}
        onCheckedChange={(on) => dispatch(setUploadAutomatically(on))}
      />
    </div>
  );
}

function DeleteAfterUpload() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { uploads } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Delete clips from this PC once they're uploaded
        </label>
        <p className="text-muted-foreground text-sm">
          Saves space: each clip's file is deleted once it's sent, and the
          server keeps the original. Clips sent before you turn this on stay.
        </p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={uploads.deleteAfterUpload}
        onCheckedChange={(on) => dispatch(setDeleteAfterUpload(on))}
      />
    </div>
  );
}

function SignedIn({
  status,
  onSignedOut,
  onRetry,
}: {
  status: Extract<AccountStatus, { state: 'signedIn' | 'unreachable' }>;
  onSignedOut: () => void;
  onRetry: () => void;
}) {
  const [pending, setPending] = useState(false);
  const signOut = async () => {
    setPending(true);
    await commands.signOut();
    setPending(false);
    onSignedOut();
  };

  return (
    <div className="flex items-start gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {status.state === 'signedIn' ? (
          <>
            <p className="text-sm">
              Signed in as <span className="font-medium">{status.email}</span>
            </p>
            {status.hasAccess ? (
              <Badge variant="secondary" className="w-fit">
                Clipper access
              </Badge>
            ) : (
              <p className="text-destructive text-sm">
                This account isn't invited to Clipper. Ask for access, then
                check again.
              </p>
            )}
          </>
        ) : (
          <p className="text-destructive text-sm">{status.message}</p>
        )}
      </div>
      {(status.state === 'unreachable' ||
        (status.state === 'signedIn' && !status.hasAccess)) && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Check again
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => void signOut()}
      >
        {pending && <Spinner />}
        Sign out
      </Button>
    </div>
  );
}

/**
 * Sign in, create an invited account, verify the email with a code on the first sign-in, and
 * reset a forgotten password: @libs/web-auth's sign-in form, with Rust making the calls.
 */
function SignInForm({ onSignedIn }: { onSignedIn: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'signIn' });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const goTo = (next: Step) => {
    setError(null);
    setStep(next);
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '');
    setError(null);
    setPending(true);
    try {
      let result: StepResult;
      let email: string;
      switch (step.kind) {
        case 'signIn':
        case 'signUp':
          email = field('email');
          result = await (
            step.kind === 'signIn' ? commands.signIn : commands.signUp
          )(email, field('password'));
          break;
        case 'verify':
          email = step.email;
          result = await commands.verifyEmail(email, field('code'));
          break;
        case 'forgot':
          email = field('email');
          result = await commands.requestPasswordReset(email);
          break;
        case 'reset':
          email = step.email;
          result = await commands.resetPassword(
            email,
            field('code'),
            field('newPassword'),
          );
          break;
      }
      setPending(false);
      if (result === 'signedIn') return onSignedIn();
      // Not signed in yet: a code is on its way.
      goTo(
        step.kind === 'forgot'
          ? { kind: 'reset', email }
          : { kind: 'verify', email },
      );
    } catch (caught) {
      setError(String(caught));
      setPending(false);
    }
  };

  const copy = COPY[step.kind];
  const sentTo = 'email' in step ? step.email : null;

  return (
    <div className="flex max-w-sm flex-col gap-4">
      <div>
        <h3 className="text-sm font-semibold">{copy.title}</h3>
        <p className="text-muted-foreground text-sm">
          {copy.description}
          {sentTo && (
            <>
              {' '}
              <span className="text-foreground font-medium">{sentTo}</span>.
            </>
          )}
        </p>
      </div>
      {/* Keyed by step so each step starts with empty fields. */}
      <form
        key={step.kind}
        className="flex flex-col gap-4"
        onSubmit={(e) => void onSubmit(e)}
      >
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
            minLength={step.kind === 'signUp' ? 8 : undefined}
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
            minLength={8}
          />
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex flex-col items-start gap-1">
          <Button type="submit" disabled={pending}>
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
            </>
          )}
          {step.kind !== 'signIn' && (
            <LinkButton onClick={() => goTo({ kind: 'signIn' })}>
              Back to sign in
            </LinkButton>
          )}
        </div>
      </form>
    </div>
  );
}

function Field({
  name,
  label,
  ...input
}: { name: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="flex flex-col gap-2">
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
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="px-0"
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
