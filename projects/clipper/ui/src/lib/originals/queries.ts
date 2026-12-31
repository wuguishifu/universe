import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import type {
  CreateEdit,
  OriginalDetail,
  OriginalGames,
  OriginalsPage,
  OriginalUrl,
  Share,
} from '@projects/clipper-contracts';

import {
  type ClipperClient,
  useClipperClient,
} from '../providers/clipper-service-provider';
import { ClipperServiceError, reach, reachUnless } from '../service/errors';
import { clipperKeys } from '../service/keys';

import type { OriginalsView } from './view';

/** While an original is being cut, it's asked for again this often, to show the cut once it's up. */
const CUTTING_REFRESH_MS = 3_000;
/** While an original is still in the pipeline, it's asked for again this often. */
const PROCESSING_REFRESH_MS = 15_000;
/** While auto detect looks at an original, it's asked for again this often. */
const DETECTING_REFRESH_MS = 3_000;

/** A page of the signed-in user's originals that are still uploaded, as `view` picks it. */
export function originalsPageQuery(client: ClipperClient, view: OriginalsView) {
  const query = { page: view.page, game: view.game };
  return queryOptions({
    queryKey: clipperKeys.originals._ctx.page(query).queryKey,
    queryFn: async ({ signal }): Promise<OriginalsPage> => {
      return await reach(() => client.originals.page({ query }, { signal }));
    },
  });
}

/**
 * The page for `view`. While another view loads, the last one's stays (`isPlaceholderData`). While
 * any of it is in the pipeline or being cut, it's loaded again every so often.
 */
export function useOriginalsPage(view: OriginalsView) {
  const client = useClipperClient();
  return useQuery({
    ...originalsPageQuery(client, view),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.originals.some(
        ({ status }) =>
          status === 'processing' ||
          status === 'cutting' ||
          status === 'detecting',
      )
        ? PROCESSING_REFRESH_MS
        : false,
  });
}

/** The games the user has originals of, for the list's picker. */
export function useOriginalGames() {
  const client = useClipperClient();
  return useQuery({
    queryKey: clipperKeys.originals._ctx.games.queryKey,
    queryFn: async ({ signal }): Promise<OriginalGames> => {
      return await reach(() => client.originals.games(undefined, { signal }));
    },
  });
}

/** One of the user's originals, deleted or not: null for one that isn't theirs. */
export function originalQuery(client: ClipperClient, clipId: string) {
  return queryOptions({
    queryKey: clipperKeys.originals._ctx.detail(clipId).queryKey,
    queryFn: async ({ signal }): Promise<OriginalDetail | null> => {
      return await reachUnless([404], () =>
        client.originals.get({ params: { clipId } }, { signal }),
      );
    },
  });
}

/**
 * The original, loaded again every so often while it's being cut, auto detected, or is still in
 * the pipeline.
 */
export function useOriginal(clipId: string) {
  const client = useClipperClient();
  return useQuery({
    ...originalQuery(client, clipId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'cutting') return CUTTING_REFRESH_MS;
      if (status === 'detecting') return DETECTING_REFRESH_MS;
      if (status === 'processing') return PROCESSING_REFRESH_MS;
      return false;
    },
  });
}

/**
 * The URL to play the original from: null once it's been deleted. It lasts for hours, so it's
 * kept as it is (a new one would reload the video) until `refetch` asks for another, after the
 * video fails to load.
 */
export function useOriginalUrl(clipId: string, enabled: boolean) {
  const client = useClipperClient();
  return useQuery({
    queryKey: clipperKeys.originalUrl(clipId).queryKey,
    queryFn: async ({ signal }): Promise<OriginalUrl | null> => {
      return await reachUnless([404, 409], () =>
        client.originals.url(
          {
            params: { clipId },
            query: { download: 'false' },
          },
          { signal },
        ),
      );
    },
    enabled,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

/**
 * Saves the original: asks for a URL that downloads it under its game and recording time, and
 * hands it to `open`. Fails when either does, so whoever clicked Download hears why.
 */
export function useDownloadOriginal(
  clipId: string,
  open: (url: string) => void | Promise<void>,
) {
  const client = useClipperClient();
  return useMutation({
    mutationFn: async () => {
      const url = await downloadUrl(client, clipId);
      try {
        await open(url);
      } catch {
        throw new ClipperServiceError('failed', "Couldn't open the download.");
      }
    },
  });
}

async function downloadUrl(
  client: ClipperClient,
  clipId: string,
): Promise<string> {
  const signed = await reachUnless([404, 409], () =>
    client.originals.url({
      params: { clipId },
      query: { download: 'true' },
    }),
  );
  if (!signed) {
    throw new ClipperServiceError('failed', 'This original has been deleted.');
  }
  return signed.url;
}

/**
 * Cuts the original by hand, or tries a failed cut again. The editor shows its progress at once;
 * the list of originals loads again, to show it's being cut.
 */
export function useEditOriginal(clipId: string) {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (edit: CreateEdit) => {
      return await reach(() =>
        client.originals.edit({ params: { clipId }, body: edit }),
      );
    },
    onSuccess: (original) => {
      queryClient.setQueryData(
        clipperKeys.originals._ctx.detail(clipId).queryKey,
        original,
      );
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.originals.queryKey,
      });
    },
  });
}

/**
 * Asks AI where the original's moments are, or again after that failed. The editor shows its
 * progress at once, and the list of originals loads again, to show it.
 */
export function useDetectOriginal(clipId: string) {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      return await reach(() => client.originals.detect({ params: { clipId } }));
    },
    onSuccess: (original) => {
      queryClient.setQueryData(
        clipperKeys.originals._ctx.detail(clipId).queryKey,
        original,
      );
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.originals._ctx.page._def,
      });
    },
  });
}

/**
 * Deletes the original without cutting it. Already gone is what was asked for. The list loads
 * again without it, and the pages of the cuts made from it stop offering it at once.
 */
export function useDeleteOriginal(clipId: string) {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await reachUnless([404], () =>
        client.originals.delete({ params: { clipId } }),
      );
    },
    onSuccess: async () => {
      const queryKey = clipperKeys.share._def;
      // A load that started before it was deleted would say it's still there.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueriesData<Share | null>({ queryKey }, (share) =>
        share?.original?.clipId === clipId
          ? { ...share, original: null }
          : share,
      );
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.originals.queryKey,
      });
      queryClient.removeQueries({
        queryKey: clipperKeys.originalUrl(clipId).queryKey,
      });
    },
    // It can be busy now (being cut in another window, say), or be gone with the answer lost.
    onError: () => {
      for (const queryKey of [
        clipperKeys.share._def,
        clipperKeys.originals.queryKey,
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}
