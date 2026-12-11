/**
 * The link schemes clipper-desktop registers (src-tauri/src/variant.rs): `clipper` for Clipper,
 * `clipper-dev` for a dev build. Only these, so the page can't be made to open any other app.
 * Not in open-in-clipper.tsx: that's a client module, and the page reads `?scheme=` on the server.
 */
const DESKTOP_SCHEMES = ['clipper', 'clipper-dev'] as const;
export type DesktopScheme = (typeof DESKTOP_SCHEMES)[number];

/** The scheme in `?scheme=`, or `clipper` for anything else (older builds don't send one). */
export function desktopScheme(scheme: unknown): DesktopScheme {
  return DESKTOP_SCHEMES.find((known) => known === scheme) ?? 'clipper';
}
