import { useEffect, useState } from 'react';
import { usePersistedState } from '../storage.js';

// The app theme ('dark', 'light' or 'system') and the logo that goes with it.
export default function useTheme() {
  const [theme, setTheme] = usePersistedState('theme', 'dark');
  // The app logo: 'dark' (white octopus on black), 'light' (the inverse) or
  // 'theme' to match the app theme (which may itself follow the system).
  const [logo, setLogo] = usePersistedState('logo', 'theme');
  const [systemLight, setSystemLight] = useState(() => window.matchMedia('(prefers-color-scheme: light)').matches);
  // The window chrome (title bar, menu bar) follows the theme too; that also
  // drives prefers-color-scheme, which reports the OS again once it's 'system'.
  useEffect(() => {
    window.octa.setTheme(theme);
  }, [theme]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => setSystemLight(media.matches);
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);
  const appliedTheme = theme === 'system' ? (systemLight ? 'light' : 'dark') : theme;
  const logoVariant = logo === 'dark' || logo === 'light' ? logo : appliedTheme;
  useEffect(() => {
    document.documentElement.dataset.theme = appliedTheme;
  }, [appliedTheme]);
  useEffect(() => {
    window.octa.setIcon(logoVariant);
  }, [logoVariant]);
  return { theme, setTheme, logo, setLogo, logoVariant };
}
