import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { clipperKeys } from '@projects/clipper-client';

import {
  type LocalCut,
  type LocalEdit,
  type LocalOriginal,
  useClipperLocal,
} from '../providers/clipper-local-provider';

/**
 * The recordings on the device, newest first; never loads without a local source. Local calls don't
 * go over the network, so they run offline too (`networkMode: 'always'`).
 */
export function useLocalOriginals() {
  const local = useClipperLocal();
  return useQuery({
    queryKey: clipperKeys.local._ctx.originals.queryKey,
    queryFn: async (): Promise<LocalOriginal[]> => {
      if (!local) return [];
      try {
        return await local.originals.list();
      } catch (error) {
        // An app's call can reject with a bare string (Tauri's do); the views show `message`.
        throw error instanceof Error ? error : new Error(String(error));
      }
    },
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
        throw new Error(String(error), { cause: error });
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
        throw new Error(String(error), { cause: error });
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: clipperKeys.local.queryKey,
      }),
  });
  return { ...mutation, available: upload !== undefined };
}

/** Cuts part of a recording on the device; the cuts load again with it. */
export function useCutLocalOriginal(id: string) {
  const local = useClipperLocal();
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async (edit: LocalEdit): Promise<LocalCut> => {
      if (!local) throw new Error('There are no recordings on this device.');
      try {
        return await local.originals.cut(id, edit);
      } catch (error) {
        throw new Error(String(error), { cause: error });
      }
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: clipperKeys.local.queryKey,
      }),
  });
}

/** The cuts on the device, newest first; never loads without a local source. */
export function useLocalCuts() {
  const local = useClipperLocal();
  return useQuery({
    queryKey: clipperKeys.local._ctx.cuts.queryKey,
    queryFn: async (): Promise<LocalCut[]> => {
      if (!local) return [];
      try {
        return await local.cuts.list();
      } catch (error) {
        // An app's call can reject with a bare string (Tauri's do); the views show `message`.
        throw error instanceof Error ? error : new Error(String(error));
      }
    },
    enabled: local !== null,
    networkMode: 'always',
    retry: false,
  });
}

/** One cut on the device: undefined while loading, null when it isn't there. */
export function useLocalCut(id: string) {
  const list = useLocalCuts();
  return {
    ...list,
    data:
      list.data === undefined
        ? undefined
        : (list.data.find((cut) => cut.id === id) ?? null),
  };
}

/** Deletes a cut from the device; the cuts load again without it. */
export function useDeleteLocalCut(id: string) {
  const local = useClipperLocal();
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      if (!local) throw new Error('There are no cuts on this device.');
      try {
        await local.cuts.delete(id);
      } catch (error) {
        throw new Error(String(error), { cause: error });
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: clipperKeys.local.queryKey,
      }),
  });
}

/** Shows a cut's file where it is on the device. */
export function useRevealLocalCut(id: string) {
  const local = useClipperLocal();
  return useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      try {
        await local?.cuts.reveal(id);
      } catch (error) {
        throw new Error(String(error), { cause: error });
      }
    },
  });
}

/** Saves a copy of a recording on the device where the user picks. */
export function useSaveLocalOriginalAs(id: string) {
  const local = useClipperLocal();
  return useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      try {
        await local?.originals.saveAs(id);
      } catch (error) {
        throw new Error(String(error), { cause: error });
      }
    },
  });
}

/** Saves a copy of a cut on the device where the user picks. */
export function useSaveLocalCutAs(id: string) {
  const local = useClipperLocal();
  return useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      try {
        await local?.cuts.saveAs(id);
      } catch (error) {
        throw new Error(String(error), { cause: error });
      }
    },
  });
}
