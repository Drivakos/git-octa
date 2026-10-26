import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './styles.css';

// Apply the saved theme before the first paint (App keeps it in sync after).
try {
  const theme = JSON.parse(localStorage.getItem('octa.theme')) ?? 'dark';
  const light = theme === 'light' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
} catch {
  /* storage unavailable: keep the dark default */
}

// Anything the panels' own boundaries don't catch: a message and Reload Window
// instead of an empty window.
createRoot(document.getElementById('root')).render(
  <ErrorBoundary label="this window" whole>
    <App />
  </ErrorBoundary>,
);
