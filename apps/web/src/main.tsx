import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadSession, type Session } from './lib/api';
import { Lobby } from './screens/Lobby';
import { TableScreen } from './screens/TableScreen';
import './styles.css';

/** #/table/<id> opens a table; anything else is the lobby. */
function useRoute() {
  const read = () => {
    const m = location.hash.match(/^#\/table\/([\w-]+)$/);
    return m ? { tableId: m[1]! } : { tableId: null };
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
  const { tableId } = useRoute();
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
