'use client';

import { CheckIcon, LinkIcon, PencilIcon } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';

import { Button, Input, Label, Spinner, Switch } from '@libs/web-ui';
import { SEGMENT_LIMITS, type Share } from '@projects/clipper-contracts';

import { updateCut } from './actions';
import { sharePath } from './site';

const MAX_TITLE_LENGTH = SEGMENT_LIMITS.maxTitleLength;

/** The owner's title (click to rename), who can see the cut, and its share link. */
export function OwnerControls({ share }: { share: Share }) {
  return (
    <div className="flex flex-col gap-3">
      <TitleEditor cutId={share.cutId} title={share.title} />
      <div className="flex flex-wrap items-center gap-4">
        <VisibilitySwitch
          cutId={share.cutId}
          isPublic={share.visibility === 'public'}
        />
        <CopyLinkButton
          cutId={share.cutId}
          visibilityVersion={share.visibilityVersion}
        />
      </div>
    </div>
  );
}

function TitleEditor({ cutId, title }: { cutId: string; title: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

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
            setError(undefined);
            setEditing(true);
          }}
        >
          <PencilIcon />
        </Button>
      </div>
    );
  }

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    const result = await updateCut({ cutId, change: { title: draft } });
    setSaving(false);
    if (result.ok) setEditing(false);
    else setError(result.message);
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
        <Button type="submit" disabled={saving || !draft.trim()}>
          {saving && <Spinner />}
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Switch
          id={id}
          checked={isPublic}
          disabled={saving}
          onCheckedChange={async (checked) => {
            setSaving(true);
            setError(undefined);
            const result = await updateCut({
              cutId,
              change: { visibility: checked ? 'public' : 'private' },
            });
            setSaving(false);
            if (!result.ok) setError(result.message);
          }}
        />
        <Label htmlFor={id} className="text-sm">
          {isPublic ? 'Public: anyone with the link' : 'Private: only you'}
        </Label>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** Copies the link as it is now: it doesn't change who can see the cut. */
function CopyLinkButton({
  cutId,
  visibilityVersion,
}: {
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
              `${window.location.origin}${sharePath(cutId, visibilityVersion)}`,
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
