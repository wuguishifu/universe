import { useCallback } from 'react';
import { type To, useLocation, useNavigate } from 'react-router';

export type SettingsPage =
  'general' | 'games' | 'video' | 'audio' | 'account' | 'cloud' | 'update';

const PARAM = 'settings';

/** Marks a history entry that opening settings pushed, so closing them can step back off it. */
type SettingsState = { openedSettings?: boolean } | null;

/**
 * A link that opens settings on `page` over the current screen, keeping its path and search (the
 * library's filters, say). For a fixed href, `?settings=<page>` works too, without the search.
 */
export function useSettingsLink(page: SettingsPage): {
  to: To;
  state: SettingsState;
} {
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  params.set(PARAM, page);
  return {
    to: { pathname, search: `?${params.toString()}` },
    state: { openedSettings: true },
  };
}

/**
 * The settings modal's state, kept in the URL (`?settings=<page>`) so any link can open it on a
 * page, over whatever screen is open.
 */
export function useSettingsDialog() {
  const location = useLocation();
  const navigate = useNavigate();
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- set by this file
  const state = location.state as SettingsState;
  const params = new URLSearchParams(location.search);
  const value = params.get(PARAM);
  const page = isPage(value) ? value : value === null ? null : 'general';

  const withPage = useCallback(
    (next: SettingsPage | null) => {
      const p = new URLSearchParams(location.search);
      if (next) p.set(PARAM, next);
      else p.delete(PARAM);
      const search = p.toString();
      return {
        pathname: location.pathname,
        search: search ? `?${search}` : '',
      };
    },
    [location.pathname, location.search],
  );

  const open = useCallback(
    (next: SettingsPage = 'general') =>
      void navigate(withPage(next), { state: { openedSettings: true } }),
    [navigate, withPage],
  );

  // Switching pages replaces the entry, so back closes settings rather than paging through them.
  const show = useCallback(
    (next: SettingsPage) =>
      void navigate(withPage(next), { replace: true, state }),
    [navigate, withPage, state],
  );

  // Back off the entry opening them pushed; opened some other way, just drop the parameter.
  const close = useCallback(() => {
    if (state?.openedSettings) void navigate(-1);
    else void navigate(withPage(null), { replace: true });
  }, [navigate, withPage, state]);

  return { page, open, show, close };
}

const pages: readonly string[] = [
  'general',
  'games',
  'video',
  'audio',
  'account',
  'cloud',
  'update',
] satisfies SettingsPage[];

function isPage(value: string | null): value is SettingsPage {
  return value !== null && pages.includes(value);
}
