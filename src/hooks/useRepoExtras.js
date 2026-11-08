import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';

// Smaller pieces of state about the open repository, each read again when
// its data refreshes.

// `m` with `key`'s text set to `v` (a value or a function of the old one);
// the same object when nothing changes.
function withDraft(m, key, v) {
  const next = typeof v === 'function' ? v(m[key] ?? '') : v;
  return next === (m[key] ?? '') ? m : { ...m, [key]: next };
}

// The "Work in progress" summary and description per repository: typed in
// the graph's WIP row or the commit box (they are the same text), and used
// to name a stash.
export function useWipDraft(repoPath) {
  const [messages, setMessages] = useState({});
  const [bodies, setBodies] = useState({});
  const setWipMessage = useCallback((v) => setMessages((m) => withDraft(m, repoPath, v)), [repoPath]);
  const setWipBody = useCallback((v) => setBodies((m) => withDraft(m, repoPath, v)), [repoPath]);
  return {
    wipMessage: messages[repoPath] ?? '',
    setWipMessage,
    wipBody: bodies[repoPath] ?? '',
    setWipBody,
  };
}

// The graph's Changes column, by sha (null: none to show). A sha names the
// same commit in any repository, so one cache serves every tab. needStats
// loads the rows on screen; a failed read leaves them empty instead of
// asking again.
export function useCommitStats() {
  const [stats, setStats] = useState({});
  const pending = useRef(new Set());
  const needStats = useCallback((shas) => {
    const want = shas.filter((sha) => !pending.current.has(sha));
    if (!want.length) return;
    want.forEach((sha) => pending.current.add(sha));
    const store = (found) =>
      setStats((prev) => {
        const next = { ...prev };
        for (const sha of want) next[sha] = found[sha] ?? null;
        return next;
      });
    api
      .git('commitStats', want)
      .then(store, () => store({}))
      .finally(() => want.forEach((sha) => pending.current.delete(sha)));
  }, []);
  return { commitStats: stats, needStats };
}

// Agent tasks (New Agent Task) by worktree folder, read again after each refresh.
export function useAgentTasks(data) {
  const [agentTasks, setAgentTasks] = useState({});
  const loadAgentTasks = useCallback(() => {
    api
      .agentTasks()
      .then(setAgentTasks)
      .catch(() => {});
  }, []);
  useEffect(loadAgentTasks, [data, loadAgentTasks]);
  return { agentTasks, loadAgentTasks };
}

// The running bisect (BisectBar), read again after each refresh; null while
// it loads or when no bisect runs.
export function useBisect(bisecting, data, repoPath) {
  const [bisect, setBisect] = useState(null);
  useEffect(() => {
    if (!bisecting) {
      setBisect(null);
      return undefined;
    }
    let live = true;
    api
      .git('bisectState')
      .then((b) => live && setBisect(b))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [bisecting, data, repoPath]);
  return bisect;
}

// The window's width, for fitting the side panels.
export function useWindowWidth() {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}
