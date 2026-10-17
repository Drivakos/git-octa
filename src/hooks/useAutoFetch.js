import { useCallback, useEffect, useState } from 'react';
import * as api from '../api.js';

export default function useAutoFetch({ autoFetch, repoPath, repoRef, refs, refresh, hostedRemotes, loadHosting }) {
  // Remotes whose auto-fetch failed: they put a warning on the
  // Remote section. Any later successful fetch or pull of the remote clears it.
  const [fetchFailed, setFetchFailed] = useState({});
  const noteFetch = useCallback(
    (fetched = [], failed = []) =>
      setFetchFailed((prev) => {
        const next = { ...prev };
        for (const r of fetched) delete next[r];
        for (const r of failed) next[r] = true;
        return next;
      }),
    [],
  );
  // Auto-fetch every `autoFetch` minutes. It never prompts for credentials
  // and stays silent on failure, only marking the remotes that failed; the
  // Fetch button reports errors.
  useEffect(() => {
    if (!repoPath || !autoFetch) return undefined;
    const timer = setInterval(() => {
      if (repoRef.current !== repoPath) return;
      api
        .git('fetch', true)
        .then((r) => {
          if (repoRef.current !== repoPath) return;
          noteFetch(
            r.fetched,
            r.failed.map((f) => f.remote),
          );
          refresh();
          if (hostedRemotes) loadHosting();
        })
        .catch(() => {});
    }, autoFetch * 60000);
    return () => clearInterval(timer);
  }, [repoPath, repoRef, autoFetch, refresh, hostedRemotes, loadHosting, noteFetch]);
  useEffect(() => setFetchFailed({}), [repoPath]);
  // Forget removed (or renamed) remotes.
  useEffect(() => {
    if (!refs) return;
    const names = new Set(refs.remotes.map((r) => r.name));
    setFetchFailed((prev) =>
      Object.keys(prev).every((n) => names.has(n))
        ? prev
        : Object.fromEntries(
            Object.keys(prev)
              .filter((n) => names.has(n))
              .map((n) => [n, true]),
          ),
    );
  }, [refs]);
  const remoteFetchFailed = !!refs?.remotes.some((r) => fetchFailed[r.name]);
  return { noteFetch, remoteFetchFailed };
}
