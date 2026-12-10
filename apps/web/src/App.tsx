import { useEffect, useState } from 'react';
import { HashRouter, Route, Routes } from 'react-router';
import type { Repo } from '@shiori/storage';
import { ComposeContext, NoticeProvider, RepoProvider, useMediaQuery, useRepo, useSettings } from './app/context';
import { useRecallSession } from './app/recall';
import { SettingsPage } from './app/SettingsPage';
import { MobileApp } from './mobile/MobileApp';
import { Composer } from './pc/Composer';
import { ConceptDetail, ConceptList } from './pc/Concepts';
import { Nav } from './pc/Nav';
import { NoteDetail } from './pc/NoteDetail';
import { SearchPage } from './pc/SearchPage';
import { Shelf } from './pc/Shelf';
import { Synapse } from './pc/Synapse';
import { WorkspaceBoard } from './pc/WorkspaceBoard';
import { WorkspaceHome } from './pc/WorkspaceHome';

function PcApp() {
  const [composing, setComposing] = useState(false);
  // Resurfacing is shown only on the PC shelf, so only a PC session records notes as shown.
  useRecallSession(useRepo());
  useEffect(() => {
    // Ctrl+N belongs to the browser (new window), so plain N opens the composer; Ctrl+K opens search.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const key = e.key.toLowerCase();
      if (key === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault();
        window.dispatchEvent(new Event('shiori:search'));
        return;
      }
      const target = e.target as HTMLElement;
      if (key !== 'n' || e.ctrlKey || e.metaKey || e.altKey || target.closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      setComposing(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <ComposeContext.Provider value={() => setComposing(true)}>
      <div className="pc">
        <Nav />
        <main className="main">
          <Routes>
            <Route path="/" element={<Shelf />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/note/:id" element={<NoteDetail />} />
            <Route path="/workspaces" element={<WorkspaceHome />} />
            <Route path="/workspaces/:id" element={<WorkspaceBoard />} />
            <Route path="/synapse" element={<Synapse />} />
            <Route path="/concepts" element={<ConceptList />} />
            <Route path="/concepts/:id" element={<ConceptDetail />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/pair" element={<SettingsPage />} />
            <Route path="*" element={<Shelf />} />
          </Routes>
        </main>
        <Composer open={composing} onClose={() => setComposing(false)} />
      </div>
    </ComposeContext.Provider>
  );
}

function Shell() {
  const settings = useSettings();
  // Phone width, or a phone turned sideways (short, touch-only). 768px is the provisional boundary (UI_UX 03).
  const narrow = useMediaQuery('(max-width: 767px), (hover: none) and (pointer: coarse) and (max-height: 500px)');
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);
  const mobile = settings.layoutMode === 'mobile' || (settings.layoutMode === 'auto' && narrow);
  return mobile ? <MobileApp /> : <PcApp />;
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
