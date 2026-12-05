// Pure helpers for the webhook path, kept free of workspace imports so `node --test` can load them.

export type IncomingHeaders = Record<string, string | string[] | undefined>;
export type ForwardedHeaders = Record<string, string | string[]>;

/**
 * Hop-by-hop headers (RFC 9110 §7.6.1) describe the connection to the gateway, not the webhook.
 * `host` and `content-length` are set again for the forwarded request.
 */
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect',
  'host',
  'content-length',
]);

/** The request's headers minus the hop-by-hop ones, including any named in `Connection`. */
export function forwardableHeaders(headers: IncomingHeaders): ForwardedHeaders {
  const connection = headers['connection'];
  const named = new Set(
    (Array.isArray(connection) ? connection.join(',') : (connection ?? ''))
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );

  const forwarded: ForwardedHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (
      value === undefined ||
      HOP_BY_HOP_HEADERS.has(lower) ||
      named.has(lower)
    ) {
      continue;
    }
    forwarded[lower] = value;
  }
  return forwarded;
}

export type WebhookTarget = {
  /** Decoded `<service>` segment. */
  serviceName: string;
  /** Everything after `/webhooks/<service>`, query string included: `''`, `/a/b`, `/a?x=1`. */
  path: string;
};

/** Splits a request URL like `/webhooks/finance-service/refresh?x=1`. */
export function parseWebhookUrl(
  url: string,
  prefix: string,
): WebhookTarget | undefined {
  if (!url.startsWith(`${prefix}/`)) return undefined;
  const match = /^([^/?#]+)([^#]*)/.exec(url.slice(prefix.length + 1));
  if (!match?.[1]) return undefined;
  try {
    return { serviceName: decodeURIComponent(match[1]), path: match[2] ?? '' };
  } catch {
    return undefined;
  }
}

/**
 * `http://host:3013/` + `/refresh?x=1` → `http://host:3013/refresh?x=1`.
 *
 * Undefined if the result isn't under the base URL. `path` comes from an unauthenticated request,
 * and URL parsing resolves `..` (also as `%2e%2e` or with `\`), so `/api` + `/../x` would
 * otherwise reach `/x`. Checked on the parsed result rather than the input to catch every spelling.
 */
export function buildForwardUrl(
  serviceBaseUrl: string,
  path: string,
): string | undefined {
  let base: URL;
  let url: URL;
  try {
    base = new URL(serviceBaseUrl);
    url = new URL(base.origin + base.pathname.replace(/\/+$/, '') + path);
  } catch {
    return undefined;
  }
  const basePath = base.pathname.replace(/\/+$/, '');
  const isUnderBase =
    url.origin === base.origin &&
    (url.pathname === basePath || url.pathname.startsWith(`${basePath}/`));
  return isUnderBase ? url.href : undefined;
}

/**
 * Whether a failed forward is worth retrying: the instance may be restarting (5xx, network) or
 * busy (408, 429). Any other 4xx will fail the same way again.
 */
export function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}
