import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { relTime } from '../util.js';

// The new-tab page: a "Repositories" column with Open /
// Clone / Create, a search box once there are more than 10 repositories
// (Ctrl+Alt+F), and Favorite and Recent lists; a side column with cards and
// resources. Each repository shows
// its branch, ahead/behind and uncommitted changes, with Fetch all / Pull all.

const SHORTCUTS = [
  ['Ctrl+Shift+P', 'Command palette'],
  ['Ctrl+Shift+O', 'Open a repository'],
  ['Ctrl+T', 'New tab'],
  ['Ctrl+F', 'Search commits'],
  ['Ctrl+Enter', 'Commit'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
  ['Ctrl+/', 'All keyboard shortcuts'],
];

function Status({ s }) {
  if (!s) return <span className="dash-status muted"><span className="spinner small-spin" /></span>;
  if (s.error) return <span className="dash-status warn-text" title={s.error}><Icon name="warning" size={12} /> unavailable</span>;
  return (
    <span className="dash-status">
      <span className="dash-chip" title={s.upstream ? `Tracking ${s.upstream}` : 'No upstream'}>
        <Icon name="branch" size={12} /> {s.detached ? 'detached HEAD' : s.branch ?? '—'}
      </span>
      {s.ahead > 0 && <span className="dash-chip ahead" title={`${s.ahead} commit${s.ahead > 1 ? 's' : ''} to push`}><Icon name="up" size={11} />{s.ahead}</span>}
      {s.behind > 0 && <span className="dash-chip behind" title={`${s.behind} commit${s.behind > 1 ? 's' : ''} to pull`}><Icon name="down" size={11} />{s.behind}</span>}
      {s.changes > 0 && (
        <span className={`dash-chip wip ${s.conflicts ? 'conflict' : ''}`} title="Uncommitted changes (WIP)">
          <Icon name="edit" size={11} /> {s.changes} {s.conflicts ? `(${s.conflicts} conflicted)` : ''}
        </span>
      )}
      {s.lastCommit && <span className="dash-when" title={s.lastCommit.subject}>{relTime(s.lastCommit.time)}</span>}
    </span>
  );
}

function RepoGroup({ title, repos, home, summaries, favorites, busy, onOpenPath, onToggleFavorite, onRemove }) {
  if (!repos.length) return null;
  return (
    <div className="dash-group">
      <h3>{title}</h3>
      <ul className="dash-list">
        {repos.map((p) => {
          const shown = home && p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
          const fav = favorites.includes(p);
          return (
            <li key={p} className="dash-repo">
              <button className={`icon-btn tiny star ${fav ? 'on' : ''}`} title={fav ? 'Remove repository from favorites' : 'Add repository to favorites'} onClick={() => onToggleFavorite(p)}>
                <Icon name="star" size={14} />
              </button>
              <button className="recent-open" disabled={!!busy} title={p} onClick={() => onOpenPath(p)}>
                <strong>{p.split('/').pop()}</strong>
                <span className="dash-path">{shown}</span>
              </button>
              <Status s={summaries[p]} />
              {onRemove && (
                <button className="icon-btn tiny dash-remove" title="Remove repository from the list" onClick={() => onRemove(p)}>
                  <Icon name="close" size={13} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function Dashboard({ recent, busy, onOpen, onOpenPath, onClone, onInit, onRemoveRecent, onOpenPrefs, toast, prefsEpoch }) {
  const [favorites, setFavorites] = useState([]);
  const [summaries, setSummaries] = useState({});
  const [home, setHome] = useState('');
  const [query, setQuery] = useState('');
  const [bulk, setBulk] = useState(null);
  const [ai, setAi] = useState(null);
  const searchRef = useRef(null);

  useEffect(() => {
    api.favorites().then(setFavorites).catch(() => {});
    api.homeDir().then(setHome).catch(() => {});
  }, []);
  // Re-read after Preferences closes, so the AI card is current.
  useEffect(() => { api.settingsGet().then(setAi).catch(() => {}); }, [prefsEpoch]);

  const all = [...new Set([...favorites, ...recent])];
  const allKey = all.join('\n');
  const loadSummaries = useCallback((paths) => Promise.all(paths.map((p) => api.repoSummary(p)
    .then((s) => setSummaries((m) => ({ ...m, [p]: s })))
    .catch((e) => setSummaries((m) => ({ ...m, [p]: { error: e.message } }))))), []);
  useEffect(() => { loadSummaries(allKey ? allKey.split('\n') : []); }, [allKey, loadSummaries]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleFavorite = (p) => api.toggleFavorite(p).then(setFavorites).catch((e) => toast(e.message, 'error'));

  // Fetch or pull every listed repository, one at a time. Repositories that
  // need a login are skipped rather than prompting for each one.
  const runAll = async (kind) => {
    const fn = kind === 'fetch' ? api.fetchRepo : api.pullRepo;
    const failed = [];
    for (const [i, p] of all.entries()) {
      setBulk(`${kind === 'fetch' ? 'Fetching' : 'Pulling'} ${p.split('/').pop()} (${i + 1} of ${all.length})…`);
      try { await fn(p); } catch (e) { failed.push(`${p.split('/').pop()}: ${e.message.split('\n')[0]}`); }
    }
    setBulk(null);
    await loadSummaries(all);
    const done = all.length - failed.length;
    const verb = kind === 'fetch' ? 'Fetched' : 'Pulled';
    toast(failed.length ? `${verb} ${done} of ${all.length} repositories.\n${failed.join('\n')}` : `${verb} ${all.length} repositor${all.length === 1 ? 'y' : 'ies'}`, failed.length ? 'error' : 'success');
  };

  const q = query.trim().toLowerCase();
  const match = (p) => !q || p.toLowerCase().includes(q);
  const favList = favorites.filter(match).slice(0, 8);
  const recentList = recent.filter((p) => !favorites.includes(p)).filter(match);
  const provider = ai && ai.providers[ai.ai.provider];
  const aiReady = ai && ai.ai.enabled && (ai.keys[ai.ai.provider] || provider?.optionalKey);

  return (
    <div className="dash">
      <div className="dash-inner">
        <section className="dash-repos">
          <div className="dash-brand">
            <div className="brand-mark">GO</div>
            <div>
              <h1>Git Octa</h1>
              <p className="muted">A local Git client for public and private repositories.</p>
            </div>
          </div>
          <h2>Repositories</h2>
          <div className="dash-actions">
            <button className="dash-btn" onClick={onOpen} disabled={!!busy}><Icon name="folder" size={15} /> Open</button>
            <button className="dash-btn" onClick={onClone} disabled={!!busy}><Icon name="clone" size={15} /> Clone</button>
            <button className="dash-btn" onClick={onInit} disabled={!!busy}><Icon name="plus" size={15} /> Create</button>
            <span className="grow" />
            {all.length > 0 && (
              <>
                <button className="btn-outline" disabled={!!bulk || !!busy} onClick={() => runAll('fetch')} title="Fetch all repositories"><Icon name="fetch" size={13} /> Fetch all</button>
                <button className="btn-outline" disabled={!!bulk || !!busy} onClick={() => runAll('pull')} title="Pull all repositories (fast-forward only)"><Icon name="pull" size={13} /> Pull all</button>
              </>
            )}
          </div>
          {(busy || bulk) && <p className="busy-line"><span className="spinner" /> {bulk ?? busy}</p>}
          {all.length > 10 && (
            <div className="dash-search">
              <Icon name="search" size={14} />
              <input ref={searchRef} value={query} placeholder="Search repositories (Ctrl + Alt + F)" spellCheck={false}
                onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); } }} />
            </div>
          )}
          {all.length === 0 ? (
            <p className="muted dash-empty">No repositories yet. Open, clone or create one to get started.</p>
          ) : (
            <>
              <RepoGroup title="Favorite" repos={favList} home={home} summaries={summaries} favorites={favorites} busy={busy}
                onOpenPath={onOpenPath} onToggleFavorite={toggleFavorite} />
              <RepoGroup title="Recent" repos={recentList} home={home} summaries={summaries} favorites={favorites} busy={busy}
                onOpenPath={onOpenPath} onToggleFavorite={toggleFavorite} onRemove={onRemoveRecent} />
              {!favList.length && !recentList.length && <p className="muted dash-empty">No repositories match “{query}”.</p>}
            </>
          )}
        </section>
        <aside className="dash-side">
          <div className="dash-card">
            <div className="dash-card-title"><Icon name="sparkles" size={16} /> AI commit messages</div>
            {aiReady ? (
              <p>Using {provider.label}{ai.ai.providers[ai.ai.provider]?.model || provider.model ? ` · ${ai.ai.providers[ai.ai.provider]?.model || provider.model}` : ''}. Click the sparkles in the commit box to write a message from your staged changes.</p>
            ) : (
              <p>Let AI write commit and stash messages from your changes, with your own OpenAI, Anthropic, Gemini, Azure, Ollama or OpenAI-compatible key.</p>
            )}
            <button className="btn-outline" onClick={() => onOpenPrefs('ai')}>{aiReady ? 'AI settings' : 'Set up AI'}</button>
          </div>
          <div className="dash-card">
            <div className="dash-card-title"><Icon name="keyboard" size={16} /> Keyboard shortcuts</div>
            <ul className="dash-keys">
              {SHORTCUTS.map(([k, label]) => <li key={k}><kbd>{k}</kbd><span>{label}</span></li>)}
            </ul>
          </div>
          <div className="dash-resources">
            <span>Resources</span>
            <a href="https://github.com/Drivakos/git-octa#readme" target="_blank" rel="noreferrer"><Icon name="book" size={13} /> Git Octa documentation</a>
            <a href="https://git-scm.com/doc" target="_blank" rel="noreferrer"><Icon name="book" size={13} /> Git documentation</a>
            <button className="link" onClick={() => onOpenPrefs('general')}><Icon name="gear" size={13} /> Preferences</button>
          </div>
        </aside>
      </div>
    </div>
  );
}
