import { useAuthActions } from '@convex-dev/auth/react';
import { useConvex } from 'convex/react';
import { useState } from 'react';

import { api } from '@platform/convex-contracts';

/**
 * Email + password with Convex Auth (platform/convex/app/convex/auth.ts), as steps: sign in, sign
 * up for an invited email, verify the email with a code on the first sign-in, and reset a
 * forgotten password. It has no UI, so a web form and a phone app's screen both use it.
 */

export type SignInStep =
  | { kind: 'signIn' }
  | { kind: 'signUp' }
  /** A code was emailed to verify the address (first sign-in, or right after sign-up). */
  | { kind: 'verify'; email: string }
  | { kind: 'forgot' }
  /** A code was emailed to reset the password. */
  | { kind: 'reset'; email: string };

/** What a step asks for. Each step's screen shows the fields it needs. */
export type SignInFields = {
  email?: string;
  password?: string;
  code?: string;
  newPassword?: string;
};

export const SIGN_IN_COPY: Record<
  SignInStep['kind'],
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

/** Passwords need at least this many characters (Convex Auth's Password provider). */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * The sign-in steps' state. `submit` sends the step's fields and moves on to the next step, or
 * calls `onSignedIn` once a session exists.
 */
export function useSignInFlow({ onSignedIn }: { onSignedIn: () => void }) {
  const { signIn } = useAuthActions();
  const convex = useConvex();
  const [step, setStep] = useState<SignInStep>({ kind: 'signIn' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uninvitedEmail, setUninvitedEmail] = useState<string | null>(null);

  const goTo = (next: SignInStep) => {
    setStep(next);
    setError(null);
    setUninvitedEmail(null);
  };

  const submit = async (fields: SignInFields): Promise<void> => {
    const email = fields.email ?? '';
    setPending(true);
    setError(null);
    setUninvitedEmail(null);
    try {
      switch (step.kind) {
        case 'signIn':
        case 'signUp': {
          if (step.kind === 'signUp') {
            const status = await convex.query(api.access.viewer.signUpStatus, {
              email,
            });
            if (status !== 'invited') {
              setError(SIGN_UP_BLOCKED[status]);
              if (status === 'notInvited') setUninvitedEmail(email);
              setPending(false);
              return;
            }
          }
          const { signingIn } = await signIn('password', {
            flow: step.kind,
            email,
            password: fields.password ?? '',
          });
          // Not signed in yet means the address still needs verifying, and a code is on its way.
          if (signingIn) return onSignedIn();
          setPending(false);
          return goTo({ kind: 'verify', email });
        }
        case 'verify': {
          const { signingIn } = await signIn('password', {
            flow: 'email-verification',
            email: step.email,
            code: fields.code ?? '',
          });
          if (signingIn) return onSignedIn();
          throw new Error('Invalid code');
        }
        case 'forgot': {
          await signIn('password', { flow: 'reset', email });
          setPending(false);
          return goTo({ kind: 'reset', email });
        }
        case 'reset': {
          const { signingIn } = await signIn('password', {
            flow: 'reset-verification',
            email: step.email,
            code: fields.code ?? '',
            newPassword: fields.newPassword ?? '',
          });
          if (signingIn) return onSignedIn();
          throw new Error('Invalid code');
        }
      }
    } catch (caught) {
      setError(errorMessage(caught, step));
      setPending(false);
    }
  };

  return {
    step,
    copy: SIGN_IN_COPY[step.kind],
    /** The address a code went to, on the steps that sent one. */
    sentTo: 'email' in step ? step.email : null,
    pending,
    error,
    /** The address that just couldn't sign up because it isn't invited, to offer asking for it. */
    uninvitedEmail,
    goTo,
    submit,
  };
}

const SIGN_UP_BLOCKED = {
  notInvited:
    "That email hasn't been invited. Ask for an invite, or check the address for typos.",
  hasAccount: 'That email already has an account. Sign in instead.',
} as const;

/**
 * Convex Auth's errors reach the client as text, so look for the known ones rather than parsing.
 * Production Convex replaces the text with "[Request ID: …] Server Error", so those mostly match
 * against a dev deployment. Otherwise the step's fallback says what probably went wrong, with the
 * request ID that finds the real error in the Convex logs.
 */
function errorMessage(error: unknown, step: SignInStep): string {
  const text = error instanceof Error ? error.message : String(error);
  const known = knownMessage(text);
  if (known) return known;
  const requestId = /Request ID: (\w+)/.exec(text)?.[1];
  const fallback = FALLBACK[step.kind];
  return requestId ? `${fallback} (Error ID: ${requestId})` : fallback;
}

function knownMessage(text: string): string | null {
  if (text.includes('not_invited')) return SIGN_UP_BLOCKED.notInvited;
  if (text.includes('already exists')) return SIGN_UP_BLOCKED.hasAccount;
  if (text.includes('no_access')) {
    return "This account isn't invited to anything anymore.";
  }
  if (text.includes('TooManyFailedAttempts')) {
    return 'Too many attempts. Try again in a little while.';
  }
  if (text.includes('Invalid password')) {
    return `Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

const FALLBACK: Record<SignInStep['kind'], string> = {
  signIn: "Couldn't sign in. Check your email and password.",
  signUp: "Couldn't create your account.",
  verify: "That code didn't work. Check it, or go back and get a new one.",
  reset: "That code didn't work. Check it, or go back and get a new one.",
  forgot: "Couldn't send a code to that email.",
};
