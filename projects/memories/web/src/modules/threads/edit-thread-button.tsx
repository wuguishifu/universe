'use client';

import { PencilIcon } from 'lucide-react';
import { useState } from 'react';

import { Button, Dialog, DialogContent, DialogTrigger } from '@libs/web-ui';
import { useUpdateThread } from '@projects/memories-client';
import type { Thread } from '@projects/memories-contracts';

import { ThreadForm } from './thread-form';

/** Edits a thread's title, people, date and note. */
export function EditThreadButton({ thread }: { thread: Thread }) {
  const update = useUpdateThread(thread.id);
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (update.isPending) return;
        update.reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="lg">
          <PencilIcon data-icon="inline-start" />
          <span className="max-sm:sr-only">Edit</span>
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={!update.isPending}>
        <ThreadForm
          thread={thread}
          title="Edit thread"
          description="Only you can see it."
          submitLabel="Save"
          busyLabel="Saving…"
          busy={update.isPending}
          error={update.error}
          onSubmit={(fields) =>
            update.mutate(fields, { onSuccess: () => setOpen(false) })
          }
          onCancel={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
