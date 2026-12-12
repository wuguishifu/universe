'use client';

import {
  type AnchorHTMLAttributes,
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
} from 'react';

export type ClipperLinkProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'href'
> & { href: string };

/**
 * Moves to `href`, a path in the app: another view of the same page (only its query string
 * differs), or another page, which has to show. The shared views load their own data, so a view
 * of the same page only has to change the URL: an app can do that without a round trip to its
 * server.
 */
export type ClipperNavigate = (
  href: string,
  options?: { replace?: boolean },
) => void;

/** How the shared UI fits into an app: its router, its routes, and where things live. */
export type ClipperUi = {
  /** The app's link, rendering an `<a>`. A click it lets through navigates in the app. */
  Link: ComponentType<ClipperLinkProps>;
  /** A hook for the app's navigate. */
  useNavigate: () => ClipperNavigate;
  /** A hook for the current URL's query string. */
  useSearchParams: () => { get(name: string): string | null };
  routes: {
    /** The library's path. Its view (`?page=`, `?game=`, …) goes in the query string. */
    library: string;
    /** A cut's page in the app. */
    cut: (cutId: string) => string;
    /** The list of originals. Its view (`?page=`, `?game=`) goes in the query string. */
    originals: string;
    /** An original's editor. */
    original: (clipId: string) => string;
    /**
     * Another user's public clips (UserClips). Its view goes in the query string, as the
     * library's does. Left out where the app has no such page.
     */
    userClips?: (userId: string) => string;
  };
  /**
   * Opens a URL outside the app, as a download of an original is. Left out, the page goes to it,
   * which a download leaves the page on. A promise it returns that rejects says it couldn't.
   */
  openExternal?: (url: string) => void | Promise<void>;
  /**
   * clipper-web's origin, which share links point at. Leave it out when the app is clipper-web,
   * to use the page's own; null when there's nowhere to share to, which hides Copy link.
   */
  shareOrigin?: string | null;
  /** Where someone signed out goes to sign in. */
  signInHref: string;
};

const ClipperUiContext = createContext<ClipperUi | null>(null);

/** Gives the shared clipper components below it the app's router, routes and links. */
export function ClipperUiProvider({
  value,
  children,
}: {
  value: ClipperUi;
  children: ReactNode;
}) {
  return (
    <ClipperUiContext.Provider value={value}>
      {children}
    </ClipperUiContext.Provider>
  );
}

export function useClipperUi(): ClipperUi {
  const ui = useContext(ClipperUiContext);
  if (!ui) throw new Error('useClipperUi needs a ClipperUiProvider above it');
  return ui;
}

/**
 * Opens a URL outside the app (see `openExternal`), as a download is: left out, the page goes to
 * it, which a download (`Content-Disposition: attachment`) leaves the page on.
 */
export function useOpenExternal(): (url: string) => void | Promise<void> {
  const { openExternal } = useClipperUi();
  return openExternal ?? ((url) => window.location.assign(url));
}

/**
 * Props for a link to `href` that navigates with the app's `navigate` rather than the `Link`'s
 * own, so a view change doesn't go through the app's server. Modified clicks (a new tab, say) are
 * left to the browser.
 */
export function useViewLink(): (href: string) => ClipperLinkProps {
  const navigate = useClipperUi().useNavigate();
  return (href) => ({
    href,
    onClick: (event) => {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      navigate(href);
      window.scrollTo({ top: 0 });
    },
  });
}

/** Where the user's public clips are in the app; only an app that has the page can show them. */
export function userClipsPath(
  routes: ClipperUi['routes'],
  userId: string,
): string {
  if (!routes.userClips) {
    throw new Error('UserClips needs routes.userClips in ClipperUiProvider');
  }
  return routes.userClips(userId);
}
