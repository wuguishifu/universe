'use client';

import { useMutation } from 'convex/react';
import { PencilIcon } from 'lucide-react';
import { useState } from 'react';

import { Button, Input } from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { errorMessage } from './format';
import type { PartyPlayer } from './types';

/** "Playing as Bo · switch", where tapping the name renames you in place. */
export function MyName({
  me,
  onSwitch,
}: {
  me: PartyPlayer;
  onSwitch: () => void;
}) {
  const rename = useMutation(api.game.players.rename);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = () => {
    setDraft(null);
    setError(null);
  };

  const save = async (name: string) => {
    if (name.trim() === me.name) return cancel();
    setError(null);
    setSaving(true);
    try {
      await rename({ playerId: me._id, name });
      setDraft(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  if (draft === null) {
    return (
      <p className="text-sm opacity-80">
        Playing as{' '}
        <Button
          variant="link"
          onClick={() => setDraft(me.name)}
          className="h-auto gap-1 p-0 font-semibold"
          aria-label={`Playing as ${me.name}, rename`}
        >
          {me.name}
          <PencilIcon className="size-3" />
        </Button>
        {' · '}
        <Button variant="link" onClick={onSwitch} className="h-auto p-0">
          switch
        </Button>
      </p>
    );
  }

  return (
    <form
      className="space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) void save(draft);
      }}
    >
      <div className="flex items-center gap-1.5">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && cancel()}
          aria-label="Your name"
          autoFocus
          autoComplete="off"
          className="font-semibold"
        />
        <Button type="submit" disabled={saving || !draft.trim()}>
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={cancel}>
          Cancel
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
