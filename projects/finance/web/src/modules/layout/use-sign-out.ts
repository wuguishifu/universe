'use client';

import { useAuthActions } from '@convex-dev/auth/react';
import { useState } from 'react';

/**
 * Signs out, then loads /sign-in as a new page rather than with the router. The router cache keeps
 * visited pages for 30 minutes (`staleTimes` in next.config.js), so a client-side navigation would
 * leave this user's balances one Back press away; a full page load drops it. Earlier pages the
 * browser itself kept (its back/forward cache) reload when shown: see ReloadFromBfcache.
 */
export function useSignOut() {
  const { signOut } = useAuthActions();
  const [signingOut, setSigningOut] = useState(false);

  const run = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      // e.g. offline: still signed in, so let the user try again.
      setSigningOut(false);
      return;
    }
    window.location.replace('/sign-in');
  };

  return { signOut: run, signingOut };
}
