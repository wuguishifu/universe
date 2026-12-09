import { Originals } from '@projects/clipper-ui';

import { BackButton } from './library-screen';

/** The signed-in user's uploaded recordings, to cut by hand: the same list as clipper-web's. */
export function OriginalsScreen() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-4 p-8">
      <BackButton to="/" />
      <Originals />
    </main>
  );
}
