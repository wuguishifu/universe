'use client';

import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

/** Matches `create`'s limit in convex/album/albums.ts. */
const MAX_TITLE_LENGTH = 200;

const ERROR_MESSAGES: Partial<Record<string, string>> = {
  empty_title: 'Give it a title.',
  title_too_long: 'That title is too long.',
  unauthenticated: "You're signed out.",
  forbidden: "You can't make albums.",
};

/** Opens a dialog that makes an empty album, then goes to it to upload. */
export function NewAlbumButton() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> New album
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          {/* Mounted only while open, so it starts empty each time. */}
          {open && <NewAlbumForm onCancel={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewAlbumForm({ onCancel }: { onCancel: () => void }) {
  const router = useRouter();
  const createAlbum = useMutation(api.album.albums.create);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!title.trim()) {
      setError('Give it a title.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const { slug } = await createAlbum({ title });
      // Stays submitting: the dialog goes when the album page opens.
      router.push(`/album/${slug}`);
    } catch (e) {
      setError(describeError(e));
      setSubmitting(false);
    }
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>New album</DialogTitle>
        <DialogDescription>
          It starts empty. Upload photos and videos to it next.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="new-album-title">Title</Label>
        <Input
          id="new-album-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="2026-11-26 Thanksgiving"
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          autoFocus
          aria-invalid={error !== null}
          aria-describedby={error ? 'new-album-error' : undefined}
        />
        {error && (
          <p
            id="new-album-error"
            role="alert"
            className="text-sm font-medium text-destructive"
          >
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create album'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function describeError(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    const code =
      typeof data === 'object' && data !== null && 'code' in data
        ? data.code
        : undefined;
    const message = typeof code === 'string' && ERROR_MESSAGES[code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
