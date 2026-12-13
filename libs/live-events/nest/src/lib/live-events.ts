export const LIVE_EVENTS_OPTIONS = 'LIVE_EVENTS_OPTIONS';

export type LiveEventsOptions = {
  /** How often streams ping. Default `DEFAULT_PING_INTERVAL_MS`. */
  pingIntervalMs?: number;
  /** Most channels one stream takes. Default `MAX_LIVE_TOPICS`. */
  maxTopics?: number;
};
