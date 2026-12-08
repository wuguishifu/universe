import type { Metadata } from 'next';

import { AppHeader } from '../../../modules/layout/app-header';
import { ClipView } from '../../../modules/share/clip-view';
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
  const share = await loadShare(id);
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        {share ? <ClipView share={share} /> : <PrivateClip cutId={id} />}
      </main>
    </div>
  );
}
