import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import { load, save } from '../storage.js';
import { keepUnchanged, sameCommits } from '../repo-data.js';

// The open repository's data (log, refs, status, stashes…), kept fresh by the
// file watcher, window focus and a status poll, and the per-repository
// choice of branches the graph shows.
export default function useRepoData({ repoPath, openPaths, commitLoading, toast, loadRecent, clearRepo, resetView }) {
  // The last data of every repository open in a tab, so switching back shows
  // it at once while a refresh runs. Kept with the tab's path it belongs to,
  // so a render never shows one repository's data under another's tab.
  const cache = useRef(new Map());
  const [snap, setSnap] = useState({ path: null, data: null });
  const keyRef = useRef(null);
  const setData = useCallback((next) => {
    const key = keyRef.current;
    setSnap((s) => {
      const prev = s.path === key ? s.data : null;
      const data = typeof next === 'function' ? next(prev) : next;
      return s.path === key && data === prev ? s : { path: key, data };
    });
  }, []);
  const data = snap.path === repoPath ? snap.data : (cache.current.get(repoPath)?.data ?? null);
  // Branches hidden from / focused in the graph, per repository (full ref names).
  const [refView, setRefViewState] = useState({ hide: [], focus: [] });
  const refViewRef = useRef(refView);
  const repoRef = useRef(null);
  // Refreshes overlap (watcher, focus, actions); only the newest may land,
  // or one that started before a change can overwrite fresher data.
  const refreshSeq = useRef(0);
  const commitLoadingRef = useRef(commitLoading);
  const logLimitRef = useRef(commitLoading.initial);

  // Full refreshes running, for the status bar's "Updating" spinner.
  const [refreshing, setRefreshing] = useState(0);
  const refresh = useCallback(async () => {
    const path = repoRef.current;
    if (!path) return;
    const seq = ++refreshSeq.current;
    setRefreshing((n) => n + 1);
    try {
      const refs = await api.git('refs');
      // Forget hidden / focused branches that no longer exist.
      const names = new Set([
        ...refs.local.map((b) => `refs/heads/${b.name}`),
        ...refs.remote.map((b) => `refs/remotes/${b.name}`),
      ]);
      const view = {
        hide: refViewRef.current.hide.filter((r) => names.has(r)),
        focus: refViewRef.current.focus.filter((r) => names.has(r)),
      };
      const [log, status, stashes, submodules, worktrees, lfs, signing, gitflow, sparse] = await Promise.all([
        api.git('log', commitLoadingRef.current.showAll ? 0 : logLimitRef.current, view),
        api.git('status'),
        api.git('stashes'),
        api.git('submodules').catch(() => []),
        api.git('worktrees').catch(() => []),
        api.git('lfsInfo').catch(() => null),
        api.git('signingConfig').catch(() => null),
        api.git('gitflowConfig').catch(() => null),
        api.git('sparseInfo').catch(() => null),
      ]);
      if (repoRef.current === path && seq === refreshSeq.current) {
        // The graph also gets the stashes' index commits, which stand for the stashes in it.
        setData((prev) => {
          const sameLog = sameCommits(prev?.graphLog, log);
          return keepUnchanged(prev, {
            log: sameLog ? prev.log : log.filter((c) => !c.stashIndex),
            graphLog: sameLog ? prev.graphLog : log,
            refs,
            status,
            stashes,
            submodules,
            worktrees,
            lfs,
            signing,
            gitflow,
            sparse,
          });
        });
      }
    } catch (e) {
      if (repoRef.current === path) toast(e.message, 'error');
    } finally {
      setRefreshing((n) => n - 1);
    }
  }, [toast, setData]);

  // The status alone: the 4 s poll, and changes to the index only.
  // `submodules` reads those again too (staging a submodule changes its state).
  const refreshStatus = useCallback(
    async (submodules = false) => {
      const path = repoRef.current;
      if (!path) return;
      try {
        const [status, subs] = await Promise.all([
          api.git('status'),
          submodules ? api.git('submodules').catch(() => null) : null,
        ]);
        if (repoRef.current === path) {
          setData((d) => {
            if (!d) return d;
            const next = { ...d };
            if (JSON.stringify(d.status) !== JSON.stringify(status)) next.status = status;
            if (subs && JSON.stringify(d.submodules) !== JSON.stringify(subs)) next.submodules = subs;
            return next.status !== d.status || next.submodules !== d.submodules ? next : d;
          });
        }
      } catch {
        // the next full refresh will surface it
      }
    },
    [setData],
  );

  useEffect(() => {
    if (snap.path && snap.data)
      cache.current.set(snap.path, { data: snap.data, top: repoRef.current, logLimit: logLimitRef.current });
  }, [snap]);

  // Forget the repositories whose last tab closed.
  useEffect(() => {
    const open = new Set(openPaths);
    for (const p of cache.current.keys()) if (!open.has(p)) cache.current.delete(p);
  }, [openPaths]);

  const setRefView = (fn) => {
    const next = { ...refViewRef.current, ...fn(refViewRef.current) };
    refViewRef.current = next;
    setRefViewState(next);
    save(`refView:${repoPath}`, next);
    refresh();
  };

  // Switching tabs (or restoring them at startup) opens that repository. One
  // seen before shows its last data, and stays usable, until the refresh lands.
  useEffect(() => {
    const cached = repoPath ? cache.current.get(repoPath) : null;
    refViewRef.current = { hide: [], focus: [], ...load(`refView:${repoPath}`, {}) };
    logLimitRef.current = cached?.logLimit ?? commitLoadingRef.current.initial;
    setRefViewState(refViewRef.current);
    keyRef.current = repoPath;
    repoRef.current = cached?.top ?? null;
    api.setRepo(repoRef.current);
    setData(cached?.data ?? null);
    resetView();
    if (!repoPath) return undefined;
    let cancelled = false;
    api
      .openRepo(repoPath)
      .then((r) => {
        if (cancelled) return;
        api.setRepo(r.path);
        repoRef.current = r.path;
        loadRecent();
        refresh();
      })
      .catch((e) => {
        if (cancelled) return;
        toast(e.message, 'error');
        clearRepo(repoPath);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, refresh, toast, loadRecent, clearRepo, resetView, setData]);

  useEffect(() => {
    if (!repoPath) return undefined;
    const off = window.octa.onRepoChanged((scope) => (scope === 'status' ? refreshStatus(true) : refresh()));
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => document.hasFocus() && refreshStatus(), 4000);
    return () => {
      off();
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, [repoPath, refresh, refreshStatus]);

  return {
    data,
    refresh,
    refreshing: refreshing > 0,
    repoRef,
    refView,
    refViewRef,
    setRefView,
    commitLoadingRef,
    logLimitRef,
  };
}
