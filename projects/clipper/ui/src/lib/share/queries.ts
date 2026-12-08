import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import type { Share, UpdateCut } from '@projects/clipper-contracts';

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

export function useShare(cutId: string) {
  const client = useClipperClient();
  return useQuery(shareQuery(client, cutId));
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
    },
  });
}
