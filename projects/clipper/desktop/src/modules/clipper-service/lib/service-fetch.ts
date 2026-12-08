import { commands } from '../../tauri/lib/commands';

/** Requests are built against this to read their path and body. Nothing ever contacts it. */
const ORIGIN = 'http://clipper-service';

/** Statuses a `Response` can't have a body with. */
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/**
 * `fetch` for clipper-service, as the signed-in user (anonymous when signed out). Rust adds their
 * token, so the UI never holds it (src-tauri/src/service_proxy.rs). `path` is a path on the
 * service, like `/api/library?page=2`. Anything outside its `/api` routes is refused. Bodies go
 * both ways as text, so it suits the JSON routes, not files.
 */
export async function serviceFetch(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  // A Request turns `init`'s body (a string, URLSearchParams, FormData…) into text with the right
  // Content-Type, the way fetch would send it.
  const request = new Request(new URL(path, ORIGIN), init);
  const url = new URL(request.url);
  if (url.origin !== ORIGIN) {
    throw new TypeError(`${path} isn't on clipper-service`);
  }
  request.signal.throwIfAborted();

  const sent = commands
    .sendServiceRequest({
      method: request.method,
      path: url.pathname + url.search,
      headers: [...request.headers],
      body: request.body ? await request.text() : null,
    })
    .catch((message: unknown) => {
      // Rejecting the way fetch does when there's no answer at all.
      throw new TypeError(String(message));
    });
  const { status, headers, body } = await whenAborted(sent, request.signal);

  const noBody = NULL_BODY_STATUSES.has(status) || request.method === 'HEAD';
  return new Response(noBody ? null : body, { status, headers });
}

/**
 * `promise`, or a rejection with the signal's reason once it's aborted. The request itself can't
 * be called back, so its answer is dropped.
 */
function whenAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}
