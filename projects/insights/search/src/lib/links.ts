// Pure, with no imports, so `node --test` can load it on Node's type stripping.

export type MessageLocation = {
  source: string;
  /** The Discord server. */
  containerId: string;
  /** The channel or thread it was sent in. */
  conversationId: string;
  sourceMessageId: string;
};

/** Where the message is in its source's own app (a Discord jump link), or null for none. */
export function messageUrl({
  source,
  containerId,
  conversationId,
  sourceMessageId,
}: MessageLocation): string | null {
  if (source !== 'discord') return null;
  // A thread's ID works where a channel's does, so threads need nothing special.
  return `https://discord.com/channels/${containerId}/${conversationId}/${sourceMessageId}`;
}
