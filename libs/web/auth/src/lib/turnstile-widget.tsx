'use client';

import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';

const SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type Turnstile = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      appearance: 'interaction-only';
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => string | undefined;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

/**
 * Cloudflare Turnstile. It shows nothing unless it needs the visitor to do something. `onToken`
 * gets a token once it's satisfied, and null when that token expires, until the next. A token works
 * once, so give this a new `key` after using one. The callbacks have to be stable.
 */
export function TurnstileWidget({
  siteKey,
  action,
  onToken,
  onError,
}: {
  siteKey: string;
  /** What it's guarding, for Turnstile's analytics. */
  action: string;
  onToken: (token: string | null) => void;
  /** It couldn't load or run. It keeps trying, so a token may still come. */
  onError: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const { turnstile } = window;
    if (!ready || !turnstile || !container.current) return;
    const widgetId = turnstile.render(container.current, {
      sitekey: siteKey,
      action,
      appearance: 'interaction-only',
      callback: onToken,
      'expired-callback': () => onToken(null),
      'error-callback': onError,
    });
    return () => {
      if (widgetId) turnstile.remove(widgetId);
    };
  }, [ready, siteKey, action, onToken, onError]);

  return (
    <>
      <Script
        src={SCRIPT_URL}
        onReady={() => setReady(true)}
        onError={onError}
      />
      <div ref={container} />
    </>
  );
}
