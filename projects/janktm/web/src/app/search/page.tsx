import { Suspense } from 'react';

import { loadSearchChannels } from '../../modules/janktm-service/search';
import {
  ImageResults,
  ImageResultsSkeleton,
} from '../../modules/search/image-results';
import { SearchForm } from '../../modules/search/search-form';
import {
  ALL_CHANNELS,
  parseSearchMode,
} from '../../modules/search/search-modes';
import {
  SearchResults,
  SearchResultsSkeleton,
} from '../../modules/search/search-results';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const single = (value: string | string[] | undefined) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** Behind sign-in (see proxy.ts). */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const q = single(params.q);
  const channel = single(params.channel);
  const channelId = channel === ALL_CHANNELS ? undefined : channel;
  const mode = parseSearchMode(single(params.mode));
  const channels = await loadSearchChannels();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6 space-y-1">
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          Search
        </h1>
        <p className="text-muted-foreground">
          Discord messages and images, found by what they mean rather than the
          exact words.
        </p>
      </div>
      <SearchForm
        q={q ?? ''}
        channelId={channelId}
        mode={mode}
        channels={channels.ok ? channels.channels : []}
      />
      {q && (
        <div className="mt-8">
          {mode === 'images' ? (
            <Suspense
              key={`${q}:${channelId ?? ''}:${mode}`}
              fallback={<ImageResultsSkeleton />}
            >
              <ImageResults q={q} channelId={channelId} />
            </Suspense>
          ) : (
            <Suspense
              key={`${q}:${channelId ?? ''}:${mode}`}
              fallback={<SearchResultsSkeleton />}
            >
              <SearchResults q={q} channelId={channelId} mode={mode} />
            </Suspense>
          )}
        </div>
      )}
    </main>
  );
}
