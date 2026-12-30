// No runtime imports from this repo or parameter properties, so the spec can run this file on Node's
// type stripping.

export interface HeardPacket {
  /** Epoch ms when it arrived. */
  at: number;
  channelId: string;
  userId: string;
  /** Raw Opus, as received from Discord. */
  opus: Buffer;
}

/** On a timer rather than as packets arrive, so old audio also goes when nobody is speaking. */
const PRUNE_EVERY_MS = 5_000;

/**
 * The last `keepMs` of audio heard in each guild, for `/clip`. Kept as compressed packets, so it's
 * about 6KB per second of someone speaking. In memory only: a restart starts over.
 */
export class RecentAudio {
  private readonly keepMs: number;
  /** Per guild, in the order they arrived. */
  private readonly packets = new Map<string, HeardPacket[]>();

  constructor(keepMs: number) {
    this.keepMs = keepMs;
    // unref: this alone shouldn't keep the process running.
    setInterval(() => this.prune(Date.now()), PRUNE_EVERY_MS).unref();
  }

  add(guildId: string, packet: HeardPacket) {
    const packets = this.packets.get(guildId);
    if (packets) packets.push(packet);
    else this.packets.set(guildId, [packet]);
  }

  /** Forgets everything from before keptSince. */
  prune(now: number) {
    const keepFrom = this.keptSince(now);
    for (const [guildId, packets] of this.packets) {
      const kept = packets.findIndex(({ at }) => at >= keepFrom);
      if (kept === -1) this.packets.delete(guildId);
      else packets.splice(0, kept);
    }
  }

  /** Epoch ms from which audio is sure to still be here. */
  keptSince(now: number): number {
    return now - this.keepMs;
  }

  /** What each person said in the channel from `startsAt` until `endsAt`, by user ID. */
  between(
    guildId: string,
    {
      channelId,
      startsAt,
      endsAt,
    }: { channelId: string; startsAt: number; endsAt: number },
  ): Map<string, HeardPacket[]> {
    const speakers = new Map<string, HeardPacket[]>();
    for (const packet of this.packets.get(guildId) ?? []) {
      if (packet.channelId !== channelId) continue;
      if (packet.at < startsAt || packet.at >= endsAt) continue;
      const speaker = speakers.get(packet.userId);
      if (speaker) speaker.push(packet);
      else speakers.set(packet.userId, [packet]);
    }
    return speakers;
  }

  clear(guildId: string) {
    this.packets.delete(guildId);
  }
}
