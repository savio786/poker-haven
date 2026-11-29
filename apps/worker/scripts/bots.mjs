// Adds bots to an existing tournament and plays for them (calls and checks, sometimes raises).
//   node scripts/bots.mjs <tournamentId> [count] [baseUrl]
const [tid, countArg, baseArg] = process.argv.slice(2);
const BASE = baseArg ?? 'http://127.0.0.1:8787';
const WS = BASE.replace(/^http/, 'ws');
const COUNT = Number(countArg ?? 5);
const NAMES = ['Lucky Lou', 'River Rat', 'Ace Ada', 'Big Stack Bo', 'Chip Chen', 'Dealer Dee', 'Flush Fay', 'Nuts Nia', 'Quads Quinn'];

async function api(path, token, body, method) {
  const r = await fetch(`${BASE}/api/v1${path}`, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}
const open = (url) => new Promise((res, rej) => { const ws = new WebSocket(url); ws.onopen = () => res(ws); ws.onerror = () => rej(new Error('socket')); });

for (let i = 0; i < COUNT; i++) {
  const g = await api('/guest', null, { name: `${NAMES[i % NAMES.length]} ${Math.floor(Math.random() * 90 + 10)}`.slice(0, 20) });
  const token = g.token;
  await api(`/tournaments/${tid}/register`, token, {});
  let table = null;
  let ws = null;
  let seat = null;
  const join = async (tableId) => {
    if (table === tableId) return;
    table = tableId;
    try { ws?.close(); } catch {}
    const { ticket } = await api('/ws-ticket', token, { tableId });
    ws = await open(`${WS}/api/v1/tables/${tableId}/ws?ticket=${encodeURIComponent(ticket)}`);
    const me = ws;
    ws.onmessage = (ev) => {
      if (ev.data === 'pong') return;
      const m = JSON.parse(ev.data);
      if (m.t === 'welcome') seat = m.you.seat;
      if (m.t === 'hole_cards') seat = m.seat;
      if (m.t === 'action_request' && m.seat === seat && m.legal && me === ws) {
        const l = m.legal;
        const r = Math.random();
        const msg = r < 0.12 && (l.canRaise || l.canBet) ? { kind: l.canBet ? 'bet' : 'raise', amount: l.minTo } : { kind: l.canCheck ? 'check' : r < 0.85 ? 'call' : 'fold' };
        setTimeout(() => ws.send(JSON.stringify({ t: 'action', actionId: crypto.randomUUID(), handId: m.handId, ...msg })), 400 + Math.random() * 900);
      }
    };
    ws.send(JSON.stringify({ t: 'hello' }));
  };
  const { ticket } = await api('/ws-ticket', token, { tournamentId: tid });
  const tws = await open(`${WS}/api/v1/tournaments/${tid}/ws?ticket=${encodeURIComponent(ticket)}`);
  tws.onmessage = (ev) => {
    if (ev.data === 'pong') return;
    const m = JSON.parse(ev.data);
    if (m.t === 'seated' || m.t === 'table_move') join(m.tableId).catch(() => {});
  };
}
console.log(`${COUNT} bots registered for ${tid}`);
setInterval(() => {}, 1 << 30);
