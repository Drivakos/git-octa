import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';

export default function useHosting({ data, repoPath, openPaths, repoRef, prefsEpoch }) {
  // Pull requests and issues for the left panel, with the repository's
  // saved filters (null: the defaults). Reloaded when the remotes change
  // (the main process decides which are on GitHub or Bitbucket), after
  // fetches and every five minutes. The last ones of every repository open
  // in a tab show at once when switching back, kept with the tab's path.
  const cache = useRef(new Map());
  const [snap, setSnap] = useState({ path: null, hosting: null });
  const keyRef = useRef(null);
  const setHosting = useCallback((next) => {
    const key = keyRef.current;
    setSnap((s) => {
      const prev = s.path === key ? s.hosting : null;
      const hosting = typeof next === 'function' ? next(prev) : next;
      return s.path === key && hosting === prev ? s : { path: key, hosting };
    });
  }, []);
  const hosting = snap.path === repoPath ? snap.hosting : (cache.current.get(repoPath) ?? null);
  useEffect(() => {
    if (snap.path && snap.hosting) cache.current.set(snap.path, snap.hosting);
  }, [snap]);
  useEffect(() => {
    const open = new Set(openPaths);
    for (const p of cache.current.keys()) if (!open.has(p)) cache.current.delete(p);
  }, [openPaths]);
  // The Create Pull Request panel: { branch } while open.
  const [creatingPr, setCreatingPr] = useState(null);
  const hostingSeq = useRef(0);
  // Loads running, for the status bar's "Updating" spinner.
  const [loading, setLoading] = useState(0);
  const hostedRemotes = data?.refs.remotes.map((r) => `${r.name} ${r.url}`).join('\n') ?? '';
  const loadHosting = useCallback(async () => {
    const path = repoRef.current;
    if (!path) return;
    const seq = ++hostingSeq.current;
    setLoading((n) => n + 1);
    const [list, saved] = await Promise.all([
      api.hostingList().catch((e) => ({ remotes: [], error: e.message })),
      api.repoSettings(path).catch(() => ({})),
    ]).finally(() => setLoading((n) => n - 1));
    if (repoRef.current === path && seq === hostingSeq.current) {
      setHosting({
        ...list,
        prFilters: saved.pullRequests?.filters ?? null,
        issueFilters: saved.issues?.filters ?? null,
      });
    }
  }, [repoRef, setHosting]);
  useEffect(() => {
    keyRef.current = repoPath;
    setHosting(hostedRemotes ? (cache.current.get(repoPath) ?? null) : null);
    setCreatingPr(null);
    if (!hostedRemotes) return undefined;
    loadHosting();
    const timer = setInterval(loadHosting, 5 * 60000);
    return () => clearInterval(timer);
  }, [repoPath, hostedRemotes, loadHosting, setHosting]);
  // A token saved in Preferences > Integrations applies on leaving them.
  useEffect(() => {
    if (prefsEpoch && hostedRemotes) loadHosting();
  }, [prefsEpoch]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    hosting,
    hostingLoading: loading > 0,
    setHosting,
    creatingPr,
    setCreatingPr,
    hostedRemotes,
    loadHosting,
  };
}
