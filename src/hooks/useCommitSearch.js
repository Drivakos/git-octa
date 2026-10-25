import { useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../api.js';

// Commit search (Ctrl+F) and stepping through its matches.
export default function useCommitSearch({
  data,
  selection,
  repoPath,
  repoRef,
  refViewRef,
  refresh,
  selectSha,
  commitLoadingRef,
  logLimitRef,
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  // Commit search over the whole history: { q, list: [{ sha, index }] }.
  const [historyHits, setHistoryHits] = useState(null);
  const searchRef = useRef(null);
  useEffect(() => {
    const text = search.trim();
    setHistoryHits(null);
    if (!searchOpen || !text || !repoPath) return undefined;
    const timer = setTimeout(() => {
      const { hide, focus } = refViewRef.current;
      api
        .git('searchCommits', text, { hide, focus })
        .then((list) => {
          if (repoRef.current === repoPath) setHistoryHits({ q: text, list });
        })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [search, searchOpen, repoPath, repoRef, refViewRef]);
  // Opening another repository clears the search.
  useEffect(() => setSearch(''), [repoPath]);
  // The loaded commits match at once; then git searches the whole history
  // (full messages, authors, sha).
  const searchText = search.trim();
  const loadedMatches =
    searchText && data
      ? data.graphLog
          .map((c, index) => ({ c, index }))
          .filter(
            ({ c }) =>
              !c.stashIndex &&
              (c.subject.toLowerCase().includes(searchText.toLowerCase()) ||
                c.author.toLowerCase().includes(searchText.toLowerCase()) ||
                c.sha.startsWith(searchText.toLowerCase())),
          )
          .map(({ c, index }) => ({ sha: c.sha, index }))
      : [];
  const fromHistory = historyHits && historyHits.q === searchText ? historyHits.list : null;
  const searchMatches = fromHistory ?? loadedMatches;
  const searchHits = useMemo(() => (fromHistory ? new Set(fromHistory.map((m) => m.sha)) : null), [fromHistory]);
  const matchIndex = selection.type === 'commit' ? searchMatches.findIndex((c) => c.sha === selection.sha) : -1;
  const stepMatch = async (dir) => {
    if (!searchMatches.length) return;
    // With no match selected, Next starts at the first and Previous at the last.
    const next =
      matchIndex === -1
        ? dir > 0
          ? 0
          : searchMatches.length - 1
        : (matchIndex + dir + searchMatches.length) % searchMatches.length;
    const m = searchMatches[next];
    // A match past the loaded commits: load the graph down to it first.
    if (data && !data.graphLog.some((c) => c.sha === m.sha) && !commitLoadingRef.current.showAll) {
      logLimitRef.current = Math.max(logLimitRef.current, m.index + 50);
      await refresh();
    }
    selectSha(m.sha);
  };
  // A search with exactly one match across the history selects it at once.
  const onlySha = fromHistory?.length === 1 ? fromHistory[0].sha : null;
  useEffect(() => {
    if (onlySha && matchIndex === -1) stepMatch(1);
  }, [onlySha]); // eslint-disable-line react-hooks/exhaustive-deps
  return { search, setSearch, searchOpen, setSearchOpen, searchRef, searchMatches, searchHits, matchIndex, stepMatch };
}
