import { ThreadView } from '../../../../modules/threads/thread-view';

export default async function ThreadPage({
  params,
}: {
  params: Promise<{ threadId: string }>;
}) {
  const { threadId } = await params;
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <ThreadView threadId={threadId} />
    </main>
  );
}
