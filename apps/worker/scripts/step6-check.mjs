// End-to-end checks for accounts, prizes, seasons, notifications, admin and fairness flags.
//   node scripts/step6-check.mjs [baseUrl]      (needs wrangler dev with DEV_TOOLS=1 and ADMIN_EMAILS=admin@example.com)
const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const WS = BASE.replace(/^http/, 'ws');
const tag = Math.floor(Math.random() * 1e6);
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(ok);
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
const outbox = async () => (await api('/dev/outbox')).json.emails;
const linkToken = (text) => /token=([A-Za-z0-9_\-.%]+)/.exec(text)?.[1];
const open = (url) => new Promise((res, rej) => { const ws = new WebSocket(url); ws.onopen = () => res(ws); ws.onerror = () => rej(new Error('socket failed')); });

/** A player who joins a tournament and plays (mostly all-in so it finishes quickly). */
async function player(token, tid) {
  let table = null, ws = null, seat = null;
  const join = async (tableId) => {
    if (table === tableId) return;
    table = tableId;
    try { ws?.close(); } catch {}
    const { json } = await api('/ws-ticket', { token, body: { tableId } });
    const me = (ws = await open(`${WS}/api/v1/tables/${tableId}/ws?ticket=${encodeURIComponent(json.ticket)}`));
    ws.onmessage = (ev) => {
      if (ev.data === 'pong') return;
      const m = JSON.parse(ev.data);
      if (m.t === 'welcome') seat = m.you.seat;
      if (m.t === 'hole_cards') seat = m.seat;
      if (m.t === 'action_request' && m.seat === seat && m.legal && me === ws) {
        const l = m.legal;
        // Mostly passive, and usually fold to a big bet, so the tournament lasts long enough
        // for players on one network to share several hands (the same-IP check needs 3).
        const big = !l.canCheck && l.callAmount > l.maxTo / 3;
        const kind = Math.random() < 0.1 ? 'all_in' : l.canCheck ? 'check' : big && Math.random() < 0.8 ? 'fold' : 'call';
        setTimeout(() => ws.send(JSON.stringify({ t: 'action', actionId: crypto.randomUUID(), handId: m.handId, kind })), 30 + Math.random() * 40);
      }
    };
    ws.send(JSON.stringify({ t: 'hello' }));
  };
  const { json } = await api('/ws-ticket', { token, body: { tournamentId: tid } });
  const tws = await open(`${WS}/api/v1/tournaments/${tid}/ws?ticket=${encodeURIComponent(json.ticket)}`);
  tws.onmessage = (ev) => {
    if (ev.data === 'pong') return;
    const m = JSON.parse(ev.data);
    if (m.t === 'seated' || m.t === 'table_move') join(m.tableId).catch(() => {});
  };
  return () => { try { ws?.close(); tws.close(); } catch {} };
}

try {
  /* ---------- accounts ---------- */
  const email = `ana${tag}@example.test`;
  const reg = await api('/auth/register', { body: { email, password: 'river-queen-77', name: `Ana${tag % 100000}`, confirmed18: true } });
  check('create an account', reg.status === 200 && !!reg.json.token, reg.json?.error);
  const ana = reg.json.token;
  check('weak passwords are refused', (await api('/auth/register', { body: { email: `x${tag}@example.test`, password: 'password', name: `X${tag % 10000}`, confirmed18: true } })).status === 400);
  check('under-18 sign-ups are refused', (await api('/auth/register', { body: { email: `y${tag}@example.test`, password: 'good-pass-123', name: `Y${tag % 10000}`, confirmed18: false } })).status === 400);
  check('the same email cannot sign up twice', (await api('/auth/register', { body: { email, password: 'river-queen-77', name: `Dup${tag % 10000}`, confirmed18: true } })).status === 409);

  let mails = await outbox();
  const verifyMail = mails.find((m) => m.to_email === email && /Confirm/.test(m.subject));
  check('a verification email is sent', !!verifyMail);
  const v = await api('/auth/verify-email', { body: { token: decodeURIComponent(linkToken(verifyMail.text_body)) } });
  check('the verification link confirms the email', v.status === 200);
  check('a verification link works only once', (await api('/auth/verify-email', { body: { token: decodeURIComponent(linkToken(verifyMail.text_body)) } })).status === 400);
  check('profile shows the email as verified', (await api('/me', { token: ana })).json.user.emailVerified === true);

  check('sign in with the right password', (await api('/auth/login', { body: { email, password: 'river-queen-77' } })).status === 200);
  for (let i = 0; i < 5; i++) await api('/auth/login', { body: { email, password: 'wrong-password' } });
  const locked = await api('/auth/login', { body: { email, password: 'river-queen-77' } });
  check('5 wrong passwords lock sign-in for 15 minutes', locked.status === 429, locked.json?.error);

  await api('/auth/password/forgot', { body: { email } });
  mails = await outbox();
  const resetMail = mails.find((m) => m.to_email === email && /Reset/.test(m.subject));
  const reset = await api('/auth/password/reset', { body: { token: decodeURIComponent(linkToken(resetMail.text_body)), password: 'new-river-queen-88' } });
  check('password reset by email (also clears the lock)', reset.status === 200 && (await api('/auth/login', { body: { email, password: 'new-river-queen-88' } })).status === 200);
  check('forgot-password gives the same answer for unknown emails', (await api('/auth/password/forgot', { body: { email: `nobody${tag}@example.test` } })).status === 200);

  const guest = await api('/guest', { body: { name: `Gus${tag % 100000}` } });
  const up = await api('/auth/register', { token: guest.json.token, body: { email: `gus${tag}@example.test`, password: 'gus-plays-poker', name: '', confirmed18: true } });
  check('a guest keeps their id when they add an email', up.json?.user?.id === guest.json.user.id, up.json?.error);

  /* ---------- admin ---------- */
  let admin = (await api('/auth/login', { body: { email: 'admin@example.com', password: 'admin-pass-123' } })).json?.token;
  if (!admin) admin = (await api('/auth/register', { body: { email: 'admin@example.com', password: 'admin-pass-123', name: `Boss${tag % 10000}`, confirmed18: true } })).json.token;
  check('ADMIN_EMAILS accounts can open the admin overview', (await api('/admin/overview', { token: admin })).status === 200);
  check('players cannot open admin pages', (await api('/admin/overview', { token: ana })).status === 403);

  const bad = await api('/admin/tournaments', { token: admin, body: { name: 'Bad', startsAt: Date.now() + 3600_000, tableSize: 12 } });
  check('admin input is validated', bad.status === 400, bad.json?.error);
  const created = await api('/admin/tournaments', { token: admin, body: { name: `Thursday Turbo ${tag}`, startsAt: Date.now() + 50 * 60_000, levelMinutes: 6, startingStack: 5000, lateRegLevels: 3 } });
  check('admin creates a tournament', created.status === 200, created.json?.id);
  const tid1 = created.json.id;
  const structure = [
    { smallBlind: 25, bigBlind: 50, ante: 0, durationSec: 300 },
    { smallBlind: 50, bigBlind: 100, ante: 0, durationSec: 300 },
    { isBreak: true, durationSec: 120 },
    { smallBlind: 100, bigBlind: 200, ante: 200, durationSec: 300 },
  ];
  const edit = await api(`/admin/tournaments/${tid1}`, { token: admin, method: 'PATCH', body: { name: `Thursday Turbo ${tag} (edited)`, structure } });
  const after = (await api(`/tournaments/${tid1}`)).json;
  check('admin edits name and blind structure before the start', edit.status === 200 && after.name.endsWith('(edited)') && after.structure.length === 4 && after.structure[2].isBreak, edit.json?.error);
  check('blinds that go down are refused', (await api(`/admin/tournaments/${tid1}`, { token: admin, method: 'PATCH', body: { structure: [{ smallBlind: 100, bigBlind: 200, durationSec: 300 }, { smallBlind: 50, bigBlind: 100, durationSec: 300 }] } })).status === 400);

  await api(`/tournaments/${tid1}/register`, { token: ana, method: 'POST' });
  await api('/dev/run-scheduler', { body: {} });
  mails = await outbox();
  const soon = mails.find((m) => m.to_email === email && /Starting soon/.test(m.subject));
  check('registered players get a "starting soon" email an hour before', !!soon, soon?.subject);
  await api('/dev/run-scheduler', { body: {} });
  check('each reminder goes out only once', (await outbox()).filter((m) => m.to_email === email && /Starting soon/.test(m.subject)).length === 1);
  const unsub = await fetch(`${BASE}/api/v1/unsubscribe?token=${linkToken(soon.text_body)}`);
  check('the unsubscribe link in emails works', unsub.status === 200 && (await api('/me', { token: ana })).json.prefs.emailEnabled === false);
  await api('/me/notification-prefs', { token: ana, method: 'PUT', body: { emailEnabled: true, weeklyEnabled: true } });

  const cancel = await api(`/admin/tournaments/${tid1}/cancel`, { token: admin, body: { reason: 'test run' } });
  check('admin cancels a tournament', cancel.status === 200 && (await api(`/tournaments/${tid1}`)).json.status === 'cancelled');

  const weeklyBad = await api('/admin/settings/weekly', { token: admin, method: 'PUT', body: { timeZone: 'Mars/Olympus' } });
  const weeklyOk = await api('/admin/settings/weekly', { token: admin, method: 'PUT', body: { levelMinutes: 12 } });
  check('weekly settings are validated and saved', weeklyBad.status === 400 && weeklyOk.json.weekly.levelMinutes === 12);
  await api('/admin/settings/weekly', { token: admin, method: 'PUT', body: { levelMinutes: 10 } });

  /* ---------- a real (fast) tournament for prizes ---------- */
  const t = await api('/dev/tournaments', { body: { name: `Prize Test ${tag}`, startsInSec: 8, levelSec: 6, breakSec: 0, lateRegLevels: 0, startingStack: 1000, handDelayMs: 200, showdownDelayMs: 300, actionMs: 3000, bankMs: 500 } });
  const tid = t.json.id;
  const tokens = [ana];
  for (let i = 0; i < 11; i++) tokens.push((await api('/guest', { body: { name: `Bot${tag % 10000}x${i}` } })).json.token);
  for (const tk of tokens) await api(`/tournaments/${tid}/register`, { token: tk, method: 'POST' });
  const stops = [];
  for (const tk of tokens) stops.push(await player(tk, tid));
  let s = (await api(`/tournaments/${tid}`)).json;
  const t0 = Date.now();
  while (s.status !== 'finished' && Date.now() - t0 < 5 * 60_000) {
    await sleep(1000);
    s = (await api(`/tournaments/${tid}`)).json;
  }
  stops.forEach((f) => f());
  check('the prize test tournament finished', s.status === 'finished', `${s.entrants} players`);
  await sleep(1500);

  const list = (await api('/admin/tournaments', { token: admin })).json.tournaments;
  check('prizes were awarded exactly once', !!list.find((x) => x.id === tid)?.prizes_awarded_at);
  check('awarding again is refused', (await api(`/admin/tournaments/${tid}/award`, { token: admin, body: {} })).status === 409);
  const lb = (await api('/seasons/current/leaderboard')).json;
  const mine = (await api('/me/results', { token: ana })).json;
  const myResult = mine.results.find((r) => r.id === tid);
  check('my result has a place and season points', !!myResult && myResult.points >= 5, myResult && `${myResult.place} of ${myResult.entrants}, +${myResult.points}`);
  check('the season leaderboard includes the tournament', lb.standings.some((r) => r.user_id === reg.json.user.id) && lb.total >= 12, `${lb.season.name}: ${lb.total} players`);
  const firstBadge = mine.badges.some((b) => b.id === 'first-tournament');
  check('a first tournament earns the "First Shuffle" badge', firstBadge);
  const winner = (await api(`/tournaments/${tid}/leaderboard`)).json.standings.find((x) => x.status === 'winner');
  const winnerProfile = (await api(`/players/${winner.userId}`)).json;
  check('the winner gets the Champion badge', winnerProfile.badges.some((b) => b.id === 'champion'), winnerProfile.player.name);
  const notes = (await api('/me/notifications', { token: ana })).json.notifications;
  check('a result notice appears in the app', notes.some((n) => n.kind === 'result'), notes.find((n) => n.kind === 'result')?.title);
  check('the result email goes out when points or badges were earned', (await outbox()).some((m) => m.to_email === email && /(result|won)/i.test(m.subject)));

  const me = (await api('/me', { token: ana })).json;
  const ownedLocked = me.cosmetics.find((x) => !x.owned);
  check('locked cosmetics cannot be equipped', (await api('/me/cosmetics/equip', { token: ana, method: 'PUT', body: { cosmeticId: ownedLocked.id } })).status === 403);
  const eq = await api('/me/cosmetics/equip', { token: ana, method: 'PUT', body: { cosmeticId: 'felt-crimson' } });
  check('owned cosmetics can be equipped', eq.status === 200 && (await api('/me', { token: ana })).json.equipped.felt === 'crimson');

  /* ---------- fairness flags + bans ---------- */
  const scan = await api('/admin/flags/scan', { token: admin, body: { hours: 1 } });
  const flags = (await api('/admin/flags', { token: admin })).json.flags;
  check('the scan flags same-IP players who sat together', flags.some((f) => f.kind === 'same_ip'), JSON.stringify(scan.json?.found));
  const f0 = flags[0];
  check('admin can dismiss a flag', (await api(`/admin/flags/${f0.id}`, { token: admin, method: 'PATCH', body: { status: 'dismissed' } })).status === 200);

  const victim = (await api('/guest', { body: { name: `Cheat${tag % 10000}` } })).json;
  await api(`/admin/users/${victim.user.id}/ban`, { token: admin, body: { reason: 'collusion' } });
  const blocked = await api('/ws-ticket', { token: victim.token, body: { tableId: 'haven-1' } });
  check('a banned player is locked out at once', blocked.status === 403, blocked.json?.error);
  await api(`/admin/users/${victim.user.id}/unban`, { token: admin, body: {} });
  check('and let back in after an unban', (await api('/ws-ticket', { token: victim.token, body: { tableId: 'haven-1' } })).status === 200);

  const someHand = (await api('/me/hands', { token: ana })).json.hands[0];
  const full = await api(`/admin/hands/${encodeURIComponent(someHand.id)}`, { token: admin });
  check('admins can open any hand with every player\'s cards for disputes', full.status === 200 && full.json.players.every((p) => p.hole_cards));
  const auditLog = (await api('/admin/audit', { token: admin })).json.audit;
  check('admin actions are written to the audit log', ['tournament.create', 'tournament.cancel', 'user.ban', 'hand.view'].every((a) => auditLog.some((x) => x.action === a)));
} catch (e) {
  check('checks ran', false, e.stack);
}
const failed = checks.filter((x) => !x).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
