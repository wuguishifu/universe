import type { Metadata } from 'next';

import { OriginalEditor } from '@projects/clipper-ui';

import { AppHeader } from '../../../modules/layout/app-header';

export const metadata: Metadata = { title: 'Cut a clip' };

type Props = { params: Promise<{ id: string }> };

/** The editor for one of the signed-in user's originals (see proxy.ts). Loaded in the browser. */
export default async function OriginalPage({ params }: Props) {
  const { id } = await params;
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
        <OriginalEditor clipId={id} />
      </main>
    </div>
  );
}
