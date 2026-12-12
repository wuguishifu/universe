import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import type {
  CutTranscript,
  OriginalDetail,
  Share,
  UpdateCut,
} from '@projects/clipper-contracts';

import { withoutAiCut } from '../originals/view';
import {
  type ClipperClient,
  useClipperClient,
} from '../providers/clipper-service-provider';
import { ClipperServiceError, reach, responseError } from '../service/errors';
import { clipperKeys } from '../service/keys';

/**
 * A cut's share page as whoever's asking sees it: null if they can't (it's private and not theirs,
 * or doesn't exist, which look the same).
 */
export function shareQuery(client: ClipperClient, cutId: string) {
  return queryOptions({
    queryKey: clipperKeys.share(cutId).queryKey,
    queryFn: async ({ signal }): Promise<Share | null> => {
      const response = await reach(() =>
        client.cuts.get({ params: { cutId }, fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      if (response.status === 404) return null;
      throw responseError(response);
    },
  });
}

/**
 * Saves the cut: asks for a URL that downloads it under its title, and hands it to `open`. Anyone
 * who can see the cut can download it; the service says when they can't. Fails when either does,
 * so whoever clicked Download hears why.
 */
export function useDownloadCut(
  cutId: string,
  open: (url: string) => void | Promise<void>,
) {
  const client = useClipperClient();
  return useMutation({
    mutationFn: async () => {
      const response = await reach(() =>
        client.cuts.download({ params: { cutId } }),
      );
      if (response.status === 404) {
        throw new ClipperServiceError(
          'failed',
          "This clip can't be downloaded anymore.",
          response.status,
        );
      }
      if (response.status !== 200) throw responseError(response);
      try {
        await open(response.body.url);
      } catch {
        throw new ClipperServiceError('failed', "Couldn't open the download.");
      }
    },
  });
}

export function useShare(cutId: string) {
  const client = useClipperClient();
  return useQuery(shareQuery(client, cutId));
}

/** While it's being indexed, the transcript is asked for again this often, to show it once it's in. */
const INDEXING_REFRESH_MS = 15_000;

/**
 * What's said in the signed-in user's cut, and where indexing it is: null for a cut that isn't
 * theirs. Asked for again every so often while it's being transcribed.
 */
export function useCutTranscript(cutId: string) {
  const client = useClipperClient();
  return useQuery({
    queryKey: clipperKeys.transcript(cutId).queryKey,
    queryFn: async ({ signal }): Promise<CutTranscript | null> => {
      const response = await reach(() =>
        client.cuts.transcript({ params: { cutId }, fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      if (response.status === 404) return null;
      throw responseError(response);
    },
    refetchInterval: (query) =>
      query.state.data?.index === 'transcribing' ||
      query.state.data?.index === 'indexing'
        ? INDEXING_REFRESH_MS
        : false,
  });
}

/**
 * Renames the cut, or makes it public or private. The cut's page shows the change at once, and the
 * library (whose cards show both) loads again.
 */
export function useUpdateCut(cutId: string) {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: UpdateCut) => {
      const response = await reach(() =>
        client.cuts.update({ params: { cutId }, body: change }),
      );
      if (response.status === 200) return response.body;
      if (response.status === 404) {
        throw new ClipperServiceError(
          'failed',
          "This clip is gone or isn't yours anymore.",
          404,
        );
      }
      throw responseError(response);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<Share | null>(
        clipperKeys.share(cutId).queryKey,
        (share) => share && { ...share, ...updated },
      );
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.library.queryKey,
      });
      // A rename embeds the cut again, which its index status shows.
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.transcript(cutId).queryKey,
      });
    },
  });
}

/**
 * Deletes the cut for good. The library, the user's profile and the originals load again without
 * it, and it's off its original's timeline at once. The cut's own page isn't loaded again while
 * it's showing (whoever deleted it is about to leave it), only the next time it opens.
 */
export function useDeleteCut(cutId: string) {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await reach(() =>
        client.cuts.delete({ params: { cutId } }),
      );
      // Already gone (deleted in another window, say) is what was asked for.
      if (response.status === 204 || response.status === 404) return;
      throw responseError(response);
    },
    onSuccess: () => {
      queryClient.setQueriesData<OriginalDetail | null>(
        { queryKey: clipperKeys.originals._ctx.detail._def },
        (original) => original && withoutAiCut(original, cutId),
      );
      for (const queryKey of [
        clipperKeys.library.queryKey,
        clipperKeys.user._def,
        clipperKeys.originals.queryKey,
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      for (const { queryKey } of [
        clipperKeys.share(cutId),
        clipperKeys.transcript(cutId),
      ]) {
        void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
      }
    },
  });
}
