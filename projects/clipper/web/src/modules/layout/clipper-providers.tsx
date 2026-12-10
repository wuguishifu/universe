'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useCallback, useState } from 'react';

import {
  type ClipperLinkProps,
  type ClipperNavigate,
  ClipperServiceProvider,
  type ClipperUi,
  ClipperUiProvider,
  createClipperQueryClient,
} from '@projects/clipper-ui';

import { browserClipperClient } from '../clipper-service/browser-client';
import { userClipsPath } from '../users/paths';

function Link(props: ClipperLinkProps) {
  return <NextLink {...props} />;
}

/**
 * A view of the same page (the library's filters, say) only changes the URL: Next keeps
 * `useSearchParams` in step with pushState, and the shared views load their own data, so it doesn't
 * go back through the server. Another page goes through Next's router, since pushState alone
 * changes the URL but leaves the page that's showing.
 */
function useNavigate(): ClipperNavigate {
  const router = useRouter();
  return useCallback(
    (href, { replace = false } = {}) => {
      const url = new URL(href, window.location.href);
      if (url.pathname !== window.location.pathname) {
        if (replace) router.replace(href);
        else router.push(href);
      } else if (replace) {
        window.history.replaceState(null, '', href);
      } else {
        window.history.pushState(null, '', href);
      }
    },
    [router],
  );
}

const ui: ClipperUi = {
  Link,
  useNavigate,
  useSearchParams,
  routes: {
    library: '/',
    cut: (cutId) => `/clips/${encodeURIComponent(cutId)}`,
    originals: '/originals',
    original: (clipId) => `/originals/${encodeURIComponent(clipId)}`,
    userClips: userClipsPath,
  },
  signInHref: '/sign-in',
};

/** What the shared clipper views need: a QueryClient, this app's router, and clipper-service. */
export function ClipperProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createClipperQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <ClipperUiProvider value={ui}>
        <ClipperServiceProvider client={browserClipperClient}>
          {children}
        </ClipperServiceProvider>
      </ClipperUiProvider>
    </QueryClientProvider>
  );
}
