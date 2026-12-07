'use client';

import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { ConvexError } from 'convex/values';
import { CheckIcon, LinkIcon, PencilIcon } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';

import { Button, Input, Label, Spinner, Switch } from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { sharePath } from './site';

type Share = NonNullable<FunctionReturnType<typeof api.clipper.share.get>>;

/** As long as a title can be (MAX_TITLE_LENGTH in convex/clipper/library.ts). */
const MAX_TITLE_LENGTH = 100;

const MESSAGES: Record<string, string> = {
  invalid_title: `A title needs 1 to ${MAX_TITLE_LENGTH} characters.`,
  // Also what Convex says for a cut that's no longer this user's.
  not_found: "This clip is gone or isn't yours anymore.",
  unauthenticated: "You're signed out.",
  forbidden: "You don't have access to Clipper anymore.",
};

/** A message for an error from convex/clipper/library.ts, or `fallback`. */
function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    const code =
      typeof data === 'object' && data !== null && 'code' in data
        ? String(data.code)
        : null;
    if (code && MESSAGES[code]) return MESSAGES[code];
  }
  return fallback;
}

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
  const rename = useMutation(api.clipper.library.rename);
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
    try {
      await rename({ cutId, title: draft });
      setEditing(false);
    } catch (e) {
      setError(errorMessage(e, "Couldn't rename it. Try again."));
    } finally {
      setSaving(false);
    }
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
  const setVisibility = useMutation(api.clipper.library.setVisibility);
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
            try {
              await setVisibility({
                cutId,
                visibility: checked ? 'public' : 'private',
              });
            } catch (e) {
              setError(
                errorMessage(e, "Couldn't change who can see it. Try again."),
              );
            } finally {
              setSaving(false);
            }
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
