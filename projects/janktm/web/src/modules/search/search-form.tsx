'use client';

import { cn } from 'cn';
import { SearchIcon } from 'lucide-react';
import Form from 'next/form';
import { useFormStatus } from 'react-dom';

import { Button, Input, Spinner } from '@libs/web-ui';
import type { SearchChannel } from '@projects/janktm-contracts';

/**
 * A plain GET form, so a search is a URL (`/search?q=...&channel=...`) that can be shared or
 * reloaded, and the results are rendered on the server.
 */
export function SearchForm({
  q,
  channelId,
  channels,
}: {
  q: string;
  channelId: string | undefined;
  channels: SearchChannel[];
}) {
  return (
    <Form
      action="/search"
      // Remounts the fields when the URL changes (back/forward), so they show its search.
      key={`${q}:${channelId ?? ''}`}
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
          className={cn(
            'h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30',
            'sm:w-48',
          )}
        >
          <option value="">All channels</option>
          {channels.map((channel) => (
            <option key={channel.id} value={channel.id}>
              #{channel.name}
            </option>
          ))}
        </select>
      )}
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
