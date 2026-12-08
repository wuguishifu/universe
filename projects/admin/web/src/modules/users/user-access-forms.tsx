'use client';

import { useMutation } from 'convex/react';
import { type FormEvent, useId, useState } from 'react';

import {
  Button,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Spinner,
  Switch,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { errorMessage } from '../format';

import { describeAccount } from './describe-account';
import type { App, AppOption, User } from './types';

/** Rendered inside a DialogContent, which unmounts it on close, so each open starts fresh. */
export function AddUserForm({
  apps,
  users,
  onDone,
}: {
  apps: AppOption[];
  users: User[];
  onDone: () => void;
}) {
  const setAccess = useMutation(api.access.admin.setAccess);
  const [email, setEmail] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<App>>(new Set());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = email.trim().toLowerCase();
    // setAccess replaces someone's apps, so adding an existing user here would drop the ones
    // not picked.
    if (users.some((user) => user.email === normalized)) {
      setError(`${normalized} is already a user. Edit them from the list.`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await setAccess({ email: normalized, apps: [...selected] });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setPending(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Add user</DialogTitle>
        <DialogDescription>
          They can sign up with this email once they have an app.
        </DialogDescription>
      </DialogHeader>
      <Input
        type="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="friend@example.com"
        // Someone else's email: password managers shouldn't fill or save it.
        autoComplete="off"
        data-1p-ignore
        data-bwignore="true"
        aria-label="Email"
        required
      />
      <AppSwitches apps={apps} selected={selected} onChange={setSelected} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline" type="button">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending || selected.size === 0}>
          {pending && <Spinner />}
          Add user
        </Button>
      </DialogFooter>
    </form>
  );
}

export function EditUserForm({
  user,
  apps,
  onDone,
}: {
  user: User;
  apps: AppOption[];
  onDone: () => void;
}) {
  const setAccess = useMutation(api.access.admin.setAccess);
  const removeUser = useMutation(api.access.admin.removeUser);
  const [selected, setSelected] = useState<ReadonlySet<App>>(
    new Set(user.apps),
  );
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [pending, setPending] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const changed =
    selected.size !== user.apps.length ||
    user.apps.some((app) => !selected.has(app));

  const run = async (
    action: 'save' | 'remove',
    mutate: () => Promise<unknown>,
  ) => {
    setPending(action);
    setError(null);
    try {
      await mutate();
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setPending(null);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { email } = user;
    if (email === null) return;
    void run('save', () => setAccess({ email, apps: [...selected] }));
  };

  const onRemove = () => {
    if (!confirmingRemove) {
      setConfirmingRemove(true);
      return;
    }
    void run('remove', () =>
      removeUser({
        email: user.email ?? undefined,
        userId: user.userId ?? undefined,
      }),
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle className="truncate pr-8">
          {user.email ?? 'No email'}
          {user.isYou && (
            <span className="font-normal text-muted-foreground"> (you)</span>
          )}
        </DialogTitle>
        <DialogDescription>{describeAccount(user)}</DialogDescription>
      </DialogHeader>
      {user.email === null ? (
        <p className="text-sm text-muted-foreground">
          This account has no email, so it can&apos;t be given apps. You can
          only remove it.
        </p>
      ) : (
        <AppSwitches
          apps={apps}
          selected={selected}
          onChange={setSelected}
          // Losing admin would lock you out of this page.
          locked={user.isYou ? ['admin'] : []}
        />
      )}
      {confirmingRemove && (
        <p className="text-sm text-muted-foreground">
          Removing takes away every app and deletes their account, signing them
          out everywhere. Their data in each app stays. You can add the email
          again later.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        {!user.isYou && (
          <Button
            type="button"
            variant={confirmingRemove ? 'destructive' : 'ghost'}
            onClick={onRemove}
            disabled={pending !== null}
            className="text-destructive hover:text-destructive sm:mr-auto"
          >
            {pending === 'remove' && <Spinner />}
            {confirmingRemove ? 'Remove for good' : 'Remove user'}
          </Button>
        )}
        <DialogClose asChild>
          <Button variant="outline" type="button">
            Cancel
          </Button>
        </DialogClose>
        {user.email !== null && (
          <Button type="submit" disabled={pending !== null || !changed}>
            {pending === 'save' && <Spinner />}
            Save
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

function AppSwitches({
  apps,
  selected,
  onChange,
  locked = [],
}: {
  apps: AppOption[];
  selected: ReadonlySet<App>;
  onChange: (selected: ReadonlySet<App>) => void;
  /** Apps shown but not changeable. */
  locked?: App[];
}) {
  const id = useId();

  const toggle = (app: App, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(app);
    else next.delete(app);
    onChange(next);
  };

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Apps</legend>
      {apps.map(({ app, label }) => (
        <div
          key={app}
          className="flex items-center justify-between rounded-md border px-3 py-2"
        >
          <Label htmlFor={`${id}-${app}`} className="flex-1">
            {label}
            <code className="text-xs font-normal text-muted-foreground">
              {app}
            </code>
          </Label>
          <Switch
            id={`${id}-${app}`}
            checked={selected.has(app)}
            onCheckedChange={(on) => toggle(app, on)}
            disabled={locked.includes(app)}
          />
        </div>
      ))}
    </fieldset>
  );
}
