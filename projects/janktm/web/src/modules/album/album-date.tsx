'use client';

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

import { useSetAlbumDate } from './album-queries';
import { describeAlbumError } from './errors';
import { formatDay, fromDateInput, toDateInput } from './format';

type DatedAlbum = {
  id: string;
  title: string;
  happenedAt: number | null;
  /** The first item's date, offered when there's no `happenedAt` yet. */
  startAt: number | null;
};

/** Shows the album's date (`happenedAt`, which albums are sorted by) and opens a dialog to change it. */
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
        {album.happenedAt === null ? 'Set date' : formatDay(album.happenedAt)}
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
  const setAlbumDate = useSetAlbumDate();
  const initial = album.happenedAt ?? album.startAt;
  const [date, setDate] = useState(
    initial === null ? '' : toDateInput(initial),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (happenedAt: number | null) => {
    setError(null);
    setSaving(true);
    try {
      await setAlbumDate.mutateAsync({ albumId: album.id, happenedAt });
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
        const happenedAt = fromDateInput(date);
        if (happenedAt === null) {
          setError('Pick a date.');
          return;
        }
        void save(happenedAt);
      }}
    >
      <DialogHeader>
        <DialogTitle>Album date</DialogTitle>
        <DialogDescription>
          {album.happenedAt === null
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
        {album.happenedAt !== null && (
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
