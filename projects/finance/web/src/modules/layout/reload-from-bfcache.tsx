'use client';

import { useEffect } from 'react';

/**
 * Reloads a private page that the browser restores from its back/forward cache, so the server
 * checks the session again. Otherwise, after signing out (use-sign-out.ts), Back could show an
 * earlier page's balances straight from memory. Navigation inside the app goes through the router
 * and never hits this; it's only Back to a page loaded in full.
 */
export function ReloadFromBfcache() {
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);
  return null;
}
