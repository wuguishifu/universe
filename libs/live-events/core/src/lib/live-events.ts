// Only imports zod, so its spec can run this file on Node's type stripping.
import { z } from 'zod';

/**
 * Live events tell a client that something it shows has changed, over one Server-Sent Events
 * stream per client. A project lists its topics once with `defineLiveTopics` in its contracts lib,
 * and the server (`@libs/live-events-nest`) and clients (`@libs/live-events-web`) both read that
 * list, so what one publishes is what the other parses.
 *
 * On the wire, each event's SSE `event` field is its channel (`topicChannel`) and its `data` is the
 * payload as JSON. The stream also sends `LIVE_READY_EVENT` once it's listening and
 * `LIVE_PING_EVENT` now and then, so a client can tell a quiet stream from a dead one.
 */

/** Sent first on every stream, once the server is listening for its topics. */
export const LIVE_READY_EVENT = 'ready';
/** Sent every so often, so proxies keep the connection open and clients know it's alive. */
export const LIVE_PING_EVENT = 'ping';

const RESERVED_NAMES = new Set([LIVE_READY_EVENT, LIVE_PING_EVENT]);

/** Topic names go into channels and the subscription list, so they can't hold `:` or `,`. */
const TOPIC_NAME = /^[a-z0-9][a-z0-9._-]*$/i;

/**
 * A kind of event: one topic (`perId: false`), or a family of them, one per id (`perId: true`),
 * e.g. one per album. `schema` is the payload's.
 */
export type LiveTopic<
  S extends z.ZodType = z.ZodType,
  P extends boolean = boolean,
> = {
  name: string;
  perId: P;
  schema: S;
};

export type LiveTopicMap = Record<string, LiveTopic>;

/** What a client receives. */
export type LiveOutput<T extends LiveTopic> = z.output<T['schema']>;
/** What a publish accepts: it's parsed with the schema before it's sent. */
export type LiveInput<T extends LiveTopic> = z.input<T['schema']>;

/**
 * One topic to subscribe or publish to. A per-id topic needs its id; a single one can't take one.
 * For a topic not known until runtime (`perId: boolean`), the id is optional.
 */
export type LiveTopicRef<T extends LiveTopic = LiveTopic> = {
  topic: T;
} & (boolean extends T['perId']
  ? { id?: string }
  : T['perId'] extends true
    ? { id: string }
    : { id?: never });

/** Any topic of a map, as a ref. */
export type LiveTopicRefOf<M extends LiveTopicMap> = {
  [K in keyof M]: LiveTopicRef<M[K]>;
}[keyof M];

/** A ref read off the wire, with its topic's key in the map. */
export type ParsedLiveTopicRef<M extends LiveTopicMap> = LiveTopicRefOf<M> & {
  key: keyof M;
};

/** An event a client got, by its topic's key in the map. */
export type LiveEvent<M extends LiveTopicMap> = {
  [K in keyof M]: {
    topic: K;
    id: M[K]['perId'] extends true ? string : undefined;
    data: LiveOutput<M[K]>;
  };
}[keyof M];

/**
 * A topic for `defineLiveTopics`. Overloads rather than a generic `perId`, which the map's
 * constraint would otherwise widen to `boolean` through the call's return type.
 */
export function liveTopic<S extends z.ZodType>(
  name: string,
  schema: S,
  options?: { perId?: false },
): LiveTopic<S, false>;
export function liveTopic<S extends z.ZodType>(
  name: string,
  schema: S,
  options: { perId: true },
): LiveTopic<S, true>;
export function liveTopic<S extends z.ZodType>(
  name: string,
  schema: S,
  options?: { perId?: boolean },
): LiveTopic<S> {
  return { name, schema, perId: options?.perId ?? false };
}

/**
 * A project's topics. Throws if a name can't be used in a channel, is reserved, or is taken twice.
 */
export function defineLiveTopics<const M extends LiveTopicMap>(topics: M): M {
  const names = new Set<string>();
  for (const { name } of Object.values(topics)) {
    if (!TOPIC_NAME.test(name)) {
      throw new Error(`Live topic name "${name}" must match ${TOPIC_NAME}`);
    }
    if (RESERVED_NAMES.has(name)) {
      throw new Error(`Live topic name "${name}" is reserved`);
    }
    if (names.has(name))
      throw new Error(`Live topic "${name}" is defined twice`);
    names.add(name);
  }
  return topics;
}

/** The channel a ref's events go out on: `<name>`, or `<name>:<id>` (the id URI-encoded). */
export function topicChannel(ref: LiveTopicRef): string {
  const { topic, id } = ref;
  if (!topic.perId) return topic.name;
  if (!id) throw new Error(`Live topic "${topic.name}" needs an id`);
  return `${topic.name}:${encodeURIComponent(id)}`;
}

/**
 * The `topics` query parameter for a subscription: its channels, each once, sorted, so the same
 * subscription always gives the same string (a stable key for reconnecting).
 */
export function formatSubscription(refs: readonly LiveTopicRef[]): string {
  return [...new Set(refs.map(topicChannel))].sort().join(',');
}

/** A subscription a server can't take. Its message is safe to show the client. */
export class LiveSubscriptionError extends Error {
  override readonly name = 'LiveSubscriptionError';
}

/** Most channels one stream takes. */
export const MAX_LIVE_TOPICS = 50;

/**
 * The refs in a `topics` query parameter, checked against the project's topics.
 *
 * @throws LiveSubscriptionError for an unknown topic, a missing or unexpected id, nothing at all,
 *   or more than `maxTopics` channels.
 */
export function parseSubscription<M extends LiveTopicMap>(
  topics: M,
  raw: string | undefined,
  { maxTopics = MAX_LIVE_TOPICS }: { maxTopics?: number } = {},
): ParsedLiveTopicRef<M>[] {
  const channels = [
    ...new Set((raw ?? '').split(',').filter((part) => part !== '')),
  ];
  if (channels.length === 0) {
    throw new LiveSubscriptionError('Subscribe to at least one topic');
  }
  if (channels.length > maxTopics) {
    throw new LiveSubscriptionError(`Subscribe to at most ${maxTopics} topics`);
  }
  const refs = channels.map((channel) => {
    const ref = refOfChannel(topics, channel);
    if (!ref) throw new LiveSubscriptionError(`Unknown topic "${channel}"`);
    return ref;
  });
  // Each ref's topic is `topics[key]`, and it has an id exactly when that topic is per-id.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return refs as unknown as ParsedLiveTopicRef<M>[];
}

/**
 * Parses an event off the wire. Null for the stream's own events, a topic this map doesn't have,
 * or a payload its schema refuses (say, from a newer server).
 */
export function decodeLiveEvent<M extends LiveTopicMap>(
  topics: M,
  channel: string,
  data: string,
): LiveEvent<M> | null {
  const ref = refOfChannel(topics, channel);
  if (!ref) return null;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  const parsed = ref.topic.schema.safeParse(json);
  if (!parsed.success) return null;
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return { topic: ref.key, id: ref.id, data: parsed.data } as LiveEvent<M>;
}

type UntypedRef = { key: string; topic: LiveTopic; id?: string };

/** The topic a channel names, with its id and its key in the map, or null if it isn't one. */
function refOfChannel(
  topics: LiveTopicMap,
  channel: string,
): UntypedRef | null {
  const colon = channel.indexOf(':');
  const name = colon === -1 ? channel : channel.slice(0, colon);
  const encodedId = colon === -1 ? undefined : channel.slice(colon + 1);
  const entry = Object.entries(topics).find(([, topic]) => topic.name === name);
  if (!entry) return null;
  const [key, topic] = entry;
  if (topic.perId !== (encodedId !== undefined)) return null;
  let id: string | undefined;
  if (encodedId !== undefined) {
    try {
      id = decodeURIComponent(encodedId);
    } catch {
      return null;
    }
    if (id === '') return null;
  }
  return { key, topic, ...(id === undefined ? {} : { id }) };
}
