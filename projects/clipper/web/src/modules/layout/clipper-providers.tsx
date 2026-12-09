'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useState } from 'react';

import {
  type ClipperLinkProps,
  type ClipperNavigate,
  ClipperServiceProvider,
  type ClipperUi,
  ClipperUiProvider,
  createClipperQueryClient,
} from '@projects/clipper-ui';

import { browserClipperClient } from '../clipper-service/browser-client';

function Link(props: ClipperLinkProps) {
  return <NextLink {...props} />;
}

/**
 * Only the URL changes: Next keeps `useSearchParams` in step with pushState, and the shared views
 * load their own data, so a view change doesn't go back through the server.
 */
const navigate: ClipperNavigate = (href, { replace = false } = {}) => {
  if (replace) window.history.replaceState(null, '', href);
  else window.history.pushState(null, '', href);
};

const ui: ClipperUi = {
  Link,
  useNavigate: () => navigate,
  useSearchParams,
  routes: {
    library: '/',
    cut: (cutId) => `/clips/${encodeURIComponent(cutId)}`,
    originals: '/originals',
    original: (clipId) => `/originals/${encodeURIComponent(clipId)}`,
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
