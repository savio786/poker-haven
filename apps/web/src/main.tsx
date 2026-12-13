import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadSession } from './lib/api';
import { MeProvider, useMe } from './lib/me';
import { AdminScreen } from './screens/Admin';
import { OAuthLanding, ResetScreen, SignInScreen, VerifyScreen } from './screens/Auth';
import { LeaderboardScreen } from './screens/Leaderboard';
import { TournamentsScreen } from './screens/Lobby';
import { Home } from './screens/Home';
import { OnlineLobby } from './screens/OnlineLobby';
import { captureInvite } from './lib/home';
import { setupInstall } from './lib/install';
import { applyPrefs } from './lib/prefs';
import { ProfileScreen } from './screens/Profile';
import { TableScreen } from './screens/TableScreen';
import { TournamentScreen } from './screens/TournamentScreen';
import '@fontsource/bebas-neue/400.css';
import '@fontsource/rubik/400.css';
import '@fontsource/rubik/500.css';
import '@fontsource/rubik/700.css';
import './styles.css';
import './home.css';

/** Hash routes: #/table/<id>, #/t/<id>, #/me, #/player/<id>, #/leaderboard, #/admin, #/signin, #/verify, #/reset, #/signed-in. */
function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash.replace(/^#/, '').split('?')[0] ?? '';
}

function App() {
  const { session } = useMe();
  const path = useHash();
  const m = (re: RegExp) => path.match(re)?.[1];

  const tournamentId = m(/^\/t\/([\w-]+)$/);
  if (tournamentId) return <TournamentScreen key={tournamentId} id={tournamentId} session={session} onExit={() => (location.hash = '')} />;
  const tableId = m(/^\/table\/([\w-]+)$/);
  if (tableId && session) return <TableScreen key={tableId} tableId={tableId} session={session} onExit={() => (location.hash = '')} />;
  const playerId = m(/^\/player\/([\w-]+)$/);
  if (playerId) return <ProfileScreen key={playerId} playerId={playerId} />;
  switch (path) {
    case '/me':
      return <ProfileScreen />;
    case '/leaderboard':
      return <LeaderboardScreen />;
    case '/admin':
      return <AdminScreen />;
    case '/signin':
      return <SignInScreen />;
    case '/tournaments':
      return <TournamentsScreen />;
    case '/lobby':
      return session ? <OnlineLobby session={session} /> : <SignInScreen />;
    case '/verify':
      return <VerifyScreen />;
    case '/reset':
      return <ResetScreen />;
    case '/signed-in':
      return <OAuthLanding />;
  }
  return session ? <Home key={session.user.id} session={session} /> : <SignInScreen />;
}

captureInvite();
setupInstall();
applyPrefs();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MeProvider initial={loadSession()}>
      <App />
    </MeProvider>
  </StrictMode>,
);
