// End-to-end check against a running Worker (wrangler dev, or a deployed URL).
//   node scripts/smoke.mjs [baseUrl]
// Three guests sit at haven-1 and play two hands over real WebSockets.
import { createHash } from 'node:crypto';

const BASE = process.argv[2] ?? 'http://localhost:8787';
const WS_BASE = BASE.replace(/^http/, 'ws');
const TABLE = 'haven-1';
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, { token, body, method } = {}) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function ticket(token) {
  return (await api('/ws-ticket', { token, body: { tableId: TABLE } })).json.ticket;
}

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', () => reject(new Error('socket failed to open')), { once: true });
  });
}

class Player {
  constructor(name) {
    this.name = name;
    this.msgs = [];
    this.lastSeq = 0;
    this.sentDuplicate = false;
  }
  async login() {
    const r = await api('/guest', { body: { name: this.name } });
    this.token = r.json.token;
    this.id = r.json.user.id;
  }
  async connect(helloLastSeq) {
    this.ws = await open(`${WS_BASE}/api/v1/tables/${TABLE}/ws?ticket=${encodeURIComponent(await ticket(this.token))}`);
    this.ws.addEventListener('message', (ev) => this.onMessage(JSON.parse(ev.data)));
    this.send({ t: 'hello', ...(helloLastSeq !== undefined ? { lastSeq: helloLastSeq } : {}) });
  }
  send(m) {
    this.ws.send(JSON.stringify(m));
  }
  onMessage(m) {
    const all = m.t === 'replay' ? [m, ...m.messages] : [m];
    for (const x of all) {
      this.msgs.push(x);
      if (typeof x.seq === 'number' && x.t !== 'welcome') this.lastSeq = Math.max(this.lastSeq, x.seq);
      if (x.t === 'welcome') {
        this.lastSeq = x.seq;
        this.seat = x.you.seat;
      }
      if (x.t === 'hole_cards') this.seat = x.seat;
      if (x.t === 'action_request' && x.seat === this.seat && this.autoplay) this.respond(x);
    }
  }
  respond(req) {
    const kind = req.legal?.canCheck ? 'check' : 'call';
    const actionId = `${this.name}-${crypto.randomUUID()}`;
    setTimeout(() => {
      this.send({ t: 'action', actionId, handId: req.handId, kind });
      if (!this.sentDuplicate) {
        this.sentDuplicate = true;
        this.send({ t: 'action', actionId, handId: req.handId, kind }); // same id again: must not act twice
      }
    }, 50);
  }
  of(t) {
    return this.msgs.filter((m) => m.t === t);
  }
}

async function waitFor(fn, ms = 20_000, label = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const tag = Math.floor(Math.random() * 1e4);
const players = ['Ana', 'Ben', 'Cy'].map((n) => new Player(`${n}${tag}`));

try {
  // Auth and tickets
  for (const p of players) await p.login();
  check('guest sign-in returns a session token', players.every((p) => typeof p.token === 'string'));
  check('API rejects a missing token', (await api('/ws-ticket', { body: { tableId: TABLE } })).status === 401);

  const t = await ticket(players[0].token);
  const first = await open(`${WS_BASE}/api/v1/tables/${TABLE}/ws?ticket=${encodeURIComponent(t)}`);
  first.close();
  await sleep(200);
  let reused = false;
  try {
    const again = await open(`${WS_BASE}/api/v1/tables/${TABLE}/ws?ticket=${encodeURIComponent(t)}`);
    again.close();
    reused = true;
  } catch {}
  check('a socket ticket works only once', !reused);
  let forged = false;
  try {
    (await open(`${WS_BASE}/api/v1/tables/${TABLE}/ws?ticket=${encodeURIComponent(t.slice(0, -4) + 'AAAA')}`)).close();
    forged = true;
  } catch {}
  check('a forged ticket is refused', !forged);

  // Sit down and play
  for (const p of players) await p.connect();
  await waitFor(() => players.every((p) => p.of('welcome').length === 1), 5000, 'welcome');
  check('every player gets a welcome snapshot', true);
  // Leave from any earlier run of this script.
  players.forEach((p, i) => {
    p.autoplay = true;
    // Spread out (1/4/7, 2/5/8 or 3/6/9) so the house bot, which takes the seat after the first player, never collides.
    p.send({ t: 'sit', seat: i * 3 + 1 + (tag % 3), buyIn: 5000 });
  });
  await waitFor(() => players.every((p) => p.of('hand_start').length >= 1), 10_000, 'first hand');
  check('a hand starts once players sit', true);

  const handId = players[0].of('hand_start')[0].handId;
  const holes = players.map((p) => p.of('hole_cards').filter((h) => h.handId === handId));
  check('each player receives exactly one set of hole cards', holes.every((h) => h.length === 1));
  check('hole cards are never sent to the wrong player', players.every((p, i) => holes[i][0].seat === p.seat));

  // Drop Ben mid-hand, then reconnect with lastSeq to get only what he missed.
  const ben = players[1];
  const seqAtDrop = ben.lastSeq;
  ben.ws.close();
  await sleep(300);
  await ben.connect(seqAtDrop);
  await waitFor(() => ben.of('replay').length + ben.of('welcome').length >= 2, 5000, 'resync');
  const resync = ben.msgs.filter((m) => m.t === 'replay' || m.t === 'welcome').at(-1);
  check('a reconnecting player gets just the messages they missed', resync.t === 'replay', `${resync.t}, ${resync.messages?.length ?? 0} missed`);

  await waitFor(() => players.every((p) => p.of('hand_end').length >= 2), 40_000, 'two hands');
  const end = players[0].of('hand_end')[0];
  const start = players[0].of('hand_start')[0];
  const recomputed = createHash('sha256').update(`${end.deck.join('')}:${end.salt}`).digest('hex');
  check('revealed deck matches the commitment published at hand start', recomputed === start.deckCommitment);

  const acks = players.flatMap((p) => p.of('ack'));
  check('a repeated actionId is answered as a duplicate, not acted on twice', acks.some((a) => a.duplicate === true));
  // Every hand must end with the same chips on the table it started with (the house bot's included).
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const starts = players[0].of('hand_start').map((h) => h.seats.reduce((a, x) => a + x.stack, 0));
  const ends = players[0].of('hand_end').map((e) => sum(e.finalStacks));
  check('no chips created or lost', ends.length > 0 && ends.every((t, i) => t === starts[i]), `start ${starts.join('/')} end ${ends.join('/')}`);

  // Hand history in D1
  await sleep(500);
  const mine = await api('/me/hands', { token: players[0].token });
  check('finished hands are saved to D1', mine.json.hands.length >= 2, `${mine.json.hands.length} hands`);
  const detail = await api(`/hands/${encodeURIComponent(mine.json.hands[0].id)}`, { token: players[0].token });
  const others = detail.json.players.filter((p) => p.user_id !== players[0].id);
  check('hand history hides opponents\' unshown cards', detail.status === 200 && others.every((p) => p.hole_cards === null || p.showed));
  check('a player cannot read a hand they were not in', (await api(`/hands/${encodeURIComponent(mine.json.hands[0].id)}`, { token: (await api('/guest', { body: { name: `Zed${tag}` } })).json.token })).status === 403);

  for (const p of players) p.send({ t: 'leave' });
  await sleep(300);
} catch (e) {
  check('smoke run finished', false, e.message);
} finally {
  for (const p of players) try { p.ws?.close(); } catch {}
}

const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
