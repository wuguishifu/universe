# @libs/web-auth

Invite-only sign-in for Next apps on the shared Convex deployment, using Convex Auth (`platform/convex/app/convex/auth.ts`).

Accounts are deployment-wide: one account works in every app. What someone can use is set per app by their grants (`convex/access`), which you manage in admin-web (`projects/admin/web`). Signing up needs at least one grant. Each app checks for its own.

## Adding auth to an app

1. Add the app to `appValidator` and `APP_LABELS` in `platform/convex/app/convex/access/apps.ts`.
2. Add `@libs/web-auth` to the app's `package.json`, add a reference to `libs/web/auth` in its `tsconfig.json`, and add `@source "…/libs/web/auth/";` next to the `libs/web/ui` one in its global CSS.
3. Wrap the root layout:

   ```tsx
   import { ConvexAuthClientProvider } from '@libs/web-auth';
   import { ConvexAuthNextjsServerProvider } from '@libs/web-auth/server';

   <ConvexAuthNextjsServerProvider>
     <html><body><ConvexAuthClientProvider>{children}</ConvexAuthClientProvider></body></html>
   </ConvexAuthNextjsServerProvider>
   ```

4. Add `src/proxy.ts`:

   ```ts
   import { createAccessProxy } from '@libs/web-auth/server';

   // Leave out protectedRoutes to protect every page.
   export default createAccessProxy({ app: 'myapp', protectedRoutes: ['/private(.*)'] });
   export const config = { matcher: ['/((?!.*\\..*|_next).*)', '/', '/(api|trpc)(.*)'] };
   ```

5. Add a `/sign-in` page that renders `<SignInForm redirectTo={safeRedirectPath(searchParams.redirectTo)} />`, and a `/no-access` page that renders `<NoAccess appName="…" />`. `projects/admin/web` has both.
6. Check access in Convex as well. The proxy only gates pages, and anyone can call a public function directly. Build the app's functions with `appQuery('myapp')` / `appMutation('myapp')` from `convex/access/functions.ts`, or call `requireAppAccess`.

## Requests for access

Someone can ask for an app, giving their email and optionally who they are. To turn it on for an app:

1. Add it to `requestableAppValidator` (`convex/access/apps.ts`), and its address to `WEB_URL_ENV` (`convex/access/requestEmails.ts`).
2. Pass `requestApp="myapp"` to `<SignInForm />`, which then links to the form and offers it when an email that isn't invited tries to sign up, and to `<NoAccess />`, where someone signed in asks with one click and gets in as soon as they're approved.

Admins get an email, at most one an hour while requests are waiting, and approve or decline it in
admin-web. Approving makes the grant and emails the person. Declining tells them nothing, and
asking again does nothing.

The form is behind [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/), so it takes
a person to send it. Someone signed in doesn't need it. The app's domain has to be one of the
Turnstile widget's.

## When the proxy asks to sign in again

A token Convex rejects (another deployment's, signed with other keys, or malformed) counts as signed out: the proxy clears the auth cookies and shows the sign-in page. Local development runs into this, since every app on `localhost` shares its cookies. Any other failure of the check, such as Convex being unreachable, is still an error and leaves the cookies alone, though Convex Auth itself clears them whenever it can't refresh an expired token. [`rejected-token.ts`](src/lib/rejected-token.ts) tells the two apart.

## Signing in from a phone app

`@libs/web-auth/sign-in-flow` is the sign-in form's steps without its UI: `useSignInFlow` signs in,
signs up an invited email, verifies it with a code, and resets a password, and words the errors the
same way. It has no DOM or Next imports, so a React Native app under Convex Auth's
`ConvexAuthProvider` can build its own screen on it. `projects/memories/mobile` does.

## Convex environment

These go on the Convex deployment (`nx convex convex-app -- env set …`). A
[stack](../../stack)'s own Convex gets them from the stack.

- `JWT_PRIVATE_KEY` and `JWKS`: `node tools/scripts/convex-auth-keys.mjs` (add `--prod` for prod).
- `SITE_URL`: required by Convex Auth before it emails a code. Any app's URL works, since emails carry only a code. Include the scheme. Without it, sending a code crashes with `object null is not iterable`.
- `RESEND_API_KEY`: used by the Resend component.
- `AUTH_EMAIL_FROM`: e.g. `Universe <auth@example.com>`, on a domain verified in Resend.
- `ADMIN_WEB_URL`, and `CLIPPER_WEB_URL` (one for each app that takes requests): where the web apps are, with the scheme, for links in the emails about requests for access.
- `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`: the Turnstile widget's. Without them nobody can ask for access unless they're signed in. For development, use Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).

To grant the first admin:

```sh
nx convex convex-app -- run access/internal:grant '{"email": "you@example.com", "app": "admin"}'
```
