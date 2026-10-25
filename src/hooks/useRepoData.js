import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import { load, save } from '../storage.js';

// The open repository's data (log, refs, status, stashes…), kept fresh by the
// file watcher, window focus and a status poll, and the per-repository
// choice of branches the graph shows.
export default function useRepoData({ repoPath, commitLoading, toast, loadRecent, clearRepo, resetView }) {
  const [data, setData] = useState(null);
  // Branches hidden from / focused in the graph, per repository (full ref names).
  const [refView, setRefViewState] = useState({ hide: [], focus: [] });
  const refViewRef = useRef(refView);
  const repoRef = useRef(null);
  // Refreshes overlap (watcher, focus, actions); only the newest may land,
  // or one that started before a change can overwrite fresher data.
  const refreshSeq = useRef(0);
  const commitLoadingRef = useRef(commitLoading);
  const logLimitRef = useRef(commitLoading.initial);

  const refresh = useCallback(async () => {
    const path = repoRef.current;
    if (!path) return;
    const seq = ++refreshSeq.current;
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
        setData({
          log: log.filter((c) => !c.stashIndex),
          graphLog: log,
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
      }
    } catch (e) {
      if (repoRef.current === path) toast(e.message, 'error');
    }
  }, [toast]);

  // The status alone: the 4 s poll, and changes to the index only.
  // `submodules` reads those again too (staging a submodule changes its state).
  const refreshStatus = useCallback(async (submodules = false) => {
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
  }, []);

  const setRefView = (fn) => {
    const next = { ...refViewRef.current, ...fn(refViewRef.current) };
    refViewRef.current = next;
    setRefViewState(next);
    save(`refView:${repoPath}`, next);
    refresh();
  };

  // Switching tabs (or restoring them at startup) opens that repository.
  useEffect(() => {
    refViewRef.current = { hide: [], focus: [], ...load(`refView:${repoPath}`, {}) };
    logLimitRef.current = commitLoadingRef.current.initial;
    setRefViewState(refViewRef.current);
    repoRef.current = null;
    api.setRepo(null);
    setData(null);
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
  }, [repoPath, refresh, toast, loadRecent, clearRepo, resetView]);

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

  return { data, refresh, repoRef, refView, refViewRef, setRefView, commitLoadingRef, logLimitRef };
}
