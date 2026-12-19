'use client';

import { type ReactNode, useId, useState } from 'react';

import {
  formatDay,
  fromDateInput,
  toDateInput,
} from '@libs/photos-library-client';
import {
  Button,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from '@libs/web-ui';
import {
  describeThreadError,
  parsePeople,
  type ThreadFields,
} from '@projects/memories-client';
import {
  MAX_THREAD_NOTE_LENGTH,
  MAX_THREAD_TITLE_LENGTH,
  type Thread,
} from '@projects/memories-contracts';

/** What a thread says about itself, in a dialog: for a new one, or to edit `thread`. */
export function ThreadForm({
  thread,
  title: heading,
  description,
  submitLabel,
  busyLabel,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  thread?: Thread;
  title: string;
  description: string;
  submitLabel: string;
  busyLabel: string;
  busy: boolean;
  error: unknown;
  onSubmit: (fields: ThreadFields) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(thread?.title ?? '');
  const [people, setPeople] = useState(thread?.people.join(', ') ?? '');
  const [date, setDate] = useState(
    thread?.happenedAt ? toDateInput(thread.happenedAt) : '',
  );
  const [note, setNote] = useState(thread?.note ?? '');

  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        // The day it already has is left alone, so its time isn't rounded to noon.
        const unchanged =
          thread?.happenedAt && date === toDateInput(thread.happenedAt);
        onSubmit({
          title: title.trim() || null,
          people: parsePeople(people),
          note,
          ...(unchanged ? {} : { happenedAt: fromDateInput(date) }),
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>{heading}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <Field id={`${id}-title`} label="Title">
        <Input
          id={`${id}-title`}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Locked out again"
          maxLength={MAX_THREAD_TITLE_LENGTH}
          autoComplete="off"
          autoFocus
        />
      </Field>
      <PeopleField id={`${id}-people`} value={people} onChange={setPeople} />
      <Field
        id={`${id}-date`}
        label="Date"
        hint={
          thread && thread.happenedAt === null
            ? `Left empty, it's ${formatDay(thread.date)}, from what's in it.`
            : "Left empty, it's when the first screenshot was taken."
        }
      >
        <Input
          id={`${id}-date`}
          type="date"
          min="1900-01-02"
          max="2199-12-31"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </Field>
      <Field id={`${id}-note`} label="Note">
        <Textarea
          id={`${id}-note`}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={MAX_THREAD_NOTE_LENGTH}
          className="max-h-60"
        />
      </Field>
      {error != null && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {describeThreadError(error)}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? busyLabel : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Who's in the chat, as typed (see `parsePeople`). */
export function PeopleField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field id={id} label="People" hint="Separate names with commas.">
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Alice, Bob"
        autoComplete="off"
      />
    </Field>
  );
}

export function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>
        {label}{' '}
        <span className="font-normal text-muted-foreground">(optional)</span>
      </Label>
      {children}
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}
