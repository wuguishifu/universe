import { type Infer, v } from 'convex/values';

/**
 * Every app that signs people in with Convex Auth. Accounts are deployment-wide (one `users` table
 * for every app), so what someone can use is decided per app by their grants (./tables.ts).
 *
 * To add an app: add it here and to APP_LABELS, then grant yourself access in admin-web.
 */
export const appValidator = v.union(
  v.literal('admin'),
  v.literal('clipper'),
  v.literal('finance'),
  v.literal('janktm'),
  v.literal('memories'),
);

export type App = Infer<typeof appValidator>;

/**
 * The apps anyone can ask for access to (./requests.ts). To add one: add it here, and its address
 * to WEB_URL_ENV in ./requestEmails.ts.
 */
export const requestableAppValidator = v.union(v.literal('clipper'));

export type RequestableApp = Infer<typeof requestableAppValidator>;

export const APP_LABELS: Record<App, string> = {
  admin: 'Admin',
  clipper: 'Clipper',
  finance: 'Finance',
  janktm: 'Jank™',
  memories: 'Memories',
};

export const APPS = Object.keys(APP_LABELS).filter(isApp);

function isApp(value: string): value is App {
  return value in APP_LABELS;
}
