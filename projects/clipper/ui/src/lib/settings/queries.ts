import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  ClipperSettings,
  UpdateClipperSettings,
} from '@projects/clipper-contracts';

import { useClipperClient } from '../providers/clipper-service-provider';
import { reach, responseError } from '../service/errors';
import { clipperKeys } from '../service/keys';

/** The signed-in user's settings, with the defaults for any they haven't changed. */
export function useClipperSettings() {
  const client = useClipperClient();
  return useQuery({
    queryKey: clipperKeys.settings.queryKey,
    queryFn: async ({ signal }): Promise<ClipperSettings> => {
      const response = await reach(() =>
        client.settings.get({ fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
  });
}

/**
 * Changes some settings. The change shows at once, and is undone if the service refuses it; either
 * way, what the service has is loaded again.
 */
export function useUpdateClipperSettings() {
  const client = useClipperClient();
  const queryClient = useQueryClient();
  const { queryKey } = clipperKeys.settings;
  return useMutation({
    mutationFn: async (change: UpdateClipperSettings) => {
      const response = await reach(() =>
        client.settings.update({ body: change }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<ClipperSettings>(queryKey);
      if (before) {
        queryClient.setQueryData<ClipperSettings>(queryKey, {
          ...before,
          ...change,
        });
      }
      return { before };
    },
    onError: (_error, _change, context) => {
      if (context?.before) queryClient.setQueryData(queryKey, context.before);
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKey, settings),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
}
