// Run with `nx test jankbot-gateway` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { RecentAudio } from './recent-audio.ts';

const GUILD = 'guild';
const packet = (at: number, userId = 'alice', channelId = 'lounge') => ({
  at,
  userId,
  channelId,
  opus: Buffer.from([at % 256]),
});
const heardAt = (
  audio: RecentAudio,
  range: { startsAt: number; endsAt: number; channelId?: string },
) =>
  Object.fromEntries(
    [...audio.between(GUILD, { channelId: 'lounge', ...range })].map(
      ([userId, packets]) => [userId, packets.map(({ at }) => at)],
    ),
  );

describe('RecentAudio', () => {
  it('returns only the time asked for, by speaker', () => {
    const audio = new RecentAudio(60_000);
    for (const at of [0, 1000, 2000, 3000]) audio.add(GUILD, packet(at));
    audio.add(GUILD, packet(3001, 'bob'));
    assert.deepEqual(heardAt(audio, { startsAt: 1000, endsAt: 3000 }), {
      alice: [1000, 2000],
    });
    assert.deepEqual(heardAt(audio, { startsAt: 3000, endsAt: 4000 }), {
      alice: [3000],
      bob: [3001],
    });
  });

  it('leaves out audio from another channel the bot was in', () => {
    const audio = new RecentAudio(60_000);
    audio.add(GUILD, packet(1000, 'alice', 'office'));
    audio.add(GUILD, packet(2000, 'alice', 'lounge'));
    assert.deepEqual(heardAt(audio, { startsAt: 0, endsAt: 5000 }), {
      alice: [2000],
    });
  });

  it('forgets old audio, but none since keptSince', () => {
    const audio = new RecentAudio(10_000);
    for (let at = 0; at <= 100_000; at += 20) audio.add(GUILD, packet(at));
    audio.prune(100_000);
    const { alice } = heardAt(audio, { startsAt: 0, endsAt: 200_000 });
    assert.equal(alice?.[0], audio.keptSince(100_000));
    assert.equal(alice?.at(-1), 100_000);
  });

  it('forgets old audio when nobody has spoken since', () => {
    const audio = new RecentAudio(10_000);
    audio.add(GUILD, packet(1000));
    audio.prune(11_001);
    assert.deepEqual(heardAt(audio, { startsAt: 0, endsAt: 200_000 }), {});
  });

  it('prunes by itself', (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
    const audio = new RecentAudio(10_000);
    audio.add(GUILD, packet(0));
    t.mock.timers.tick(10_000);
    assert.deepEqual(heardAt(audio, { startsAt: 0, endsAt: 1 }), {
      alice: [0],
    });
    t.mock.timers.tick(5_000);
    assert.deepEqual(heardAt(audio, { startsAt: 0, endsAt: 1 }), {});
  });

  it('forgets a guild when told to', () => {
    const audio = new RecentAudio(60_000);
    audio.add(GUILD, packet(1000));
    audio.add('other', packet(1000));
    audio.clear(GUILD);
    assert.deepEqual(heardAt(audio, { startsAt: 0, endsAt: 5000 }), {});
    assert.equal(
      audio.between('other', { channelId: 'lounge', startsAt: 0, endsAt: 5000 })
        .size,
      1,
    );
  });
});
