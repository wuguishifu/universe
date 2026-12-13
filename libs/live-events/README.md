# Live events

Tells clients when something they show has changed, over one Server-Sent Events stream per client.
Events say what changed (an album, a user's uploads); clients refetch it. A client also refetches
everything a stream covers each time the stream (re)connects, so events missed while it was down
don't matter.

| Lib            | Package                  | For                                                                                                      |
| -------------- | ------------------------ | -------------------------------------------------------------------------------------------------------- |
| [`core`](core) | `@libs/live-events-core` | Topic definitions and the wire format, shared by both ends.                                              |
| [`nest`](nest) | `@libs/live-events-nest` | `LiveEventsModule` and `LiveEventsService`: publish events and serve streams from an `@Sse` route.       |
| [`web`](web)   | `@libs/live-events-web`  | `subscribeLiveEvents`, plus `useLiveEvents` and `useLiveQueryInvalidation` for React and TanStack Query. |

## How it works

- A project defines its topics once in its contracts lib, like its queues and Redis keys:

  ```ts
  export const MY_LIVE_TOPICS = defineLiveTopics({
    albums: liveTopic('albums', z.object({ albumId: z.string() })),
    album: liveTopic('album', z.object({ itemIds: z.array(z.string()) }), { perId: true }),
  });
  ```

- The service imports `LiveEventsModule.forRoot()` and calls `liveEvents.publish({ topic, id }, data)`
  after a change is committed. Its `@Sse` route, behind the app's own auth guard, returns
  `liveEvents.stream(liveEvents.parse(MY_LIVE_TOPICS, topics), { until })`. `until` ends the stream
  when the caller's token expires, so the client comes back with a fresh one. The route decides what
  a caller may subscribe to.
- Events stay in the process that published them, so a service using this runs as one instance.
- The browser connects with `fetchEventSource`, so it can send `Authorization: Bearer <token>`.
  `getToken` is read again for every connection. Retries back off from 1s to 30s, a stream that goes
  quiet for 90s (the server pings every 25s) is reopened, and the stream closes while the page is
  hidden.
- On the wire, an event's SSE `event` is its channel (`albums`, or `album:<id>`) and its `data` is
  JSON. Each stream starts with `ready`, sent once the server is listening.

## Commands

```sh
pnpm nx run-many -t test,typecheck,lint -p live-events-core,live-events-nest,live-events-web
```
