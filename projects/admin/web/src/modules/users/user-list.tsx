'use client';

import { useQuery } from 'convex/react';
import { SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

import {
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogTrigger,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  Skeleton,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { describeAccount } from './describe-account';
import type { AppOption, User } from './types';
import { AddUserForm, EditUserForm } from './user-access-forms';

export function UserList() {
  const data = useQuery(api.access.admin.users);
  const [search, setSearch] = useState('');

  // Emails are stored lowercase.
  const term = search.trim().toLowerCase();
  const matches =
    data?.users.filter(
      (user) => term === '' || (user.email?.includes(term) ?? false),
    ) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-4">
        <div className="flex-1">
          <h1 className="text-xl font-semibold">Users</h1>
          <p className="text-sm text-muted-foreground">
            Add someone by email and pick the apps they can use. They can sign
            up once they have at least one app, and one account works in every
            app they&apos;ve been given.
          </p>
        </div>
        {data && <AddUserButton apps={data.apps} users={data.users} />}
      </div>
      <UserSearch value={search} onChange={setSearch} />
      <Card className="py-0">
        <CardContent className="px-0">
          {data === undefined ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : data.users.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">No users yet.</p>
          ) : matches.length === 0 ? (
            <p className="p-4 text-sm break-words text-muted-foreground">
              No users with an email matching &ldquo;{search.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="divide-y">
              {matches.map((user) => (
                <UserRow
                  key={user.email ?? user.userId}
                  user={user}
                  apps={data.apps}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function UserSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <InputGroup>
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search by email"
        aria-label="Search users by email"
        // Someone else's email: password managers shouldn't fill or save it.
        autoComplete="off"
        data-1p-ignore
        data-bwignore="true"
        // The clear button below replaces the browser's own.
        className="[&::-webkit-search-cancel-button]:hidden"
      />
      {value !== '' && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Clear search"
            onClick={() => onChange('')}
          >
            <XIcon />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

function AddUserButton({ apps, users }: { apps: AppOption[]; users: User[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>Add user</Button>
      </DialogTrigger>
      <DialogContent>
        <AddUserForm apps={apps} users={users} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function UserRow({ user, apps }: { user: User; apps: AppOption[] }) {
  const [open, setOpen] = useState(false);
  const labels = new Map(apps.map(({ app, label }) => [app, label]));

  return (
    <li className="flex items-center gap-3 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">
          {user.email ?? 'No email'}
          {user.isYou && (
            <span className="font-normal text-muted-foreground"> (you)</span>
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          {describeAccount(user)}
        </div>
      </div>
      <div className="hidden flex-wrap justify-end gap-1 sm:flex">
        {user.apps.length === 0 ? (
          <Badge variant="destructive">No access</Badge>
        ) : (
          user.apps.map((app) => (
            <Badge key={app} variant="outline">
              {labels.get(app) ?? app}
            </Badge>
          ))
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm">
            Edit
          </Button>
        </DialogTrigger>
        <DialogContent>
          <EditUserForm user={user} apps={apps} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </li>
  );
}
