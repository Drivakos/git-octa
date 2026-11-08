import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { init, load } from './storage.js';
import './styles.css';

// Bugs in the page go to the error log, and maybe a report (Preferences >
// Privacy). Errors from the main process (`ipc`) were handled there already;
// a ResizeObserver loop is a browser notice, not an error.
const capture = (error, message) => {
  if (error?.ipc || /ResizeObserver loop/.test(message ?? error?.message ?? '')) return;
  window.octa.reportCapture({
    message: error instanceof Error ? `${error.name}: ${error.message}` : String(message ?? error),
    stack: error instanceof Error ? (error.stack ?? '') : '',
  });
};
window.addEventListener('error', (e) => capture(e.error, e.message));
window.addEventListener('unhandledrejection', (e) => capture(e.reason));

// The saved preferences first, so the first render already uses them, and
// the saved theme before the first paint (App keeps it in sync after).
init().then(() => {
  const theme = load('theme', 'dark');
  const light = theme === 'light' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';

  // Anything the panels' own boundaries don't catch: a message and Reload
  // Window instead of an empty window.
  createRoot(document.getElementById('root')).render(
    <ErrorBoundary label="this window" whole>
      <App />
    </ErrorBoundary>,
  );
});
