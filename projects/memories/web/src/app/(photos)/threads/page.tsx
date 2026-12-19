import { NewThreadButton } from '../../../modules/threads/new-thread-button';
import { ThreadList } from '../../../modules/threads/thread-list';

/** The user's threads: `?page=` counts from 1. */
export default async function ThreadsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { page } = await searchParams;
  const number = Number(typeof page === 'string' ? page : 1);
  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-8 flex items-center justify-between gap-4">
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          Threads
        </h1>
        <NewThreadButton />
      </div>
      <ThreadList
        page={Number.isSafeInteger(number) && number >= 1 ? number : 1}
      />
    </main>
  );
}
