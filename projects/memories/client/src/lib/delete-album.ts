'use client';

import { ORPCError } from '@orpc/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { albumKeys } from '@libs/photos-library-client';
import type { AlbumMember } from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';

/** Deletes an album, and none of its items. */
export function useDeleteAlbum(albumId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await client.albums.delete({ params: { albumId } });
    },
    onSuccess: () => {
      for (const queryKey of [
        albumKeys.albums(),
        albumKeys.bySlug(),
        albumKeys.item(),
        // What's in no album, and the albums each item is in.
        albumKeys.library(),
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}

/** What deleting an album would do, to confirm it. */
export function describeAlbumDeletion(
  { itemCount }: { itemCount: number },
  members: readonly AlbumMember[],
): string {
  const shared = members.some((member) => member.role !== 'owner');
  const gone = shared ? "It'll be gone for everyone it's shared with. " : '';
  if (itemCount === 0) return `${gone}There's nothing in it.`;
  const where = shared
    ? 'each item stays in the library of whoever uploaded it, and in any other albums'
    : 'it all stays in your library, and in any other albums';
  return `${gone}What's in it isn't deleted: ${where} or threads it's in.`;
}

const MESSAGES: Partial<Record<string, string>> = {
  not_owner: "Only the album's owner can delete it.",
  not_found: 'The album is gone already.',
  UNAUTHORIZED: "You're signed out.",
};

/** What went wrong deleting an album, to show. */
export function describeAlbumDeleteError(error: unknown): string {
  if (error instanceof ORPCError) {
    const message = MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
