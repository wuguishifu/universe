'use client';

import { CheckIcon, LinkIcon, PencilIcon } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';

import { Button, Input, Label, Spinner, Switch } from '@libs/web-ui';
import { SEGMENT_LIMITS, type Share } from '@projects/clipper-contracts';

import { sharePath } from '../../format';
import { useClipperUi } from '../providers/clipper-ui-provider';

import { DeleteCutButton } from './delete-cut-button';
import { OriginalControls } from './original-controls';
import { useUpdateCut } from './queries';

const MAX_TITLE_LENGTH = SEGMENT_LIMITS.maxTitleLength;

/**
 * The owner's title (click to rename), who can see the cut, its share link, and deleting it (a new
 * cut's KeepNote has that instead), and the original it was cut from while that's there.
 */
export function OwnerControls({ share }: { share: Share }) {
  const { shareOrigin } = useClipperUi();
  return (
    <div className="flex flex-col gap-3">
      <TitleEditor cutId={share.cutId} title={share.title} />
      <div className="flex flex-wrap items-center gap-4">
        <VisibilitySwitch
          cutId={share.cutId}
          isPublic={share.visibility === 'public'}
        />
        {shareOrigin !== null && (
          <CopyLinkButton
            origin={shareOrigin}
            cutId={share.cutId}
            visibilityVersion={share.visibilityVersion}
          />
        )}
        {!share.autoKeepAt && (
          <DeleteCutButton cutId={share.cutId} title={share.title} />
        )}
      </div>
      {share.original && <OriginalControls original={share.original} />}
    </div>
  );
}

function TitleEditor({ cutId, title }: { cutId: string; title: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const update = useUpdateCut(cutId);

  if (!editing) {
    return (
      <div className="flex items-start gap-2">
        <h1 className="text-xl font-semibold text-balance">{title}</h1>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Rename"
          onClick={() => {
            setDraft(title);
            update.reset();
            setEditing(true);
          }}
        >
          <PencilIcon />
        </Button>
      </div>
    );
  }

  const save = (event: FormEvent) => {
    event.preventDefault();
    update.mutate({ title: draft }, { onSuccess: () => setEditing(false) });
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input
          autoFocus
          aria-label="Title"
          value={draft}
          maxLength={MAX_TITLE_LENGTH}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditing(false);
          }}
          className="text-base"
        />
        <Button type="submit" disabled={update.isPending || !draft.trim()}>
          {update.isPending && <Spinner />}
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
      {update.error && (
        <p className="text-sm text-destructive">{update.error.message}</p>
      )}
    </form>
  );
}

function VisibilitySwitch({
  cutId,
  isPublic,
}: {
  cutId: string;
  isPublic: boolean;
}) {
  const update = useUpdateCut(cutId);
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Switch
          id={id}
          checked={isPublic}
          disabled={update.isPending}
          onCheckedChange={(checked) =>
            update.mutate({ visibility: checked ? 'public' : 'private' })
          }
        />
        <Label htmlFor={id} className="text-sm">
          {isPublic ? 'Public: anyone with the link' : 'Private: only you'}
        </Label>
      </div>
      {update.error && (
        <p className="text-sm text-destructive">{update.error.message}</p>
      )}
    </div>
  );
}

/** Copies the link as it is now: it doesn't change who can see the cut. */
function CopyLinkButton({
  origin,
  cutId,
  visibilityVersion,
}: {
  /** clipper-web's origin, or undefined for this page's. */
  origin: string | undefined;
  cutId: string;
  visibilityVersion: number;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={async () => {
          setError(undefined);
          try {
            // Undefined outside a secure context, and writeText rejects when permission is denied.
            await navigator.clipboard.writeText(
              `${origin ?? window.location.origin}${sharePath(cutId, visibilityVersion)}`,
            );
            setCopied(true);
          } catch {
            setError("Couldn't copy the link.");
          }
        }}
      >
        {copied ? <CheckIcon /> : <LinkIcon />}
        {copied ? 'Copied' : 'Copy link'}
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
