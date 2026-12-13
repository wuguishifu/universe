import { ItemViewer } from '@libs/photos-library-web';

/** An item opened from the album's grid, which stays rendered underneath. */
export default async function ItemModal({
  params,
}: {
  params: Promise<{ slug: string; itemId: string }>;
}) {
  const { slug, itemId } = await params;
  return <ItemViewer slug={slug} itemId={itemId} mode="modal" />;
}
