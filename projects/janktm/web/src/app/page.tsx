import Link from 'next/link';

import { buttonVariants } from '@libs/web-ui';

import { Wordmark } from '../modules/brand/logo';

export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-10 p-6">
      <h1>
        <Wordmark className="text-7xl sm:text-8xl" />
      </h1>
      <nav className="flex gap-3">
        <Link
          href="/album"
          className={buttonVariants({
            size: 'lg',
            className: 'h-11 px-5 text-base',
          })}
        >
          Album
        </Link>
        <Link
          href="/search"
          className={buttonVariants({
            variant: 'outline',
            size: 'lg',
            className: 'h-11 px-5 text-base',
          })}
        >
          Search
        </Link>
        <Link
          href="/game"
          className={buttonVariants({
            variant: 'outline',
            size: 'lg',
            className: 'h-11 px-5 text-base',
          })}
        >
          Game
        </Link>
      </nav>
    </main>
  );
}
