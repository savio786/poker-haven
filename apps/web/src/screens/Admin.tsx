import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { Page } from '../components/TopNav';
import type { TournamentSummary } from '../state/useTournament';

type Tab = 'overview' | 'tournaments' | 'weekly' | 'flags' | 'players' | 'hands' | 'audit' | 'emails';
const TABS: [Tab, string][] = [
  ['overview', 'Overview'], ['tournaments', 'Tournaments'], ['weekly', 'Weekly settings'], ['flags', 'Fairness flags'],
  ['players', 'Players'], ['hands', 'Hand lookup'], ['audit', 'Audit log'], ['emails', 'Emails'],
];

const fmt = (t: number | null | undefined) => (t ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '–');
const field = 'w-full rounded-lg border border-gold-500/40 bg-black/40 px-3 py-2 text-cream focus:border-gold-300 focus:outline-none';

function useAdminApi() {
  const { session } = useMe();
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  async function call<T>(path: string, opts: { body?: unknown; method?: 'GET' | 'POST' | 'PUT' | 'PATCH' } = {}, ok?: string): Promise<T | null> {
    try {
      const r = await api<T>(path, { token: session!.token, ...opts });
      if (ok) setMsg({ text: ok, error: false });
      return r;
    } catch (e) {
      setMsg({ text: (e as Error).message, error: true });
      return null;
    }
  }
  return { call, msg, clear: () => setMsg(null) };
}

function Card({ title, children, actions }: { title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-black/40">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
        <h2 className="font-display text-2xl text-gold-300">{title}</h2>
        {actions}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

/* ---------- overview ---------- */

function Overview({ call }: ReturnType<typeof useAdminApi>) {
  const [o, setO] = useState<Record<string, number | boolean> | null>(null);
  useEffect(() => void call<Record<string, number | boolean>>('/admin/overview').then(setO), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!o) return <p className="text-cream/60">Loading…</p>;
  const items: [string, string][] = [
    ['Accounts', String(o.accounts)], ['Guests', String(o.guests)], ['Banned', String(o.banned)], ['Open flags', String(o.openFlags)],
    ['Upcoming / running', String(o.upcoming)], ['Hands today', String(o.handsToday)], ['Emails today', `${o.emailsToday} / ${o.emailCap}`],
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {items.map(([k, v]) => (
          <div key={k} className="rounded-xl border border-white/10 bg-black/40 p-3">
            <div className="text-xs uppercase tracking-wider text-cream/55">{k}</div>
            <div className="font-display text-3xl text-cream">{v}</div>
          </div>
        ))}
      </div>
      {!o.emailLive && <p className="rounded-xl bg-[#2f7fc4]/80 px-4 py-2 text-sm text-white">Emails are not being sent: RESEND_API_KEY is not set, so they are only recorded (see the Emails tab).</p>}
    </div>
  );
}

/* ---------- tournaments ---------- */

interface TRow {
  id: string; name: string; status: string; starts_at: number; entrants: number; max_players: number; starting_stack: number;
  table_size: number; late_reg_levels: number; prizes_awarded_at: number | null; recurrence_rule: string | null;
}

interface LevelRow { smallBlind: number; bigBlind: number; ante: number; durationSec: number; isBreak: boolean }

function toLocalInput(t: number) {
  const d = new Date(t - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

function StructureEditor({ rows, setRows }: { rows: LevelRow[]; setRows: (r: LevelRow[]) => void }) {
  const set = (i: number, patch: Partial<LevelRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  let level = 0;
  return (
    <div className="max-h-80 overflow-auto rounded-lg border border-white/10">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-wine-900 text-xs uppercase tracking-wider text-cream/55">
          <tr><th className="px-2 py-1 text-left">Level</th><th className="px-2 py-1">Small</th><th className="px-2 py-1">Big</th><th className="px-2 py-1">Ante</th><th className="px-2 py-1">Min</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-white/5">
              <td className="px-2 py-1 text-cream/80">{r.isBreak ? <span className="text-[#8ff0b0]">Break</span> : ++level}</td>
              {(['smallBlind', 'bigBlind', 'ante'] as const).map((k) => (
                <td key={k} className="px-1 py-1">{!r.isBreak && <input aria-label={`${k} level ${level}`} type="number" min={0} className="w-24 rounded border border-white/15 bg-black/40 px-2 py-1 text-cream" value={r[k]} onChange={(e) => set(i, { [k]: Number(e.target.value) })} />}</td>
              ))}
              <td className="px-1 py-1"><input aria-label="minutes" type="number" min={1} className="w-16 rounded border border-white/15 bg-black/40 px-2 py-1 text-cream" value={Math.round(r.durationSec / 60)} onChange={(e) => set(i, { durationSec: Number(e.target.value) * 60 })} /></td>
              <td className="px-1 py-1 text-right"><button type="button" aria-label="Remove row" className="text-cream/60 hover:text-red-300" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-2 border-t border-white/10 p-2">
        <button type="button" className="btn btn-dark px-3 py-1 text-sm" onClick={() => { const last = [...rows].reverse().find((r) => !r.isBreak); setRows([...rows, { smallBlind: (last?.smallBlind ?? 50) * 2, bigBlind: (last?.bigBlind ?? 100) * 2, ante: last?.ante ? last.ante * 2 : 0, durationSec: last?.durationSec ?? 600, isBreak: false }]); }}>+ Level</button>
        <button type="button" className="btn btn-dark px-3 py-1 text-sm" onClick={() => setRows([...rows, { smallBlind: 0, bigBlind: 0, ante: 0, durationSec: 300, isBreak: true }])}>+ Break</button>
      </div>
    </div>
  );
}

function TournamentForm({ api: a, editing, onDone }: { api: ReturnType<typeof useAdminApi>; editing: TRow | null; onDone: () => void }) {
  const [name, setName] = useState(editing?.name ?? '');
  const [startsAt, setStartsAt] = useState(toLocalInput(editing?.starts_at ?? Date.now() + 24 * 3_600_000));
  const [stack, setStack] = useState(editing?.starting_stack ?? 10_000);
  const [tableSize, setTableSize] = useState(editing?.table_size ?? 9);
  const [maxPlayers, setMaxPlayers] = useState(editing?.max_players ?? 500);
  const [lateReg, setLateReg] = useState(editing?.late_reg_levels ?? 6);
  const [levelMinutes, setLevelMinutes] = useState(10);
  const [rows, setRows] = useState<LevelRow[] | null>(null);

  useEffect(() => {
    if (editing) void api<TournamentSummary>(`/tournaments/${editing.id}`).then((s) => setRows(s.structure.map((l) => ({ smallBlind: l.smallBlind, bigBlind: l.bigBlind, ante: l.ante, durationSec: l.durationSec, isBreak: l.isBreak }))));
  }, [editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = { name, startsAt: new Date(startsAt).getTime(), startingStack: stack, tableSize, maxPlayers, lateRegLevels: lateReg };
    if (rows) body.structure = rows;
    else body.levelMinutes = levelMinutes;
    const r = editing
      ? await a.call(`/admin/tournaments/${editing.id}`, { body, method: 'PATCH' }, 'Tournament updated')
      : await a.call('/admin/tournaments', { body }, 'Tournament created');
    if (r) onDone();
  }

  const num = (label: string, v: number, set: (n: number) => void, min: number, max: number) => (
    <label className="text-sm text-cream/75">{label}<input type="number" min={min} max={max} className={field} value={v} onChange={(e) => set(Number(e.target.value))} /></label>
  );

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-cream/75">Name<input className={field} value={name} onChange={(e) => setName(e.target.value)} required minLength={3} maxLength={60} /></label>
        <label className="text-sm text-cream/75">Starts (your time)<input type="datetime-local" className={field} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required /></label>
        {num('Starting stack', stack, setStack, 500, 1_000_000)}
        {num('Players per table', tableSize, setTableSize, 2, 9)}
        {num('Max players', maxPlayers, setMaxPlayers, 2, 2000)}
        {num('Late registration (levels)', lateReg, setLateReg, 0, 20)}
        {!rows && num('Level length (minutes)', levelMinutes, setLevelMinutes, 1, 60)}
      </div>
      {rows ? (
        <div><div className="mb-1 text-sm text-cream/75">Blind structure</div><StructureEditor rows={rows} setRows={setRows} /></div>
      ) : (
        <button type="button" className="self-start text-sm text-gold-300 underline" onClick={() => setRows(Array.from({ length: 12 }, (_, i) => ({ smallBlind: [50, 75, 100, 150, 200, 250, 300, 400, 500, 600, 800, 1000][i]!, bigBlind: [100, 150, 200, 300, 400, 500, 600, 800, 1000, 1200, 1600, 2000][i]!, ante: i >= 4 ? [100, 150, 200, 300, 400, 500, 600, 800, 1000, 1200, 1600, 2000][i]! : 0, durationSec: levelMinutes * 60, isBreak: false })))}>
          Edit the blind structure level by level
        </button>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-gold px-5 py-2 text-xl">{editing ? 'Save changes' : 'Create tournament'}</button>
        <button type="button" className="btn btn-dark px-5 py-2 text-xl" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function Tournaments(a: ReturnType<typeof useAdminApi>) {
  const [rows, setRows] = useState<TRow[]>([]);
  const [form, setForm] = useState<'new' | TRow | null>(null);
  const load = () => a.call<{ tournaments: TRow[] }>('/admin/tournaments').then((r) => r && setRows(r.tournaments));
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function cancel(t: TRow) {
    const reason = prompt(`Cancel "${t.name}"? Give a reason players will see:`);
    if (reason === null) return;
    await a.call(`/admin/tournaments/${t.id}/cancel`, { body: { reason } }, 'Tournament cancelled');
    await load();
  }

  return (
    <div className="flex flex-col gap-4">
      {form ? (
        <Card title={form === 'new' ? 'New tournament' : `Edit: ${form.name}`}>
          <TournamentForm api={a} editing={form === 'new' ? null : form} onDone={() => { setForm(null); void load(); }} />
        </Card>
      ) : (
        <button type="button" className="btn btn-gold self-start px-5 py-2 text-xl" onClick={() => setForm('new')}>+ New tournament</button>
      )}
      <Card title="All tournaments">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-cream/55"><tr><th className="py-1">Name</th><th>Starts</th><th>Status</th><th>Players</th><th /></tr></thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((t) => (
                <tr key={t.id}>
                  <td className="py-2 pr-2"><a className="text-cream hover:text-gold-300" href={`#/t/${t.id}`}>{t.name}</a>{t.recurrence_rule && <span className="ml-2 rounded bg-white/10 px-1.5 text-xs text-cream/70">weekly</span>}</td>
                  <td className="pr-2 text-cream/80">{fmt(t.starts_at)}</td>
                  <td className="pr-2 text-cream/80">{t.status}{t.status === 'finished' && !t.prizes_awarded_at ? ' · prizes pending' : ''}</td>
                  <td className="pr-2 text-cream/80">{t.entrants}/{t.max_players}</td>
                  <td className="whitespace-nowrap text-right">
                    {t.status === 'registering' && <button type="button" className="btn btn-dark mr-1 px-2 py-0.5 text-sm" onClick={() => setForm(t)}>Edit</button>}
                    {['registering', 'late_reg', 'running'].includes(t.status) && <button type="button" className="btn btn-fold px-2 py-0.5 text-sm" onClick={() => cancel(t)}>Cancel</button>}
                    {t.status === 'finished' && !t.prizes_awarded_at && <button type="button" className="btn btn-gold px-2 py-0.5 text-sm" onClick={async () => { await a.call(`/admin/tournaments/${t.id}/award`, { body: {} }, 'Prizes awarded'); void load(); }}>Award prizes</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ---------- weekly settings ---------- */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Weekly(a: ReturnType<typeof useAdminApi>) {
  const [w, setW] = useState<Record<string, number | string | boolean> | null>(null);
  useEffect(() => void a.call<{ weekly: Record<string, number | string | boolean> }>('/admin/settings/weekly').then((r) => r && setW(r.weekly)), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!w) return <p className="text-cream/60">Loading…</p>;
  const set = (k: string, v: number | string | boolean) => setW({ ...w, [k]: v });
  const n = (k: string, label: string) => (
    <label className="text-sm text-cream/75">{label}<input type="number" className={field} value={w[k] as number} onChange={(e) => set(k, Number(e.target.value))} /></label>
  );
  return (
    <Card title="Weekly tournament">
      <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); await a.call('/admin/settings/weekly', { body: w, method: 'PUT' }, 'Saved. New weekly tournaments use these settings.'); }}>
        <label className="flex items-center gap-2 text-cream"><input type="checkbox" className="h-5 w-5 accent-[#efc35e]" checked={!!w.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Create the weekly tournament automatically</label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm text-cream/75 sm:col-span-3">Name<input className={field} value={w.name as string} onChange={(e) => set('name', e.target.value)} /></label>
          <label className="text-sm text-cream/75">Day<select className={field} value={w.weekday as number} onChange={(e) => set('weekday', Number(e.target.value))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
          <label className="text-sm text-cream/75">Time<input type="time" className={field} value={`${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); setW({ ...w, hour: h!, minute: m! }); }} /></label>
          <label className="text-sm text-cream/75">Time zone<input className={field} value={w.timeZone as string} onChange={(e) => set('timeZone', e.target.value)} /></label>
          {n('startingStack', 'Starting stack')}{n('tableSize', 'Players per table')}{n('maxPlayers', 'Max players')}
          {n('levelMinutes', 'Level length (minutes)')}{n('breakMinutes', 'Break length (minutes)')}{n('breakEvery', 'Break every N levels')}
          {n('anteFromLevel', 'Ante from level')}{n('lateRegLevels', 'Late registration (levels)')}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-gold px-5 py-2 text-xl">Save</button>
          <button type="button" className="btn btn-dark px-5 py-2 text-xl" onClick={() => a.call<{ id: string }>('/admin/weekly/run', { body: {} }).then((r) => r && a.call('/admin/overview', {}, `Next weekly tournament: ${r.id ?? 'disabled'}`))}>Create next week's now</button>
        </div>
        <p className="text-sm text-cream/60">Changes apply to weekly tournaments created from now on. To change one that already exists, edit it under Tournaments.</p>
      </form>
    </Card>
  );
}

/* ---------- fairness flags ---------- */

interface Flag { id: string; kind: string; score: number; status: string; created_at: number; users: { id: string; name: string; banned: boolean }[]; evidence: Record<string, unknown> | null }

const KIND: Record<string, [string, string]> = {
  same_ip: ['Same IP at the same table', 'These players connect from the same network and played hands together. Could be housemates, or one person on two accounts.'],
  chip_dump: ['Possible chip dumping', 'One player keeps folding after putting in a lot, always to the same opponent.'],
  timing_bot: ['Robot-like timing', 'This player acts at almost exactly the same speed every time.'],
  soft_play: ['Soft play', ''],
  multi_account: ['Multiple accounts', ''],
};

function Flags(a: ReturnType<typeof useAdminApi>) {
  const [status, setStatus] = useState('open');
  const [flags, setFlags] = useState<Flag[]>([]);
  const load = () => a.call<{ flags: Flag[] }>(`/admin/flags?status=${status}`).then((r) => r && setFlags(r.flags));
  useEffect(() => void load(), [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (f: Flag, s: string) => { await a.call(`/admin/flags/${f.id}`, { body: { status: s }, method: 'PATCH' }, s === 'dismissed' ? 'Flag dismissed' : 'Marked as actioned'); void load(); };
  const ban = async (u: { id: string; name: string }) => {
    const reason = prompt(`Ban ${u.name}? Reason:`);
    if (reason === null) return;
    await a.call(`/admin/users/${u.id}/ban`, { body: { reason } }, `${u.name} banned`);
    void load();
  };
  return (
    <Card
      title="Fairness flags"
      actions={
        <div className="flex gap-2">
          <select aria-label="Status" className="rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-cream" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Open</option><option value="dismissed">Dismissed</option><option value="actioned">Actioned</option><option value="all">All</option>
          </select>
          <button type="button" className="btn btn-dark px-3 py-1 text-sm" onClick={async () => { await a.call('/admin/flags/scan', { body: { hours: 24 } }, 'Scanned the last 24 hours'); void load(); }}>Scan now</button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-cream/65">Flags are hints, not proof. Look at the hands before banning anyone. The scan also runs automatically every hour.</p>
      {flags.length === 0 && <p className="text-cream/60">No {status === 'all' ? '' : status} flags.</p>}
      <div className="flex flex-col gap-3">
        {flags.map((f) => (
          <div key={f.id} className="rounded-xl border border-white/10 bg-black/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-cream">{KIND[f.kind]?.[0] ?? f.kind}</span>
                <span className="ml-2 rounded bg-white/10 px-1.5 text-xs text-cream/70">score {Math.round(f.score * 100)}</span>
                <span className="ml-2 text-xs text-cream/50">{fmt(f.created_at)} · {f.status}</span>
              </div>
              {f.status === 'open' && (
                <div className="flex gap-1">
                  <button type="button" className="btn btn-dark px-2 py-0.5 text-sm" onClick={() => act(f, 'dismissed')}>Dismiss</button>
                  <button type="button" className="btn btn-dark px-2 py-0.5 text-sm" onClick={() => act(f, 'actioned')}>Mark actioned</button>
                </div>
              )}
            </div>
            <p className="mt-1 text-sm text-cream/70">{KIND[f.kind]?.[1]}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {f.users.map((u) => (
                <span key={u.id} className="flex items-center gap-2 rounded-full bg-black/40 py-1 pl-3 pr-1 text-sm text-cream">
                  <a href={`#/player/${u.id}`} className="hover:text-gold-300">{u.name}</a>
                  {u.banned ? <span className="px-2 text-xs text-red-300">banned</span> : <button type="button" className="rounded-full bg-[#6e1a24] px-2 text-xs text-white" onClick={() => ban(u)}>Ban</button>}
                </span>
              ))}
            </div>
            {f.evidence && <Evidence e={f.evidence} />}
          </div>
        ))}
      </div>
    </Card>
  );
}

const EVIDENCE_LABELS: Record<string, string> = {
  handsTogether: 'Hands at the same table', hands: 'Suspicious hands', chips: 'Chips passed', actions: 'Timed actions',
  meanMs: 'Average time to act (ms)', stdevMs: 'Variation in time to act (ms)',
};

function Evidence({ e }: { e: Record<string, unknown> }) {
  const rows = Object.entries(e).filter(([k]) => EVIDENCE_LABELS[k]);
  if (!rows.length) return null;
  return (
    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 rounded bg-black/40 p-2 text-sm sm:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k}><dt className="text-xs text-cream/50">{EVIDENCE_LABELS[k]}</dt><dd className="text-cream">{typeof v === 'number' ? v.toLocaleString() : String(v)}</dd></div>
      ))}
    </dl>
  );
}

/* ---------- players ---------- */

interface URow { id: string; display_name: string; email: string | null; email_verified: number; is_guest: number; role: string; banned_at: number | null; ban_reason: string | null; created_at: number; hands: number; open_flags: number }

function Players(a: ReturnType<typeof useAdminApi>) {
  const { session } = useMe();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<URow[]>([]);
  const load = () => a.call<{ users: URow[] }>(`/admin/users?q=${encodeURIComponent(q)}`).then((r) => r && setRows(r.users));
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card title="Players">
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void load(); }}>
        <input aria-label="Search players" placeholder="Name, email or id" className={field} value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="btn btn-gold px-4 text-lg">Search</button>
      </form>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="text-xs uppercase tracking-wider text-cream/55"><tr><th className="py-1">Player</th><th>Email</th><th>Hands</th><th>Flags</th><th /></tr></thead>
          <tbody className="divide-y divide-white/5">
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="py-2 pr-2"><a href={`#/player/${u.id}`} className="text-cream hover:text-gold-300">{u.display_name}</a>
                  {u.role === 'admin' && <span className="ml-1 rounded bg-gold-400 px-1 text-xs text-wine-900">admin</span>}
                  {u.is_guest ? <span className="ml-1 rounded bg-white/10 px-1 text-xs text-cream/70">guest</span> : null}
                  {u.banned_at && <span className="ml-1 rounded bg-red-800 px-1 text-xs text-white" title={u.ban_reason ?? ''}>banned</span>}</td>
                <td className="pr-2 text-cream/75">{u.email ?? '–'}{u.email && !u.email_verified ? ' (unconfirmed)' : ''}</td>
                <td className="pr-2 text-cream/75">{u.hands}</td>
                <td className="pr-2 text-cream/75">{u.open_flags || '–'}</td>
                <td className="whitespace-nowrap text-right">
                  {u.id !== session?.user.id && (u.banned_at
                    ? <button type="button" className="btn btn-dark px-2 py-0.5 text-sm" onClick={async () => { await a.call(`/admin/users/${u.id}/unban`, { body: {} }, 'Unbanned'); void load(); }}>Unban</button>
                    : <button type="button" className="btn btn-fold px-2 py-0.5 text-sm" onClick={async () => { const r = prompt(`Ban ${u.display_name}? Reason:`); if (r === null) return; await a.call(`/admin/users/${u.id}/ban`, { body: { reason: r } }, 'Banned'); void load(); }}>Ban</button>)}
                  {!u.is_guest && u.id !== session?.user.id && (
                    <button type="button" className="btn btn-dark ml-1 px-2 py-0.5 text-sm" onClick={async () => { await a.call(`/admin/users/${u.id}/role`, { body: { role: u.role === 'admin' ? 'player' : 'admin' } }, 'Role changed'); void load(); }}>{u.role === 'admin' ? 'Remove admin' : 'Make admin'}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------- hands, audit, emails ---------- */

function Hands(a: ReturnType<typeof useAdminApi>) {
  const [id, setId] = useState('');
  const [hand, setHand] = useState<{ hand: Record<string, unknown>; players: Record<string, unknown>[]; actions: Record<string, unknown>[] } | null>(null);
  return (
    <Card title="Hand lookup">
      <p className="mb-3 text-sm text-cream/65">For disputes: every player's cards, every action with its timing, and the deck reveal that proves the shuffle was fixed before the hand. Each lookup is written to the audit log.</p>
      <form className="mb-3 flex gap-2" onSubmit={async (e) => { e.preventDefault(); setHand(await a.call(`/admin/hands/${encodeURIComponent(id.trim())}`)); }}>
        <input aria-label="Hand id" placeholder="Hand id, e.g. haven-1-42" className={field} value={id} onChange={(e) => setId(e.target.value)} />
        <button type="submit" className="btn btn-gold px-4 text-lg">Open</button>
      </form>
      {hand && (
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <h3 className="mb-1 text-sm uppercase tracking-wider text-cream/55">Players</h3>
            <ul className="text-sm text-cream/85">{hand.players.map((p) => <li key={String(p.user_id)}>Seat {String(p.seat)}: <b>{String(p.display_name)}</b> {String(p.hole_cards)} · {Number(p.net) >= 0 ? '+' : ''}{String(p.net)}</li>)}</ul>
            <p className="mt-2 text-sm text-cream/85">Board: {String(hand.hand.board ?? '')}</p>
            <p className="mt-2 break-all text-xs text-cream/55">Commitment {String(hand.hand.deck_commitment)}<br />Reveal {String(hand.hand.deck_reveal)}</p>
          </div>
          <div>
            <h3 className="mb-1 text-sm uppercase tracking-wider text-cream/55">Actions</h3>
            <ol className="max-h-72 overflow-y-auto text-sm text-cream/85">{hand.actions.map((x) => <li key={String(x.seq)}>{String(x.street)}: {String(x.display_name ?? '')} {String(x.action)} {Number(x.amount) ? String(x.amount) : ''}{x.ms_to_act ? <span className="text-cream/45"> ({Math.round(Number(x.ms_to_act) / 100) / 10}s)</span> : null}</li>)}</ol>
          </div>
        </div>
      )}
    </Card>
  );
}

function Audit(a: ReturnType<typeof useAdminApi>) {
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  useEffect(() => void a.call<{ audit: Record<string, unknown>[] }>('/admin/audit').then((r) => r && setRows(r.audit)), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card title="Audit log">
      <ul className="divide-y divide-white/5 text-sm">
        {rows.map((r) => (
          <li key={String(r.id)} className="py-1.5 text-cream/85">
            <span className="text-cream/50">{fmt(r.created_at as number)}</span> · <b>{String(r.actor ?? 'system')}</b> {String(r.action)} <span className="text-cream/60">{String(r.target_type)} {String(r.target_id ?? '')}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Emails(a: ReturnType<typeof useAdminApi>) {
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  useEffect(() => void a.call<{ emails: Record<string, unknown>[] }>('/admin/outbox').then((r) => r && setRows(r.emails)), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card title="Recent emails">
      <ul className="divide-y divide-white/5 text-sm">
        {rows.map((r) => (
          <li key={String(r.id)} className="py-1.5 text-cream/85">
            <span className="text-cream/50">{fmt(r.created_at as number)}</span> · {String(r.to_email)} · <b>{String(r.subject)}</b>{' '}
            <span className={r.status === 'sent' ? 'text-[#8ff0b0]' : r.status === 'logged' ? 'text-cream/60' : 'text-red-300'}>{String(r.status)}</span>
            {r.error ? <span className="text-red-300"> ({String(r.error)})</span> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- page ---------- */

export function AdminScreen() {
  const { me } = useMe();
  const a = useAdminApi();
  const [tab, setTab] = useState<Tab>('overview');
  if (!me) return <Page><p className="py-16 text-center text-cream/70">Loading…</p></Page>;
  if (me.user.role !== 'admin') return <Page><p className="py-16 text-center text-cream/80">This page is for Poker Haven admins.</p></Page>;
  return (
    <Page wide>
      <h1 className="mb-4 font-display text-5xl text-cream">Admin</h1>
      <nav className="mb-4 flex flex-wrap gap-2" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); a.clear(); }} className={`btn whitespace-nowrap px-3 py-1.5 text-base ${tab === k ? 'btn-gold' : 'btn-dark'}`}>{label}</button>
        ))}
      </nav>
      {a.msg && <p role="status" className={`mb-3 rounded-xl px-4 py-2 ${a.msg.error ? 'bg-red-900/80 text-red-100' : 'bg-[#1f7d45]/80 text-white'}`}>{a.msg.text}</p>}
      {tab === 'overview' && <Overview {...a} />}
      {tab === 'tournaments' && <Tournaments {...a} />}
      {tab === 'weekly' && <Weekly {...a} />}
      {tab === 'flags' && <Flags {...a} />}
      {tab === 'players' && <Players {...a} />}
      {tab === 'hands' && <Hands {...a} />}
      {tab === 'audit' && <Audit {...a} />}
      {tab === 'emails' && <Emails {...a} />}
    </Page>
  );
}
