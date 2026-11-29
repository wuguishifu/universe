'use client';

import { useMutation } from 'convex/react';
import { CalendarIcon } from 'lucide-react';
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
import { api, type Id } from '@platform/convex-contracts';

import { describeAlbumError } from './errors';
import { formatDay, fromDateInput, toDateInput } from './format';

type DatedAlbum = {
  id: Id<'albumAlbums'>;
  title: string;
  createdAt: number | null;
  /** The first item's date, offered when there's no `createdAt` yet. */
  startAt: number | null;
};

/** Shows the album's date (`createdAt`, which albums are sorted by) and opens a dialog to change it. */
export function AlbumDateButton({
  album,
  className,
}: {
  album: DatedAlbum;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        variant="outline"
        size="lg"
        className={className}
        onClick={() => setOpen(true)}
      >
        <CalendarIcon data-icon="inline-start" />
        {album.createdAt === null ? 'Set date' : formatDay(album.createdAt)}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          {/* Mounted only while open, so it starts from the album's date each time. */}
          {open && (
            <AlbumDateForm album={album} onDone={() => setOpen(false)} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AlbumDateForm({
  album,
  onDone,
}: {
  album: DatedAlbum;
  onDone: () => void;
}) {
  const setCreatedAt = useMutation(api.album.albums.setCreatedAt);
  const initial = album.createdAt ?? album.startAt;
  const [date, setDate] = useState(
    initial === null ? '' : toDateInput(initial),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (createdAt: number | null) => {
    setError(null);
    setSaving(true);
    try {
      await setCreatedAt({ albumId: album.id, createdAt });
      onDone();
    } catch (e) {
      setError(describeAlbumError(e));
      setSaving(false);
    }
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const createdAt = fromDateInput(date);
        if (createdAt === null) {
          setError('Pick a date.');
          return;
        }
        void save(createdAt);
      }}
    >
      <DialogHeader>
        <DialogTitle>Album date</DialogTitle>
        <DialogDescription>
          {album.createdAt === null
            ? "Albums are sorted by this date. Until it's set, this one is sorted by when it was made."
            : 'Albums are sorted by this date.'}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="album-date">Date</Label>
        <Input
          id="album-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          autoFocus
        />
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        {album.createdAt !== null && (
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            disabled={saving}
            onClick={() => void save(null)}
          >
            Clear
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  );
}
