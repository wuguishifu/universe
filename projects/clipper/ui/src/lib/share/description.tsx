'use client';

import { PencilIcon } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';

import { Button, Spinner, Textarea } from '@libs/web-ui';
import { MAX_CUT_DESCRIPTION_LENGTH } from '@projects/clipper-contracts';

import { useUpdateCut } from './queries';

/** What happens in the cut, for its owner to read and rewrite: it's what searches match. */
export function Description({
  cutId,
  description,
}: {
  cutId: string;
  description: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const update = useUpdateCut(cutId);
  const headingId = useId();

  const save = (event: FormEvent) => {
    event.preventDefault();
    update.mutate(
      { description: draft },
      { onSuccess: () => setEditing(false) },
    );
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <h2 id={headingId} className="text-sm font-medium">
          Description
        </h2>
        {!editing && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Edit description"
            onClick={() => {
              setDraft(description ?? '');
              update.reset();
              setEditing(true);
            }}
          >
            <PencilIcon />
          </Button>
        )}
      </div>
      {editing ? (
        <form onSubmit={save} className="flex flex-col gap-2">
          <Textarea
            autoFocus
            aria-labelledby={headingId}
            value={draft}
            maxLength={MAX_CUT_DESCRIPTION_LENGTH}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false);
            }}
          />
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={update.isPending || !draft.trim()}>
              {update.isPending && <Spinner />}
              Save
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </div>
          {update.error && (
            <p className="text-sm text-destructive">{update.error.message}</p>
          )}
        </form>
      ) : (
        <p className="max-w-prose text-sm whitespace-pre-line text-muted-foreground">
          {description ??
            'No description yet. New clips get one automatically.'}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Only you can see this. It helps you find the clip by searching for what
        happens in it.
      </p>
    </section>
  );
}
