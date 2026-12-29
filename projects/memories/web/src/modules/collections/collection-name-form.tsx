'use client';

import { type ReactNode, useState } from 'react';

import { Button, Input, Label } from '@libs/web-ui';
import { MAX_COLLECTION_TITLE_LENGTH } from '@projects/memories-contracts';

/** A collection's name, and a button to go with it: Enter does the same. */
export function CollectionNameForm({
  initial = '',
  label,
  busyLabel,
  busy,
  disabled = busy,
  error,
  onSubmit,
  children,
}: {
  initial?: string;
  label: string;
  busyLabel: string;
  busy: boolean;
  disabled?: boolean;
  error: string | null;
  onSubmit: (title: string) => void;
  /** Between the name and what went wrong. */
  children?: ReactNode;
}) {
  const [title, setTitle] = useState(initial);
  const [missing, setMissing] = useState(false);
  const problem = missing ? 'Give it a name.' : error;
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        setMissing(!title.trim());
        if (title.trim()) onSubmit(title);
      }}
    >
      <Label htmlFor="collection-name">Name</Label>
      <div className="flex gap-2">
        <Input
          id="collection-name"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setMissing(false);
          }}
          placeholder="Christmas 2019"
          maxLength={MAX_COLLECTION_TITLE_LENGTH}
          autoComplete="off"
          autoFocus
          aria-invalid={problem !== null}
          aria-describedby={problem === null ? undefined : 'collection-error'}
        />
        <Button type="submit" disabled={disabled}>
          {busy ? busyLabel : label}
        </Button>
      </div>
      {children}
      {problem !== null && (
        <p
          id="collection-error"
          role="alert"
          className="text-sm font-medium text-destructive"
        >
          {problem}
        </p>
      )}
    </form>
  );
}
