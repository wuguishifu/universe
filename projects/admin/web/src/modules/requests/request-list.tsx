'use client';

import { useQuery } from 'convex/react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type MouseEvent, useEffect, useState } from 'react';

import {
  Card,
  CardContent,
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { SearchInput } from '../search-input';

import { RequestRow } from './request-row';

type Status = 'pending' | 'declined';

/** How long to wait for typing to stop before searching. */
const SEARCH_DELAY_MS = 200;

/**
 * People asking for an app, a page at a time. What's shown is in the URL: `?status=declined`,
 * `?q=` and `?page=`.
 */
export function RequestList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const status: Status =
    params.get('status') === 'declined' ? 'declined' : 'pending';
  const search = params.get('q') ?? '';
  const page = Number(params.get('page')) || 1;

  const hrefTo = (view: {
    status?: Status;
    search?: string;
    page?: number;
  }) => {
    const next = { status, search, page: 1, ...view };
    const query = new URLSearchParams();
    if (next.status !== 'pending') query.set('status', next.status);
    if (next.search !== '') query.set('q', next.search);
    if (next.page > 1) query.set('page', String(next.page));
    return query.size > 0 ? `${pathname}?${query}` : pathname;
  };

  const [text, setText] = useState(search);
  /** The last search the box put in the URL, and the last one seen there. */
  const [sent, setSent] = useState(search);
  const [seen, setSeen] = useState(search);
  if (search !== seen) {
    setSeen(search);
    // It came from a link or going back, not from typing, so the box follows it.
    if (search !== sent) {
      setSent(search);
      setText(search);
    }
  }
  const typed = text.trim();
  const searchHref = hrefTo({ search: typed });
  useEffect(() => {
    if (typed === search) return;
    const timer = setTimeout(() => {
      setSent(typed);
      router.replace(searchHref, { scroll: false });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed, search, searchHref, router]);

  const loaded = useQuery(api.access.admin.requests, { status, search, page });
  const data = useLatest(loaded);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Requests</h1>
        <p className="text-sm text-muted-foreground">
          Approving gives them the app and emails them. Declining tells them
          nothing, and they can&apos;t ask again.
        </p>
      </div>
      <SearchInput
        value={text}
        onChange={setText}
        placeholder="Search by email or note"
        label="Search requests by email or note"
      />
      <Tabs
        value={status}
        onValueChange={(value) =>
          router.replace(
            hrefTo({ status: value === 'declined' ? 'declined' : 'pending' }),
            { scroll: false },
          )
        }
        className="gap-4"
      >
        <TabsList>
          <TabsTrigger value="pending">
            Pending{data && ` (${data.totals.pending})`}
          </TabsTrigger>
          <TabsTrigger value="declined">
            Declined{data && ` (${data.totals.declined})`}
          </TabsTrigger>
        </TabsList>
        <TabsContent value={status} className="space-y-4">
          <Card className="py-0">
            <CardContent className="px-0">
              {data === undefined ? (
                <div className="space-y-2 p-4">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : data.requests.length === 0 ? (
                <p className="p-4 text-sm break-words text-muted-foreground">
                  {emptyText(data.status, search)}
                </p>
              ) : (
                <ul className="divide-y">
                  {data.requests.map((request) => (
                    <RequestRow
                      key={request.id}
                      request={request}
                      declined={data.status === 'declined'}
                    />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {data && data.pages > 1 && (
            <Pages
              page={data.page}
              pages={data.pages}
              // Until then, these are the last view's pages, not this one's.
              disabled={loaded === undefined}
              hrefTo={(to) => hrefTo({ page: to })}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Pages({
  page,
  pages,
  disabled,
  hrefTo,
}: {
  page: number;
  pages: number;
  disabled: boolean;
  hrefTo: (page: number) => string;
}) {
  const router = useRouter();
  const linkTo = (to: number) => {
    if (disabled || to < 1 || to > pages) {
      return {
        'aria-disabled': true,
        className: 'pointer-events-none opacity-50',
      };
    }
    const href = hrefTo(to);
    return {
      href,
      onClick: (event: MouseEvent) => {
        // Leave opening it in a new tab to the browser.
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        router.push(href);
      },
    };
  };

  return (
    <Pagination>
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious {...linkTo(page - 1)} />
        </PaginationItem>
        <PaginationItem className="px-2 text-sm text-muted-foreground tabular-nums">
          Page {page} of {pages}
        </PaginationItem>
        <PaginationItem>
          <PaginationNext {...linkTo(page + 1)} />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}

function emptyText(status: Status, search: string): string {
  if (search !== '') return `No ${status} requests matching “${search}”.`;
  return status === 'pending' ? 'No one is waiting.' : 'No declined requests.';
}

/** The last value there was, so a new search or page doesn't blank the list while it loads. */
function useLatest<T>(value: T | undefined): T | undefined {
  const [latest, setLatest] = useState(value);
  if (value !== undefined && value !== latest) setLatest(value);
  return value ?? latest;
}
