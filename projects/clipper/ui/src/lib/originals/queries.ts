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
} from '@projects/clipper-contracts';

import {
  type ClipperClient,
  useClipperClient,
} from '../providers/clipper-service-provider';
import { ClipperServiceError, reach, responseError } from '../service/errors';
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
      const response = await reach(() =>
        client.originals.page({ query, fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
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
      const response = await reach(() =>
        client.originals.games({ fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
  });
}

/** One of the user's originals, deleted or not: null for one that isn't theirs. */
export function originalQuery(client: ClipperClient, clipId: string) {
  return queryOptions({
    queryKey: clipperKeys.originals._ctx.detail(clipId).queryKey,
    queryFn: async ({ signal }): Promise<OriginalDetail | null> => {
      const response = await reach(() =>
        client.originals.get({ params: { clipId }, fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      if (response.status === 404) return null;
      throw responseError(response);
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
      const response = await reach(() =>
        client.originals.url({
          params: { clipId },
          query: { download: 'false' },
          fetchOptions: { signal },
        }),
      );
      if (response.status === 200) return response.body;
      if (response.status === 404 || response.status === 409) return null;
      throw responseError(response);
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
  const response = await reach(() =>
    client.originals.url({
      params: { clipId },
      query: { download: 'true' },
    }),
  );
  if (response.status === 200) return response.body.url;
  if (response.status === 404 || response.status === 409) {
    throw new ClipperServiceError(
      'failed',
      'This original has been deleted.',
      response.status,
    );
  }
  throw responseError(response);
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
      const response = await reach(() =>
        client.originals.edit({ params: { clipId }, body: edit }),
      );
      if (response.status === 202) return response.body;
      throw responseError(response);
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
      const response = await reach(() =>
        client.originals.detect({ params: { clipId } }),
      );
      if (response.status === 202) return response.body;
      throw responseError(response);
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
 * again without it.
 */
export function useDeleteOriginal(clipId: string) {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await reach(() =>
        client.originals.delete({ params: { clipId } }),
      );
      if (response.status === 204 || response.status === 404) return;
      throw responseError(response);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.originals.queryKey,
      });
      queryClient.removeQueries({
        queryKey: clipperKeys.originalUrl(clipId).queryKey,
      });
    },
  });
}
