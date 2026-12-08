import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';

import {
  Clip,
  clipperKeys,
  createClipperQueryClient,
} from '@projects/clipper-ui';

import { AppHeader } from '../../../modules/layout/app-header';
import {
  loadShare,
  mediaBaseUrl,
  requestOrigin,
} from '../../../modules/share/load';
import {
  privateMetadata,
  shareMetadata,
} from '../../../modules/share/metadata';
import { PrivateClip } from '../../../modules/share/private-clip';

type Props = { params: Promise<{ id: string }> };

/**
 * A cut's share page: public to anyone with the link when the cut is public, its owner's alone
 * when it isn't. Link previews (Discord's included) read its metadata; `?v=` is only there to give
 * them a new URL after a visibility change, and is ignored.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const share = await loadShare(id);
  const origin = await requestOrigin();
  // An owner's private cut gets the private preview too: previews come from signed-out crawlers.
  return share?.visibility === 'public'
    ? shareMetadata(share, origin, mediaBaseUrl())
    : privateMetadata(origin);
}

export default async function ClipPage({ params }: Props) {
  const { id } = await params;
  // Already loaded for the metadata: handed to the page as it is, so the browser doesn't load it
  // again until it goes stale (or its URLs expire).
  const queryClient = createClipperQueryClient();
  queryClient.setQueryData(clipperKeys.share(id).queryKey, await loadShare(id));
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        <HydrationBoundary state={dehydrate(queryClient)}>
          <Clip cutId={id} notFound={<PrivateClip cutId={id} />} />
        </HydrationBoundary>
      </main>
    </div>
  );
}
