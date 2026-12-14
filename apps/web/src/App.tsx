import { HashRouter } from 'react-router';
import type { Repo } from '@shiori/storage';
import { NoticeProvider, RepoProvider, useMediaQuery, useSettings } from './app/context';
import { Suspense, lazy } from 'react';

// The phone never loads the PC world and the PC never loads the phone screens (SPEC_REDESIGN 3.5).
const MobileApp = lazy(() => import('./mobile/MobileApp').then((m) => ({ default: m.MobileApp })));
const Ocean = lazy(() => import('./ocean/Ocean').then((m) => ({ default: m.Ocean })));

function Shell() {
  const settings = useSettings();
  // Phone width, or a phone turned sideways (short, touch-only). 768px is the provisional boundary.
  const narrow = useMediaQuery('(max-width: 767px), (hover: none) and (pointer: coarse) and (max-height: 500px)');
  const mobile = settings.layoutMode === 'mobile' || (settings.layoutMode === 'auto' && narrow);
  // The PC is one world (WORLD-01); /settings and /pair open as layers inside it.
  return <Suspense fallback={null}>{mobile ? <MobileApp /> : <Ocean />}</Suspense>;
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
