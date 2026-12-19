'use client';

import { PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button, Dialog, DialogContent, DialogTrigger } from '@libs/web-ui';
import { type ThreadFields, useCreateThread } from '@projects/memories-client';

import { threadHref } from './paths';
import { ThreadForm } from './thread-form';

/** Makes an empty thread, then goes to it to upload. */
export function NewThreadButton() {
  const router = useRouter();
  const create = useCreateThread();
  const [open, setOpen] = useState(false);
  // Once it's made, the dialog stays until the thread's page opens.
  const busy = create.isPending || create.isSuccess;

  const submit = async (fields: ThreadFields) => {
    try {
      const { id } = await create.mutateAsync(fields);
      router.push(threadHref(id));
    } catch {
      // The form says why.
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        create.reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <PlusIcon /> New thread
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={!busy}>
        <ThreadForm
          title="New thread"
          description="It starts empty, and only you can see it. Upload screenshots to it next."
          submitLabel="Create thread"
          busyLabel="Creating…"
          busy={busy}
          error={create.error}
          onSubmit={(fields) => void submit(fields)}
          onCancel={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
