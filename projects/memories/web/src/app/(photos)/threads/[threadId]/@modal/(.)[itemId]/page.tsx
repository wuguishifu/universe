import { ThreadItemViewer } from '../../../../../../modules/threads/thread-item-viewer';

/** An item opened from the thread, which stays rendered underneath. */
export default async function ThreadItemModal({
  params,
}: {
  params: Promise<{ threadId: string; itemId: string }>;
}) {
  const { threadId, itemId } = await params;
  return <ThreadItemViewer threadId={threadId} itemId={itemId} mode="modal" />;
}
