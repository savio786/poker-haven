import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadSession, type Session } from './lib/api';
import { Lobby } from './screens/Lobby';
import { TableScreen } from './screens/TableScreen';
import { TournamentScreen } from './screens/TournamentScreen';
import './styles.css';

/** #/table/<id> opens a ring table, #/t/<id> a tournament; anything else is the lobby. */
function useRoute() {
  const read = () => {
    const m = location.hash.match(/^#\/table\/([\w-]+)$/);
    const t = location.hash.match(/^#\/t\/([\w-]+)$/);
    return { tableId: m ? m[1]! : null, tournamentId: t ? t[1]! : null };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const { tableId, tournamentId } = useRoute();
  if (tournamentId) return <TournamentScreen key={tournamentId} id={tournamentId} session={session} onExit={() => (location.hash = '')} />;
  if (tableId && session) {
    return <TableScreen key={tableId} tableId={tableId} session={session} onExit={() => (location.hash = '')} />;
  }
  return <Lobby session={session} setSession={setSession} onJoin={(id) => (location.hash = `/table/${id}`)} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
