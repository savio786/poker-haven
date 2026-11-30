import { describe, expect, it } from 'vitest';
import { seededRandomInt } from '@poker-haven/engine';
import { dumpFindings, sameIpFindings, timingFindings } from '../src/fairness.js';

describe('robot-like timing', () => {
  const rand = seededRandomInt(3);
  const human = Array.from({ length: 120 }, () => ({ userId: 'human', ms: 1200 + rand(9000) }));
  const bot = Array.from({ length: 120 }, () => ({ userId: 'bot', ms: 300 + rand(60) }));
  const slowBot = Array.from({ length: 120 }, () => ({ userId: 'slowbot', ms: 4000 + rand(300) }));

  it('flags fast, even timing and steady timing, not normal play', () => {
    const f = timingFindings([...human, ...bot, ...slowBot]);
    expect(f.map((x) => x.userId).sort()).toEqual(['bot', 'slowbot']);
    expect(f.find((x) => x.userId === 'bot')!.stdevMs).toBeLessThan(30);
  });

  it('needs enough actions to judge', () => {
    expect(timingFindings(bot.slice(0, 39))).toEqual([]);
  });
});

describe('same IP at the same table', () => {
  it('flags pairs who share an IP and played 3+ hands together', () => {
    const hp = ['h1', 'h2', 'h3', 'h4'].flatMap((h) => [{ handId: h, userId: 'a' }, { handId: h, userId: 'b' }, { handId: h, userId: 'c' }]);
    const ips = [{ userId: 'a', ipHash: 'x' }, { userId: 'b', ipHash: 'x' }, { userId: 'c', ipHash: 'y' }];
    expect(sameIpFindings(hp, ips)).toEqual([{ userIds: ['a', 'b'], handsTogether: 4, score: expect.any(Number) }]);
  });

  it('ignores shared IPs that never sat together often', () => {
    const hp = [{ handId: 'h1', userId: 'a' }, { handId: 'h1', userId: 'b' }];
    expect(sameIpFindings(hp, [{ userId: 'a', ipHash: 'x' }, { userId: 'b', ipHash: 'x' }])).toEqual([]);
  });
});

describe('chip dumping', () => {
  const dump = (id: string) => ({
    handId: id,
    players: [
      { userId: 'feeder', startStack: 10_000, net: -6_000, folded: true },
      { userId: 'receiver', startStack: 10_000, net: 6_000, folded: false },
    ],
  });

  it('flags a player who keeps folding big investments to the same opponent', () => {
    const f = dumpFindings([dump('1'), dump('2'), dump('3')]);
    expect(f).toEqual([{ from: 'feeder', to: 'receiver', hands: 3, chips: 18_000, score: expect.any(Number) }]);
  });

  it('ignores normal losses: small folds, or losing at showdown', () => {
    const small = { handId: 's', players: [{ userId: 'feeder', startStack: 10_000, net: -500, folded: true }, { userId: 'receiver', startStack: 10_000, net: 500, folded: false }] };
    const showdown = { handId: 'sd', players: [{ userId: 'feeder', startStack: 10_000, net: -9_000, folded: false }, { userId: 'receiver', startStack: 10_000, net: 9_000, folded: false }] };
    expect(dumpFindings([dump('1'), dump('2'), small, showdown, small])).toEqual([]);
  });
});

import { nextQuarterHour } from '../src/clock-time.js';
describe('scheduler clock', () => {
  it('books the next run on the next quarter hour', () => {
    const t = Date.UTC(2026, 10, 29, 10, 7, 30);
    expect(new Date(nextQuarterHour(t)).toISOString()).toBe('2026-11-29T10:15:00.000Z');
    expect(new Date(nextQuarterHour(Date.UTC(2026, 10, 29, 10, 15))).toISOString()).toBe('2026-11-29T10:30:00.000Z');
  });
});
