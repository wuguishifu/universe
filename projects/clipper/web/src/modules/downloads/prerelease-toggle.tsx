'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useOptimistic, useTransition } from 'react';

import { Label, Switch } from '@libs/web-ui';

import { PRERELEASES_PARAM } from './releases';

/**
 * Lists prereleases too, through the page's search param so the server renders the list. The
 * switch moves straight away and settles once the new list has loaded.
 */
export function PrereleaseToggle({ checked }: { checked: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [optimistic, setOptimistic] = useOptimistic(checked);
  const [, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2">
      <Switch
        id="show-prereleases"
        checked={optimistic}
        onCheckedChange={(on) =>
          startTransition(() => {
            setOptimistic(on);
            router.replace(
              on ? `${pathname}?${PRERELEASES_PARAM}=1` : pathname,
              { scroll: false },
            );
          })
        }
      />
      <Label htmlFor="show-prereleases">Show prereleases</Label>
    </div>
  );
}
