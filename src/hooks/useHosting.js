import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';

export default function useHosting({ data, repoPath, repoRef, prefsEpoch }) {
  // GitHub pull requests and issues for the left panel, with the repository's
  // saved filters (null: the defaults). Reloaded when the GitHub
  // remotes change, after fetches and every five minutes.
  const [hosting, setHosting] = useState(null);
  // The Create Pull Request panel: { branch } while open.
  const [creatingPr, setCreatingPr] = useState(null);
  const hostingSeq = useRef(0);
  const githubRemotes =
    data?.refs.remotes
      .filter((r) => /github\.com[:/]/i.test(r.url))
      .map((r) => `${r.name} ${r.url}`)
      .join('\n') ?? '';
  const loadHosting = useCallback(async () => {
    const path = repoRef.current;
    if (!path) return;
    const seq = ++hostingSeq.current;
    const [list, saved] = await Promise.all([
      api.hostingList().catch((e) => ({ remotes: [], error: e.message })),
      api.repoSettings(path).catch(() => ({})),
    ]);
    if (repoRef.current === path && seq === hostingSeq.current) {
      setHosting({
        ...list,
        prFilters: saved.pullRequests?.filters ?? null,
        issueFilters: saved.issues?.filters ?? null,
      });
    }
  }, [repoRef]);
  useEffect(() => {
    setHosting(null);
    setCreatingPr(null);
    if (!githubRemotes) return undefined;
    loadHosting();
    const timer = setInterval(loadHosting, 5 * 60000);
    return () => clearInterval(timer);
  }, [repoPath, githubRemotes, loadHosting]);
  // A token saved in Preferences > Integrations applies on leaving them.
  useEffect(() => {
    if (prefsEpoch && githubRemotes) loadHosting();
  }, [prefsEpoch]); // eslint-disable-line react-hooks/exhaustive-deps
  return { hosting, setHosting, creatingPr, setCreatingPr, githubRemotes, loadHosting };
}
