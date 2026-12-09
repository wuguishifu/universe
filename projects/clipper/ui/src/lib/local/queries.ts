import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  type ClipperLocalSource,
  type LocalOriginal,
  useClipperLocal,
} from '../providers/clipper-local-provider';
import { clipperKeys } from '../service/keys';

/**
 * Loads what's on the device again whenever the app says it changed. Local calls don't go over the
 * network, so they run offline too (`networkMode: 'always'`).
 */
function useLocalChanges(local: ClipperLocalSource | null) {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      local?.subscribe(
        () =>
          void queryClient.invalidateQueries({
            queryKey: clipperKeys.local.queryKey,
          }),
      ),
    [local, queryClient],
  );
}

/** The recordings on the device, newest first; never loads without a local source. */
export function useLocalOriginals() {
  const local = useClipperLocal();
  useLocalChanges(local);
  return useQuery({
    queryKey: clipperKeys.local._ctx.originals.queryKey,
    queryFn: (): Promise<LocalOriginal[]> =>
      local ? local.originals.list() : Promise.resolve([]),
    enabled: local !== null,
    networkMode: 'always',
    retry: false,
  });
}

/** One recording on the device: undefined while loading, null when it isn't there. */
export function useLocalOriginal(id: string) {
  const list = useLocalOriginals();
  return {
    ...list,
    data:
      list.data === undefined
        ? undefined
        : (list.data.find((original) => original.id === id) ?? null),
  };
}

/** Deletes a recording from the device; the list loads again without it. */
export function useDeleteLocalOriginal(id: string) {
  const local = useClipperLocal();
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      if (!local) throw new Error('There are no recordings on this device.');
      try {
        await local.originals.delete(id);
      } catch (error) {
        throw new Error(String(error));
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: clipperKeys.local.queryKey,
      }),
  });
}

/** Uploads a recording on the device, when the app can upload now. */
export function useUploadLocalOriginal(id: string) {
  const local = useClipperLocal();
  const queryClient = useQueryClient();
  const upload = local?.originals.upload;
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      if (!upload) throw new Error("Can't upload right now.");
      try {
        await upload(id);
      } catch (error) {
        throw new Error(String(error));
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: clipperKeys.local.queryKey,
      }),
  });
  return { ...mutation, available: upload !== undefined };
}
