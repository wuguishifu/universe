'use client';

import { SearchIcon } from 'lucide-react';
import Form from 'next/form';
import { useFormStatus } from 'react-dom';

import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from '@libs/web-ui';
import type { SearchChannel } from '@projects/janktm-contracts';

import {
  ALL_CHANNELS,
  SEARCH_MODE_OPTIONS,
  type SearchPageMode,
} from './search-modes';

/** The trigger's own size variant sets its height, so the override has to match that variant. */
const selectTriggerClassName = 'w-full data-[size=default]:h-10';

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
  mode: SearchPageMode;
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
        placeholder={
          mode === 'images'
            ? 'What was in the picture…'
            : 'What was that conversation about…'
        }
        aria-label={mode === 'images' ? 'Search images' : 'Search messages'}
        autoFocus={!q}
        className="h-10 flex-1 text-base md:text-base"
      />
      {channels.length > 1 && (
        <Select name="channel" defaultValue={channelId ?? ALL_CHANNELS}>
          <SelectTrigger
            aria-label="Channel"
            className={`${selectTriggerClassName} sm:w-48`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_CHANNELS}>All channels</SelectItem>
            {channels.map((channel) => (
              <SelectItem key={channel.id} value={channel.id}>
                #{channel.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Select name="mode" defaultValue={mode}>
        <SelectTrigger
          aria-label="Search for"
          title="Best matches mixes conversations and single messages; Images finds pictures by what they show"
          className={`${selectTriggerClassName} sm:w-40`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SEARCH_MODE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
