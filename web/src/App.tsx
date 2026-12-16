import { Credits, TabBar, TopNav } from './components/chrome.tsx';
import { DESKTOP_QUERY, useMediaQuery, useRoute } from './hooks.ts';
import { LineupsDesktop, LineupsPhone } from './pages/Lineups.tsx';
import { MyPokemon } from './pages/MyPokemon.tsx';
import { Settings } from './pages/Settings.tsx';
import { ProfileProvider } from './profile.tsx';

export function App() {
  const route = useRoute();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const page =
    route === 'pokemon' ? <MyPokemon /> : route === 'settings' ? <Settings /> : desktop ? <LineupsDesktop /> : <LineupsPhone />;
  return (
    <ProfileProvider>
      {desktop ? (
        <div className="shell shell--desktop">
          <TopNav route={route} />
          {page}
          {route !== 'settings' && (
            <footer className="footer">
              <Credits />
            </footer>
          )}
        </div>
      ) : (
        <div className="shell shell--phone">
          {page}
          <TabBar route={route} />
        </div>
      )}
    </ProfileProvider>
  );
}
