'use client';

import { PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { MAX_ALBUM_TITLE_LENGTH } from '@libs/photos-library-contracts';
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

import { useCreateAlbum } from './album-queries';
import { describeAlbumError } from './errors';
import { fromDateInput } from './format';
import { albumHref } from './paths';
import { usePhotosLibrary } from './photos-library-context';

/** Opens a dialog that makes an empty album, then goes to it to upload. */
export function NewAlbumButton() {
  const [open, setOpen] = useState(false);
  // While the album is being made it can't be cancelled: it'll exist anyway, and the page goes to
  // it when it does.
  const [submitting, setSubmitting] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> New album
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!submitting) setOpen(next);
        }}
      >
        <DialogContent showCloseButton={!submitting}>
          {/* Mounted only while open, so it starts empty each time. */}
          {open && (
            <NewAlbumForm
              submitting={submitting}
              setSubmitting={setSubmitting}
              onCancel={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewAlbumForm({
  submitting,
  setSubmitting,
  onCancel,
}: {
  submitting: boolean;
  setSubmitting: (submitting: boolean) => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const { basePath } = usePhotosLibrary();
  const createAlbum = useCreateAlbum();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim()) {
      setError('Give it a title.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const happenedAt = fromDateInput(date) ?? undefined;
      const { slug } = await createAlbum.mutateAsync({ title, happenedAt });
      // Stays submitting: the dialog goes when the album page opens.
      router.push(albumHref(basePath, slug));
    } catch (e) {
      setError(describeAlbumError(e));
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
          maxLength={MAX_ALBUM_TITLE_LENGTH}
          autoComplete="off"
          autoFocus
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="new-album-date">
          Date{' '}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Input
          id="new-album-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <p className="text-sm text-muted-foreground">
          Albums are sorted by this. Left empty, it&apos;s sorted as today.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={submitting}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create album'}
        </Button>
      </DialogFooter>
    </form>
  );
}
