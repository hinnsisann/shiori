import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Repo } from '@shiori/storage';
import { App } from './App';
import { DEMO_DB, addDemoData, inDemoSpace } from './app/demo';
import { initSync, keepAsking, startReconnect } from './app/syncManager';
import { backupFolder, inDesktopApp, runInDesktopApp } from './app/desktop';
import { FirstRun, isFirstRun } from './app/FirstRun';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

/**
 * A new service worker waits until the user chooses to reload, so an update
 * never interrupts editing. IndexedDB is untouched by updates.
 */
function registerServiceWorker() {
  if (!import.meta.env.PROD || inDesktopApp || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register('./sw.js').then((registration) => {
    const offer = (worker: ServiceWorker) => {
      const bar = document.createElement('div');
      bar.className = 'update-bar';
      bar.setAttribute('role', 'status');
      bar.textContent = '新しい版があります。';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '保存を確認して再読み込み';
      button.onclick = () => worker.postMessage('SKIP_WAITING');
      bar.append(button);
      document.body.append(bar);
    };
    if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  });
}

const demo = inDemoSpace();

Repo.open(demo ? DEMO_DB : undefined)
  .then(async (repo) => {
    if (inDesktopApp) {
      await runInDesktopApp(repo, () => root.unmount());
      if (await isFirstRun(repo)) await new Promise<void>((done) => root.render(<FirstRun repo={repo} onDone={done} />));
    }
    if (demo && !(await repo.db.notes.count())) await addDemoData(repo);
    initSync(repo);
    // Paired devices find each other again; nothing is sent unless this device has been paired.
    void startReconnect().then(() => keepAsking());
    root.render(
      <StrictMode>
        <App repo={repo} />
      </StrictMode>,
    );
    registerServiceWorker();
  })
  .catch(async (error: unknown) => {
    const folder = inDesktopApp ? await backupFolder().catch(() => '') : '';
    root.render(
      <div className="fatal">
        <h1>ShiOriを開けませんでした</h1>
        {inDesktopApp ? <p>保存されているデータを開けませんでした。PCを再起動して、もう一度開いてください。自動バックアップは {folder} に残っています。</p> : <p>このブラウザではデータ保存（IndexedDB）を利用できません。プライベートブラウズを終了するか、別のブラウザで開いてください。</p>}
        <pre>{error instanceof Error ? error.message : String(error)}</pre>
      </div>,
    );
  });
