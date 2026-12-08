// Checks for the proxy route (app/api/clipper/[...path]/route.ts). No imports, so Node's test
// runner can load it.

/** Where the browser's ts-rest client sends requests; the rest of the path is clipper-service's. */
export const PROXY_PATH = '/api/clipper';

/**
 * Where `path` is on clipper-service, at `base`, refusing anything that isn't one of its `/api`
 * routes. Checked after the URL's parsed, so `..` can't climb out and `//host` can't go elsewhere.
 */
export function serviceTarget(base: string, path: string): URL | null {
  if (!path.startsWith('/')) return null;
  let service: URL;
  let target: URL;
  try {
    service = new URL(base);
    target = new URL(`${service.href.replace(/\/+$/, '')}${path}`);
  } catch {
    return null;
  }
  const api = `${service.pathname.replace(/\/+$/, '')}/api/`;
  if (target.origin !== service.origin || !target.pathname.startsWith(api)) {
    return null;
  }
  return target;
}

/**
 * Whether a request may go through as the signed-in user. Their session rides on a cookie, which
 * the browser sends whatever page a request comes from, so anything but a read has to come from
 * this app: its `Origin` names the host it was sent to.
 */
export function isAllowedRequest(
  method: string,
  origin: string | null,
  host: string | null,
): boolean {
  if (method === 'GET' || method === 'HEAD') return true;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
