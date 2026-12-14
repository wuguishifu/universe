'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { albumKeys, expect } from '@libs/photos-library-client';

import { useMemoriesService } from './memories-service';

/**
 * Under the library's keys, so refreshing the whole library (the web's live events do on reconnect)
 * refetches them too. No live event is about members: the list is fetched again each time it's shown.
 */
const membersKey = (albumId: string) =>
  [...albumKeys.all, 'members', albumId] as const;

/** The album's owner and members, owner first. Fetched again each time it's shown. */
export function useAlbumMembers(albumId: string, { enabled = true } = {}) {
  const { client, userId } = useMemoriesService();
  return useQuery({
    queryKey: membersKey(albumId),
    queryFn: async () =>
      expect(await client.albums.members({ params: { albumId } }), 200),
    enabled: enabled && userId !== null,
    staleTime: 0,
  });
}

export function useAddMember(albumId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) =>
      expect(
        await client.albums.addMember({ params: { albumId, userId } }),
        200,
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: membersKey(albumId) }),
  });
}

/** Removes a member, or the viewer themselves (leaving the album). */
export function useRemoveMember(albumId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      expect(
        await client.albums.removeMember({ params: { albumId, userId } }),
        204,
      );
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: membersKey(albumId) }),
        queryClient.invalidateQueries({ queryKey: albumKeys.albums() }),
      ]),
  });
}
