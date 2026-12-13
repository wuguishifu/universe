import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { redirect } from 'next/navigation';

import { ItemViewer } from '../../../../modules/album/item-viewer';
import { janktmServiceClient } from '../../../../modules/janktm-service/janktm-service-client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An item loaded directly (a shared link, or a refresh); from the grid, @modal shows it instead.
 * Links from before the album moved to janktm-service carry the item's old ID, and are sent on.
 */
export default async function ItemPage({
  params,
}: {
  params: Promise<{ slug: string; itemId: string }>;
}) {
  const { slug, itemId } = await params;
  if (!UUID.test(itemId)) {
    const found = await legacyItem(itemId);
    if (found) redirect(`/album/${found.albumSlug}/${found.itemId}`);
  }
  return <ItemViewer slug={slug} itemId={itemId} mode="page" />;
}

async function legacyItem(
  legacyId: string,
): Promise<{ itemId: string; albumSlug: string } | null> {
  const token = await convexAuthNextjsToken();
  if (!token) return null;
  try {
    const response = await janktmServiceClient(token).items.legacy({
      params: { legacyId },
    });
    return response.status === 200 ? response.body : null;
  } catch {
    // The viewer says the item isn't available.
    return null;
  }
}
