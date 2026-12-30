// No runtime imports from this repo, so the spec can run this file on Node's type stripping.

/** Discord's own format, which clips keep. */
export const CLIP_SAMPLE_RATE = 48_000;
export const CLIP_CHANNELS = 2;

const BYTES_PER_SAMPLE = 2;
const FULL_SCALE = 32_768;
/** Discord sends 20ms per packet. */
const PACKET_MS = 20;
/**
 * A packet this late carries on from the one before it: the network held it up. Any later and the
 * speaker paused, since Discord sends nothing during silence.
 */
const MAX_JITTER_MS = 100;

/** An Opus packet, with when it arrived in ms from the start of the clip. */
export interface TimedPacket {
  atMs: number;
  opus: Buffer;
}

/**
 * When to play each of one speaker's packets. Packets arrive unevenly, so playing each when it
 * arrived would leave gaps and overlaps mid-word: they're played back to back, and only a pause
 * moves on to when the next one arrived.
 */
export function schedulePackets(
  packets: readonly TimedPacket[],
): TimedPacket[] {
  let next = -Infinity;
  return packets.map(({ atMs, opus }) => {
    const playAt = atMs - next > MAX_JITTER_MS ? atMs : next;
    next = playAt + PACKET_MS;
    return { atMs: playAt, opus };
  });
}

/** Overlays speakers on one timeline, as interleaved samples where 1 is full scale. */
export class ClipMix {
  private readonly samples: Float32Array;
  /** The part of the timeline with audio in it, in samples. */
  private from = Infinity;
  private to = 0;

  constructor(durationMs: number) {
    this.samples = new Float32Array(toSampleIndex(durationMs));
  }

  /**
   * `decode` turns one of the speaker's packets into 16-bit PCM in the clip's format. It keeps state
   * between packets, so each speaker needs their own. Returns how many packets it couldn't decode,
   * which are left silent.
   */
  addSpeaker(
    packets: readonly TimedPacket[],
    decode: (opus: Buffer) => Buffer,
  ): number {
    let undecodable = 0;
    for (const { atMs, opus } of schedulePackets(packets)) {
      let pcm: Buffer;
      try {
        pcm = decode(opus);
      } catch {
        undecodable++;
        continue;
      }
      this.addPcm(toSampleIndex(atMs), pcm);
    }
    return undecodable;
  }

  /**
   * The mix from the first sound to the last, so a clip doesn't open with the silence before anyone
   * spoke. Louder than full scale where people talked over each other. Empty if nothing was added.
   */
  trimmed(): Float32Array {
    return this.samples.subarray(Math.min(this.from, this.to), this.to);
  }

  private addPcm(start: number, pcm: Buffer) {
    const count = Math.min(
      Math.floor(pcm.length / BYTES_PER_SAMPLE),
      this.samples.length - start,
    );
    if (count <= 0) return;
    for (let i = 0; i < count; i++) {
      const sample = pcm.readInt16LE(i * BYTES_PER_SAMPLE) / FULL_SCALE;
      this.samples[start + i] = (this.samples[start + i] ?? 0) + sample;
    }
    this.from = Math.min(this.from, start);
    this.to = Math.max(this.to, start + count);
  }
}

export function clipDurationMs(samples: Float32Array): number {
  return Math.round((samples.length / CLIP_CHANNELS / CLIP_SAMPLE_RATE) * 1000);
}

/** Always the first channel's sample, so channels never swap. */
function toSampleIndex(ms: number): number {
  return Math.round((ms * CLIP_SAMPLE_RATE) / 1000) * CLIP_CHANNELS;
}
