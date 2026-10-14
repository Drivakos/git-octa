import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Preferences saved before the app was renamed used "octa." keys.
try {
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith('octa.')) continue;
    if (localStorage.getItem(`octa.${k.slice(3)}`) == null) localStorage.setItem(`octa.${k.slice(3)}`, localStorage.getItem(k));
    localStorage.removeItem(k);
  }
} catch { /* storage unavailable */ }

// Apply the saved theme before the first paint (App keeps it in sync after).
try {
  const theme = JSON.parse(localStorage.getItem('octa.theme')) ?? 'dark';
  const light = theme === 'light' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
} catch { /* storage unavailable: keep the dark default */ }

createRoot(document.getElementById('root')).render(<App />);
