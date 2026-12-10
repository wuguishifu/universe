import { openUrl } from '@tauri-apps/plugin-opener';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router';

import {
  ClipperLocalProvider,
  type ClipperLinkProps,
  type ClipperNavigate,
  ClipperServiceProvider,
  type ClipperUi,
  ClipperUiProvider,
} from '@projects/clipper-ui';

import { clipperService } from '../../clipper-service/lib/client';
import { commands } from '../../tauri/lib/commands';

import { useLocalSource } from './local-source';

function Link({ href, ...props }: ClipperLinkProps) {
  return <RouterLink to={href} {...props} />;
}

function useClipperNavigate(): ClipperNavigate {
  const navigate = useNavigate();
  return useCallback(
    (href, { replace = false } = {}) => void navigate(href, { replace }),
    [navigate],
  );
}

function useQuery() {
  return useSearchParams()[0];
}

/**
 * What the shared clipper views need: this app's router, clipper-service through the Rust proxy,
 * which adds the signed-in user's token, and the clips on this PC that haven't been uploaded.
 * Share links point at clipper-web, once Rust says where it is.
 */
export function ClipperProviders({ children }: { children: ReactNode }) {
  const webUrl = useWebUrl();
  const local = useLocalSource();

  const ui = useMemo<ClipperUi>(
    () => ({
      Link,
      useNavigate: useClipperNavigate,
      useSearchParams: useQuery,
      routes: {
        library: '/library',
        cut: (cutId) => `/library/${encodeURIComponent(cutId)}`,
        originals: '/originals',
        original: (clipId) => `/originals/${encodeURIComponent(clipId)}`,
      },
      // The webview doesn't save downloads, so the browser does.
      openExternal: (url) => openUrl(url),
      shareOrigin: webUrl,
      // Opens settings over the current screen (see use-settings-dialog.ts).
      signInHref: '?settings=account',
    }),
    [webUrl],
  );

  return (
    <ClipperUiProvider value={ui}>
      <ClipperServiceProvider client={clipperService}>
        <ClipperLocalProvider value={local}>{children}</ClipperLocalProvider>
      </ClipperServiceProvider>
    </ClipperUiProvider>
  );
}

/** clipper-web's URL, for Open in browser; null when this build doesn't know it. */
export function useWebUrl(): string | null {
  const [webUrl, setWebUrl] = useState<string | null>(null);
  useEffect(() => {
    commands.getWebUrl().then(setWebUrl, () => setWebUrl(null));
  }, []);
  return webUrl;
}
