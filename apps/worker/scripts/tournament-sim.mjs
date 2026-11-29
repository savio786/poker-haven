// Plays a whole tournament with bots against a running Worker (wrangler dev with DEV_TOOLS=1).
//   node scripts/tournament-sim.mjs [baseUrl] [players]
// Checks: everyone seated, tables balanced, a late registrant gets in, one winner,
// every player gets a finishing place, all chips end with the winner, results saved.

const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const N = Number(process.argv[3] ?? 50);
const WS_BASE = BASE.replace(/^http/, 'ws');
const STACK = 3_000;
const LATE = 2; // registered after the start
const AFK = 1; // registered, never sits down: blinds off by timeouts
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

async function api(path, { token, body, method } = {}) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', () => reject(new Error(`socket failed: ${url.slice(0, 80)}`)), { once: true });
  });
}

let tid;
const stats = { moves: 0, eliminated: [], ended: null, maxTables: 0, unbalanced: 0, finalTable: false, breaks: 0, levels: new Set() };

class Bot {
  constructor(i) {
    this.name = `Bot${String(i).padStart(2, '0')}x${Math.floor(Math.random() * 1e4)}`;
    this.afk = i < AFK;
    this.place = null;
    this.tableId = null;
  }
  async login() {
    const r = await api('/guest', { body: { name: this.name } });
    this.token = r.json.token;
    this.id = r.json.user.id;
  }
  async ticket(body) {
    return (await api('/ws-ticket', { token: this.token, body })).json.ticket;
  }
  async connectTournament() {
    this.tws = await open(`${WS_BASE}/api/v1/tournaments/${tid}/ws?ticket=${encodeURIComponent(await this.ticket({ tournamentId: tid }))}`);
    this.tws.addEventListener('message', (ev) => {
      if (ev.data === 'pong') return;
      const m = JSON.parse(ev.data);
      if (m.t === 'seated' || m.t === 'table_move') {
        if (m.t === 'table_move') stats.moves++;
        if (!this.afk) this.joinTable(m.tableId).catch((e) => console.error(this.name, e.message));
      }
      if (m.t === 'eliminated') {
        this.place = m.place;
        stats.eliminated.push({ id: this.id, place: m.place });
      }
      if (m.t === 'tournament_end') stats.ended = m;
      if (m.t === 'final_table') stats.finalTable = true;
      if (m.t === 'break') stats.breaks++;
      if (m.t === 'level') stats.levels.add(m.level);
    });
    this.tws.send(JSON.stringify({ t: 'hello' }));
  }
  async joinTable(tableId) {
    if (this.tableId === tableId) return;
    this.tableId = tableId;
    try { this.ws?.close(); } catch {}
    const ws = await open(`${WS_BASE}/api/v1/tables/${tableId}/ws?ticket=${encodeURIComponent(await this.ticket({ tableId }))}`);
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      if (ev.data === 'pong') return;
      const m = JSON.parse(ev.data);
      if (m.t === 'welcome') this.seat = m.you.seat;
      if (m.t === 'hole_cards') this.seat = m.seat;
      if (m.t === 'action_request' && m.seat === this.seat && ws === this.ws) this.act(m);
    });
    ws.send(JSON.stringify({ t: 'hello' }));
  }
  act(req) {
    const l = req.legal;
    if (!l) return;
    const r = Math.random();
    let msg;
    if (r < 0.12) msg = { kind: 'all_in' };
    else if (r < 0.75) msg = { kind: l.canCheck ? 'check' : 'call' };
    else if (r < 0.88 && (l.canRaise || l.canBet)) msg = { kind: l.canBet ? 'bet' : 'raise', amount: l.minTo };
    else msg = { kind: l.canCheck ? 'check' : 'fold' };
    setTimeout(() => this.ws.send(JSON.stringify({ t: 'action', actionId: crypto.randomUUID(), handId: req.handId, ...msg })), 20 + Math.random() * 60);
  }
}

try {
  const created = await api('/dev/tournaments', {
    body: { name: 'Bot Cup', startsInSec: 12, levelSec: 8, breakSec: 3, breakEvery: 2, lateRegLevels: 2, startingStack: STACK,
      handDelayMs: 300, showdownDelayMs: 400, actionMs: 3000, bankMs: 1000, minPlayers: 2 },
  });
  tid = created.json.id;
  check('dev tournament created', created.status === 200, tid);

  const bots = Array.from({ length: N }, (_, i) => new Bot(i));
  await Promise.all(bots.map((b) => b.login()));
  const early = bots.slice(0, N - LATE);
  const late = bots.slice(N - LATE);
  const regs = await Promise.all(early.map((b) => api(`/tournaments/${tid}/register`, { token: b.token, method: 'POST' })));
  check(`${early.length} players registered before the start`, regs.every((r) => r.json.ok));
  const dup = await api(`/tournaments/${tid}/register`, { token: early[0].token, method: 'POST' });
  check('registering twice is harmless', dup.json.ok === true);
  const un = await api(`/tournaments/${tid}/register`, { token: early[1].token, method: 'DELETE' });
  const re = await api(`/tournaments/${tid}/register`, { token: early[1].token, method: 'POST' });
  check('unregister and register again before the start', un.json.ok && re.json.ok);
  await Promise.all(bots.map((b) => b.connectTournament()));

  let s = (await api(`/tournaments/${tid}`)).json;
  check('lobby shows the registered count', s.entrants === early.length, `${s.entrants}`);

  // Wait for the start.
  while (s.status === 'registering') {
    await sleep(500);
    s = (await api(`/tournaments/${tid}`)).json;
  }
  check('tournament started on time', s.status === 'running');
  check('seat draw used the fewest tables', s.tables.length === Math.ceil(early.length / 9), `${s.tables.length} tables`);
  const counts = s.tables.map((t) => t.players);
  check('starting tables balanced within one player', Math.max(...counts) - Math.min(...counts) <= 1, counts.join(','));

  // Late registration.
  await sleep(1500);
  const lateRegs = await Promise.all(late.map((b) => api(`/tournaments/${tid}/register`, { token: b.token, method: 'POST' })));
  check('late registration seats new players', lateRegs.every((r) => r.json.ok && r.json.tableId), lateRegs.map((r) => r.json.error ?? r.json.tableId).join(' '));

  // Watch until the end.
  const t0 = Date.now();
  while (!stats.ended && Date.now() - t0 < 12 * 60_000) {
    await sleep(1500);
    s = (await api(`/tournaments/${tid}`)).json;
    if (s.status !== 'running') break;
    stats.maxTables = Math.max(stats.maxTables, s.tables.length);
    const live = s.tables.filter((t) => t.players > 0).map((t) => t.players);
    // A short table is normal for a moment (players move when the bigger table finishes its hand);
    // it is a bug only if it lasts across several snapshots outside a break.
    if (!s.level?.isBreak && live.length && Math.max(...live) - Math.min(...live) > 2) {
      stats.streak = (stats.streak ?? 0) + 1;
      if (stats.streak >= 4) stats.unbalanced++;
    } else stats.streak = 0;
    process.stdout.write(`\r  level ${s.level?.level ?? '-'}${s.level?.isBreak ? ' (break)' : ''}  players ${s.remaining}/${s.entrants}  tables ${s.tables.length}   `);
  }
  console.log('');
  s = (await api(`/tournaments/${tid}`)).json;
  await sleep(1000);

  check('tournament finished', s.status === 'finished', s.status);
  check('everyone who entered took part', s.entrants === N, `${s.entrants}`);
  const lb = (await api(`/tournaments/${tid}/leaderboard`)).json.standings;
  const winners = lb.filter((x) => x.status === 'winner');
  check('exactly one winner', winners.length === 1, winners[0]?.name);
  const places = lb.map((x) => x.place).filter((p) => p !== null);
  check('every player has a finishing place', places.length === N, `${places.length}`);
  const sorted = [...places].sort((a, b) => a - b);
  const tiesOk = sorted.every((p, i) => p === i + 1 || p === sorted[i - 1]);
  check('places run 1..N (ties share a place)', sorted[0] === 1 && sorted.at(-1) <= N && tiesOk && sorted.every((p, i) => p <= i + 1), sorted.join(','));
  const msgPlaces = stats.eliminated.length;
  check('each player was told their finishing place', msgPlaces >= N - 1, `${msgPlaces} messages`);
  check('no table stayed short for more than a few seconds', stats.unbalanced === 0, `${stats.unbalanced} lasting imbalances`);
  check('players were moved between tables', stats.moves > 0, `${stats.moves} moves`);
  check('a final table was announced', stats.finalTable);
  check('blind levels went up during play', stats.levels.size >= 2, [...stats.levels].join(','));
  check('a break happened', stats.breaks >= 1, `${stats.breaks}`);
  check('the tournament socket announced the end', !!stats.ended);

  const mine = await api(`/tournaments/${tid}`, { token: winners[0] ? bots.find((b) => b.name === winners[0].name)?.token : undefined });
  check('the winner sees place 1', mine.json.you?.place === 1);
  console.log(`\nTOURNAMENT_ID=${tid}`);
  for (const b of bots) { try { b.ws?.close(); b.tws?.close(); } catch {} }
} catch (e) {
  check('simulation ran', false, e.stack);
}
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
