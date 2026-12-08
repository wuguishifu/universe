import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';

import { Button } from '@libs/web-ui';
import { Library } from '@projects/clipper-ui';

/** The signed-in user's clips, as clipper-service cut them: the same library as clipper-web's. */
export function LibraryScreen() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-4 p-8">
      <BackButton to="/" />
      <Library />
    </main>
  );
}

export function BackButton({ to }: { to: string | (() => void) }) {
  return (
    <Button
      asChild={typeof to === 'string'}
      variant="ghost"
      size="icon-sm"
      aria-label="Back"
      title="Back"
      className="-ml-2 self-start"
      onClick={typeof to === 'string' ? undefined : to}
    >
      {typeof to === 'string' ? (
        <Link to={to}>
          <ArrowLeft aria-hidden />
        </Link>
      ) : (
        <ArrowLeft aria-hidden />
      )}
    </Button>
  );
}
