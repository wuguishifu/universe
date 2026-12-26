import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import type {
  OriginalDetail,
  Share,
  UpdateCut,
} from '@projects/clipper-contracts';

import { withoutAiCut } from '../originals/view';
import {
  type ClipperClient,
  useClipperClient,
} from '../providers/clipper-service-provider';
import { ClipperServiceError, reachUnless } from '../service/errors';
import { clipperKeys } from '../service/keys';

/**
 * A cut's share page as whoever's asking sees it: null if they can't (it's private and not theirs,
 * or doesn't exist, which look the same).
 */
export function shareQuery(client: ClipperClient, cutId: string) {
  return queryOptions({
    queryKey: clipperKeys.share(cutId).queryKey,
    queryFn: async ({ signal }): Promise<Share | null> => {
      return await reachUnless([404], () =>
        client.cuts.get({ params: { cutId } }, { signal }),
      );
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
      const signed = await reachUnless([404], () =>
        client.cuts.download({ params: { cutId } }),
      );
      if (!signed) {
        throw new ClipperServiceError(
          'failed',
          "This clip can't be downloaded anymore.",
          404,
        );
      }
      try {
        await open(signed.url);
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

/**
 * Renames the cut, rewrites its description, or makes it public or private. The cut's page shows the change at once, and the
 * library (whose cards show both) loads again.
 */
export function useUpdateCut(cutId: string) {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: UpdateCut) => {
      const updated = await reachUnless([404], () =>
        client.cuts.update({ params: { cutId }, body: change }),
      );
      if (!updated) {
        throw new ClipperServiceError(
          'failed',
          "This clip is gone or isn't yours anymore.",
          404,
        );
      }
      return updated;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<Share | null>(
        clipperKeys.share(cutId).queryKey,
        (share) => share && { ...share, ...updated },
      );
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.library.queryKey,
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
      // Already gone (deleted in another window, say) is what was asked for.
      await reachUnless([404], () => client.cuts.delete({ params: { cutId } }));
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
      void queryClient.invalidateQueries({
        queryKey: clipperKeys.share(cutId).queryKey,
        refetchType: 'none',
      });
    },
  });
}
