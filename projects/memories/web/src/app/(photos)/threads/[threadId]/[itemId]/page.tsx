import { ThreadItemViewer } from '../../../../../modules/threads/thread-item-viewer';

/** An item loaded directly (a link, or a refresh); from the thread, @modal shows it instead. */
export default async function ThreadItemPage({
  params,
}: {
  params: Promise<{ threadId: string; itemId: string }>;
}) {
  const { threadId, itemId } = await params;
  return <ThreadItemViewer threadId={threadId} itemId={itemId} mode="page" />;
}
