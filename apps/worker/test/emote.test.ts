import { describe, expect, it } from 'vitest';
import { deckCommitment, newDeck, seededRandomInt, shuffle } from '@poker-haven/engine';
import { EMOTE_GAP_MS, newRoomState, TableRoom, type User } from '../src/room.js';
import { TABLES } from '../src/tables.js';

const ann: User = { id: 'user-ann', name: 'Ann' };
const ben: User = { id: 'user-ben', name: 'Ben' };
function room() {
  const ri = seededRandomInt(3);
  let x = 1;
  return new TableRoom(newRoomState({ ...TABLES['haven-1']!, houseBot: undefined }), {
    deck: () => shuffle(newDeck(), ri), salt: () => 'salt', commit: deckCommitment, random: () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32),
  });
}

describe('quick chat', () => {
  it('shows a preset phrase from a seated player to the whole table, not in the replay buffer', async () => {
    const r = room();
    r.connect(ann, 0);
    await r.message(ann, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    const seqBefore = r.state.seq;
    const e = await r.message(ann, { t: 'emote', key: 'gl' }, 1_000);
    const sent = e.out.find((o) => o.msg.t === 'emote');
    expect(sent?.to).toBeNull();
    expect(sent?.msg).toMatchObject({ t: 'emote', seat: 1, key: 'gl' });
    expect(r.state.seq).toBe(seqBefore);
  });

  it('refuses typed text, watchers and spamming', async () => {
    const r = room();
    r.connect(ann, 0);
    r.connect(ben, 0);
    await r.message(ann, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    const code = async (u: User, key: unknown, at: number) => (await r.message(u, { t: 'emote', key }, at)).out.find((o) => o.msg.t === 'error')?.msg.code;
    expect(await code(ann, 'buy my stuff', 1_000)).toBe('bad_message');
    expect(await code(ben, 'gl', 1_000)).toBe('not_seated');
    expect(await code(ann, 'gg', 1_000)).toBeUndefined();
    expect(await code(ann, 'gg', 1_000 + EMOTE_GAP_MS - 1)).toBe('slow_down');
    expect(await code(ann, 'gg', 1_000 + EMOTE_GAP_MS)).toBeUndefined();
  });
});
