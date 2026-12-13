import { render } from 'preact';
import './styles/tokens.css';
import './styles/themes.css';
import './styles/layout.css';
import { boot, DEMO } from './state/app';
import { Dashboard } from './components/Dashboard';
import { ErrorBoundary } from './components/ErrorBoundary';

boot().finally(() => {
  render(<ErrorBoundary><Dashboard /></ErrorBoundary>, document.getElementById('app')!);
  (window as unknown as { __hemmaBooted?: boolean }).__hemmaBooted = true;
  // drop the cache-busting marker added by boot-guard.js
  if (location.search.includes('_r=')) {
    const u = new URL(location.href);
    u.searchParams.delete('_r');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  }
});

// Service worker: app shell, fonts and hashed assets only. Never API responses or tokens.
if ('serviceWorker' in navigator && import.meta.env.PROD && !DEMO) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js?v=${encodeURIComponent(__APP_VERSION__)}`, { scope: import.meta.env.BASE_URL })
      .then((reg) => setInterval(() => reg.update().catch(() => undefined), 6 * 3600_000))
      .catch(() => undefined);
    // A new version took over: reload once so the page and its assets match.
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      location.reload();
    });
  });
}
