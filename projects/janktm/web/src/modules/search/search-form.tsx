'use client';

import { cn } from 'cn';
import { SearchIcon } from 'lucide-react';
import Form from 'next/form';
import { useFormStatus } from 'react-dom';

import { Button, Input, Spinner } from '@libs/web-ui';
import type { SearchChannel, SearchMode } from '@projects/janktm-contracts';

import { SEARCH_MODE_OPTIONS } from './search-modes';

const selectClassName =
  'h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';

/**
 * A plain GET form, so a search is a URL (`/search?q=...&channel=...&mode=...`) that can be
 * shared or reloaded, and the results are rendered on the server.
 */
export function SearchForm({
  q,
  channelId,
  mode,
  channels,
}: {
  q: string;
  channelId: string | undefined;
  mode: SearchMode;
  channels: SearchChannel[];
}) {
  return (
    <Form
      action="/search"
      // Remounts the fields when the URL changes (back/forward), so they show its search.
      key={`${q}:${channelId ?? ''}:${mode}`}
      className="flex flex-col gap-2 sm:flex-row"
    >
      <Input
        name="q"
        type="search"
        defaultValue={q}
        required
        maxLength={500}
        placeholder="What was that conversation about…"
        aria-label="Search messages"
        autoFocus={!q}
        className="h-10 flex-1 text-base md:text-base"
      />
      {channels.length > 1 && (
        <select
          name="channel"
          defaultValue={channelId ?? ''}
          aria-label="Channel"
          className={cn(selectClassName, 'sm:w-48')}
        >
          <option value="">All channels</option>
          {channels.map((channel) => (
            <option key={channel.id} value={channel.id}>
              #{channel.name}
            </option>
          ))}
        </select>
      )}
      <select
        name="mode"
        defaultValue={mode}
        aria-label="Search for"
        title="Best matches mixes conversations and single messages"
        className={cn(selectClassName, 'sm:w-40')}
      >
        {SEARCH_MODE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <SubmitButton />
    </Form>
  );
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" className="h-10 px-4" disabled={pending}>
      {pending ? <Spinner /> : <SearchIcon />}
      Search
    </Button>
  );
}
