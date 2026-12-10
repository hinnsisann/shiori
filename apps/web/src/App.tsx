import { HashRouter } from 'react-router';
import type { Repo } from '@shiori/storage';
import { NoticeProvider, RepoProvider, useMediaQuery, useSettings } from './app/context';
import { MobileApp } from './mobile/MobileApp';
import { Ocean } from './ocean/Ocean';

function Shell() {
  const settings = useSettings();
  // Phone width, or a phone turned sideways (short, touch-only). 768px is the provisional boundary.
  const narrow = useMediaQuery('(max-width: 767px), (hover: none) and (pointer: coarse) and (max-height: 500px)');
  const mobile = settings.layoutMode === 'mobile' || (settings.layoutMode === 'auto' && narrow);
  // The PC is one world (WORLD-01); /settings and /pair open as layers inside it.
  return mobile ? <MobileApp /> : <Ocean />;
}

export function App({ repo }: { repo: Repo }) {
  return (
    <RepoProvider repo={repo}>
      <NoticeProvider>
        <HashRouter>
          <Shell />
        </HashRouter>
      </NoticeProvider>
    </RepoProvider>
  );
}
