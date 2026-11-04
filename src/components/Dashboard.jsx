import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { relTime } from '../util.js';
import logoDark from '../logo.png';
import logoLight from '../logo-light.png';
import { REDO_KEYS, keyLabel } from '../keys.js';
import { Bar, BusyBar, Loader, Shape } from './Loading.jsx';
import { Empty, NoMatches, NoRepos } from './Motion.jsx';

// The new-tab page: a "Repositories" column with Open /
// Clone / Create, a search box (Ctrl+Alt+F; ↑/↓ pick a result, Enter opens
// it), and Favorite and Recent lists; a side column with cards and
// resources. Each repository shows
// its branch, ahead/behind and uncommitted changes ("WIP summary", which can
// be turned off), has a menu of its own (right-click or ⋮), and can be
// checked to open, fetch, pull or remove several at once.

const SHORTCUTS = [
  ['Ctrl+Shift+P', 'Command palette'],
  ['Ctrl+Shift+O', 'Open a repository'],
  ['Ctrl+Alt+1 … 9', 'Open a favorite repository'],
  ['Ctrl+T', 'New tab'],
  ['Ctrl+Shift+A', 'Tabs list'],
  ['Ctrl+F', 'Search commits'],
  ['Ctrl+Enter', 'Commit'],
  [`Ctrl+Z / ${REDO_KEYS}`, 'Undo / Redo'],
  ['Ctrl+/', 'All keyboard shortcuts'],
];

// "OpenAI, Anthropic, … or an OpenAI-compatible service", from the providers
// Preferences ▸ AI offers, so the card never falls behind.
const providerNames = (providers) => {
  const names = Object.values(providers ?? {})
    .map((p) => p.label)
    .filter((l) => !/^Custom/.test(l));
  return names.length
    ? `${names.join(', ')} or an OpenAI-compatible service`
    : 'OpenAI, Anthropic, Google Gemini and other services';
};

const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(`octa.${key}`)) ?? fallback;
  } catch {
    return fallback;
  }
};
const save = (key, value) => {
  try {
    localStorage.setItem(`octa.${key}`, JSON.stringify(value));
  } catch {
    /* ignore */
  }
};

function Status({ s, summary }) {
  if (!s)
    return (
      <span className="dash-status muted">
        <BusyBar inline label="Checking the repository" />
      </span>
    );
  if (s.error) {
    const gone = /no such file|not a git repository|ENOENT|cannot change to/i.test(s.error);
    return (
      <span className="dash-status warn-text" title={s.error}>
        <Icon name="warning" size={12} />{' '}
        {gone ? 'Cannot reach this repository. It may have moved or been deleted' : 'unavailable'}
      </span>
    );
  }
  return (
    <span className="dash-status">
      <span className="dash-chip" title={s.upstream ? `Tracking ${s.upstream}` : 'No upstream'}>
        <Icon name="branch" size={12} /> {s.detached ? 'detached HEAD' : (s.branch ?? '—')}
      </span>
      {s.ahead > 0 && (
        <span className="dash-chip ahead" title={`${s.ahead} commit${s.ahead > 1 ? 's' : ''} to push`}>
          <Icon name="up" size={11} />
          {s.ahead}
        </span>
      )}
      {s.behind > 0 && (
        <span className="dash-chip behind" title={`${s.behind} commit${s.behind > 1 ? 's' : ''} to pull`}>
          <Icon name="down" size={11} />
          {s.behind}
        </span>
      )}
      {summary && s.changes > 0 && (
        <span className={`dash-chip wip ${s.conflicts ? 'conflict' : ''}`} title="Uncommitted changes (WIP)">
          <Icon name="edit" size={11} /> {s.changes} {s.conflicts ? `(${s.conflicts} conflicted)` : ''}
        </span>
      )}
      {s.lastCommit && (
        <span className="dash-when" title={s.lastCommit.subject}>
          {relTime(s.lastCommit.time)}
        </span>
      )}
    </span>
  );
}

function RepoGroup({
  id,
  title,
  repos,
  home,
  summaries,
  summary,
  favorites,
  aliases,
  busy,
  checked,
  active,
  onCheck,
  collapsed,
  onCollapse,
  onOpenPath,
  onMenu,
  onToggleFavorite,
  onRemove,
}) {
  if (!repos.length) return null;
  const allChecked = repos.every((p) => checked.has(p));
  return (
    <div className="dash-group">
      <div className="dash-group-head">
        <input
          type="checkbox"
          className="dash-check"
          title={allChecked ? 'Unselect all' : 'Select all'}
          checked={allChecked}
          onChange={() => onCheck(repos, !allChecked)}
        />
        <h3 onClick={() => onCollapse(id)} title={collapsed ? 'Expand' : 'Collapse'}>
          <Icon name="chevron" size={11} className={collapsed ? '' : 'rot90'} /> {title}{' '}
          <span className="count">{repos.length}</span>
        </h3>
      </div>
      {!collapsed && (
        <ul className="dash-list">
          {repos.map((p) => {
            const shown = home && p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
            const fav = favorites.indexOf(p);
            return (
              <li
                key={p}
                className={`dash-repo ${checked.has(p) ? 'checked' : ''} ${p === active ? 'active' : ''}`}
                data-path={p}
                onContextMenu={(e) => onMenu(e, p)}
              >
                <input
                  type="checkbox"
                  className="dash-check"
                  checked={checked.has(p)}
                  onChange={() => onCheck([p], !checked.has(p))}
                  title="Select repository"
                />
                <button
                  className={`icon-btn tiny star ${fav >= 0 ? 'on' : ''}`}
                  title={fav >= 0 ? 'Unstar this repository' : 'Star this repository'}
                  onClick={() => onToggleFavorite(p)}
                >
                  <Icon name="star" size={14} />
                </button>
                <button className="recent-open" disabled={!!busy} title={p} onClick={() => onOpenPath(p)}>
                  <strong>{aliases[p] || p.split('/').pop()}</strong>
                  {aliases[p] && <span className="dash-path">{p.split('/').pop()} ·</span>}
                  <span className="dash-path">{shown}</span>
                </button>
                {fav >= 0 && fav < 9 && (
                  <kbd className="dash-fav-key" title={`Open with ${keyLabel(`Ctrl+Alt+${fav + 1}`)}`}>
                    {keyLabel(`Ctrl+Alt+${fav + 1}`)}
                  </kbd>
                )}
                <Status s={summaries[p]} summary={summary} />
                <button className="icon-btn tiny dash-more" title="More options" onClick={(e) => onMenu(e, p)}>
                  <Icon name="list" size={13} />
                </button>
                {onRemove && (
                  <button
                    className="icon-btn tiny dash-remove"
                    title="Remove repository from the list"
                    onClick={() => onRemove([p])}
                  >
                    <Icon name="close" size={13} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function Dashboard({
  recent,
  favorites,
  setFavorites,
  aliases = {},
  busy,
  onOpen,
  onOpenPath,
  onOpenInNewTab,
  onClone,
  onInit,
  onRemoveRecent,
  onOpenPrefs,
  onMenu,
  toast,
  prefsEpoch,
  logo = 'dark',
}) {
  const [summaries, setSummaries] = useState({});
  const [home, setHome] = useState('');
  const [query, setQuery] = useState('');
  const [bulk, setBulk] = useState(null);
  const [ai, setAi] = useState(null);
  const [checked, setChecked] = useState(() => new Set());
  const [collapsed, setCollapsed] = useState(() => load('dashCollapsed', {}));
  // "WIP summary": counting uncommitted changes can be slow in
  // large repositories, so it can be turned off.
  const [wipSummary, setWipSummary] = useState(() => load('dashWipSummary', true));
  const searchRef = useRef(null);
  const listRef = useRef(null);
  // The result ↑/↓ have moved to in the search box; Enter opens it.
  const [cursor, setCursor] = useState(0);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    api
      .homeDir()
      .then(setHome)
      .catch(() => {});
  }, []);
  useEffect(() => save('dashCollapsed', collapsed), [collapsed]);
  useEffect(() => save('dashWipSummary', wipSummary), [wipSummary]);
  // Re-read after Preferences closes, so the AI, coding agents and identity cards are current.
  const [identityKnown, setIdentityKnown] = useState(true);
  const [agentRepos, setAgentRepos] = useState(null);
  useEffect(() => {
    api
      .agentRepos()
      .then((r) => setAgentRepos(r.length))
      .catch(() => setAgentRepos(0));
    api
      .settingsGet()
      .then(setAi)
      .catch(() => {});
    api
      .profilesGet()
      .then((p) => setIdentityKnown(p.known))
      .catch(() => {});
  }, [prefsEpoch]);

  const all = [...new Set([...favorites, ...recent])];
  const allKey = all.join('\n');
  const loadSummaries = useCallback(
    (paths) =>
      Promise.all(
        paths.map((p) =>
          api
            .repoSummary(p)
            .then((s) => setSummaries((m) => ({ ...m, [p]: s })))
            .catch((e) => setSummaries((m) => ({ ...m, [p]: { error: e.message } }))),
        ),
      ),
    [],
  );
  useEffect(() => {
    loadSummaries(allKey ? allKey.split('\n') : []);
  }, [allKey, loadSummaries]);
  // Checked repositories that left the lists are forgotten.
  useEffect(() => setChecked((c) => new Set([...c].filter((p) => all.includes(p)))), [allKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => {
      // e.code: on macOS ⌥ turns e.key into another character.
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyF') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleFavorite = (p) =>
    api
      .toggleFavorite(p)
      .then(setFavorites)
      .catch((e) => toast(e.message, 'error'));
  const check = (paths, on) =>
    setChecked((c) => {
      const next = new Set(c);
      for (const p of paths)
        if (on) next.add(p);
        else next.delete(p);
      return next;
    });
  // Bulk actions work on the checked repositories, or on all of them.
  const targets = checked.size ? all.filter((p) => checked.has(p)) : all;
  const many = (n, one, other) => (n === 1 ? one : other.replace('#', n));

  // Fetch or pull repositories, one at a time. Repositories that need a
  // login are skipped rather than prompting for each one.
  const runAll = async (kind, list = targets) => {
    const fn = kind === 'fetch' ? api.fetchRepo : api.pullRepo;
    const failed = [];
    for (const [i, p] of list.entries()) {
      setBulk(`${kind === 'fetch' ? 'Fetching' : 'Pulling'} ${p.split('/').pop()} (${i + 1} of ${list.length})…`);
      try {
        await fn(p);
      } catch (e) {
        failed.push(`${p.split('/').pop()}: ${e.message.split('\n')[0]}`);
      }
    }
    setBulk(null);
    await loadSummaries(list);
    const done = list.length - failed.length;
    const verb = kind === 'fetch' ? 'Fetched' : 'Pulled';
    toast(
      failed.length
        ? `${verb} ${done} of ${list.length} repositories.\n${failed.join('\n')}`
        : `${verb} ${list.length} repositor${list.length === 1 ? 'y' : 'ies'}`,
      failed.length ? 'error' : 'success',
    );
  };
  const remove = async (paths) => {
    for (const p of paths) {
      if (favorites.includes(p))
        await api
          .toggleFavorite(p)
          .then(setFavorites)
          .catch(() => {});
      await onRemoveRecent(p);
    }
    check(paths, false);
  };
  const tool = (fn, p) => fn(p).catch((e) => toast(e.message, 'error'));

  // The repository row menu.
  const repoMenu = (e, p) => {
    const fav = favorites.includes(p);
    onMenu(e, [
      { label: 'Open repository', onClick: () => onOpenPath(p) },
      { label: 'Open in a new tab', onClick: () => onOpenInNewTab([p]) },
      '-',
      { label: 'Fetch repository', onClick: () => runAll('fetch', [p]) },
      { label: 'Pull repository', onClick: () => runAll('pull', [p]) },
      '-',
      { label: 'Open in file manager', onClick: () => tool(api.openRepoFolder, p) },
      { label: 'Open in terminal', onClick: () => tool(api.repoTerminal, p) },
      { label: 'Open in external editor', onClick: () => tool(api.repoEditor, p) },
      {
        label: 'Copy repository path',
        onClick: () =>
          api
            .copy(p)
            .then(() => toast('Copied to clipboard'))
            .catch(() => {}),
      },
      '-',
      {
        label: fav ? 'Unstar this repository' : 'Star this repository',
        onClick: () => toggleFavorite(p),
      },
      { label: 'Remove repository', onClick: () => remove([p]), danger: true },
    ]);
  };

  const q = query.trim().toLowerCase();
  const match = (p) => !q || p.toLowerCase().includes(q) || (aliases[p] ?? '').toLowerCase().includes(q);
  const favList = favorites.filter(match).slice(0, 8);
  const recentList = recent.filter((p) => !favorites.includes(p)).filter(match);
  // While searching, collapsed groups open so every result can be reached.
  const isCollapsed = (id) => !q && !!collapsed[id];
  const results = [...(isCollapsed('favorite') ? [] : favList), ...(isCollapsed('recent') ? [] : recentList)];
  const at = Math.min(cursor, results.length - 1);
  const active = q || searching ? results[at] : undefined;
  useEffect(() => setCursor(0), [q]);
  useEffect(() => {
    if (active) listRef.current?.querySelector('.dash-repo.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const searchKey = (e) => {
    if (e.key === 'Escape') {
      // Escape clears the search and leaves the box.
      e.stopPropagation();
      setQuery('');
      e.currentTarget.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) setCursor((at + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter' && results[at] && !busy) {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) onOpenInNewTab([results[at]]);
      else onOpenPath(results[at]);
    }
  };
  const provider = ai && ai.providers[ai.ai.provider];
  const aiReady = ai && ai.ai.enabled && (ai.keys[ai.ai.provider] || provider?.optionalKey);
  const n = checked.size;

  return (
    <div className="dash">
      <div className="dash-inner">
        <section className="dash-repos">
          <div className="dash-brand">
            <img className="brand-mark" src={logo === 'light' ? logoLight : logoDark} alt="" />
            <div>
              <h1>Git Octa</h1>
              <p className="muted">
                A free desktop Git client with a clear commit graph, a real merge editor, and safe Git access for your
                coding agents.
              </p>
            </div>
          </div>
          <h2>Repositories</h2>
          <div className="dash-actions">
            <button className="dash-btn" onClick={onOpen} disabled={!!busy}>
              <Icon name="folder" size={15} /> Open
            </button>
            <button className="dash-btn" onClick={onClone} disabled={!!busy}>
              <Icon name="clone" size={15} /> Clone
            </button>
            <button className="dash-btn" onClick={onInit} disabled={!!busy}>
              <Icon name="plus" size={15} /> Create
            </button>
            <span className="grow" />
            {all.length > 0 && (
              <>
                {n > 0 && (
                  <button
                    className="btn-outline"
                    disabled={!!busy}
                    onClick={() => onOpenInNewTab(targets)}
                    title="Open the selected repositories in new tabs"
                  >
                    {many(n, 'Open 1 repository', 'Open # repositories')}
                  </button>
                )}
                <button
                  className="btn-outline"
                  disabled={!!bulk || !!busy}
                  onClick={() => runAll('fetch')}
                  title={n ? 'Fetch the selected repositories' : 'Fetch every repository'}
                >
                  <Icon name="fetch" size={13} />{' '}
                  {n ? many(n, 'Fetch 1 repository', 'Fetch # repositories') : 'Fetch all'}
                </button>
                <button
                  className="btn-outline"
                  disabled={!!bulk || !!busy}
                  onClick={() => runAll('pull')}
                  title={
                    n
                      ? 'Pull the selected repositories (fast-forward only)'
                      : 'Pull all repositories (fast-forward only)'
                  }
                >
                  <Icon name="pull" size={13} /> {n ? many(n, 'Pull 1 repository', 'Pull # repositories') : 'Pull all'}
                </button>
                {n > 0 && (
                  <button
                    className="btn-outline red"
                    onClick={() => remove(targets)}
                    title="Remove the selected repositories from the lists (the folders stay)"
                  >
                    {many(n, 'Remove 1 repository', 'Remove # repositories')}
                  </button>
                )}
              </>
            )}
          </div>
          {(busy || bulk) && <Loader className="busy-line">{bulk ?? busy}</Loader>}
          {all.length > 0 && (
            <div className="dash-options">
              <div className="dash-search">
                <Icon name="search" size={14} />
                <input
                  ref={searchRef}
                  value={query}
                  placeholder={keyLabel('Search repositories (Ctrl+Alt+F)')}
                  spellCheck={false}
                  autoFocus
                  title={keyLabel('↑ / ↓ pick a repository, Enter opens it, Ctrl+Enter opens it in a new tab')}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={searchKey}
                  onFocus={() => setSearching(true)}
                  onBlur={() => setSearching(false)}
                />
              </div>
              <label
                className="check"
                title="Count uncommitted changes in every repository. Very large repositories make this slower."
              >
                <input type="checkbox" checked={wipSummary} onChange={(e) => setWipSummary(e.target.checked)} /> Change
                counts
              </label>
            </div>
          )}
          {all.length === 0 ? (
            <Empty art={<NoRepos />} title="No repositories yet">
              Open, clone or create one to get started.
            </Empty>
          ) : (
            <div ref={listRef}>
              <RepoGroup
                id="favorite"
                title="Favorite"
                repos={favList}
                home={home}
                summaries={summaries}
                summary={wipSummary}
                favorites={favorites}
                aliases={aliases}
                busy={busy}
                checked={checked}
                active={active}
                onCheck={check}
                collapsed={isCollapsed('favorite')}
                onCollapse={(id) => setCollapsed((c) => ({ ...c, [id]: !c[id] }))}
                onOpenPath={onOpenPath}
                onMenu={repoMenu}
                onToggleFavorite={toggleFavorite}
              />
              <RepoGroup
                id="recent"
                title="Recent"
                repos={recentList}
                home={home}
                summaries={summaries}
                summary={wipSummary}
                favorites={favorites}
                aliases={aliases}
                busy={busy}
                checked={checked}
                active={active}
                onCheck={check}
                collapsed={isCollapsed('recent')}
                onCollapse={(id) => setCollapsed((c) => ({ ...c, [id]: !c[id] }))}
                onOpenPath={onOpenPath}
                onMenu={repoMenu}
                onToggleFavorite={toggleFavorite}
                onRemove={remove}
              />
              {!favList.length && !recentList.length && (
                <Empty art={<NoMatches />} title="No results found">
                  No repositories match “{query}”.
                </Empty>
              )}
            </div>
          )}
        </section>
        <aside className="dash-side">
          {!identityKnown && (
            <div className="dash-card" data-test="identity-card">
              <div className="dash-card-title">
                <Icon name="user" size={16} /> Your name and email
              </div>
              <p>Git records them with every commit, and none are set yet. Git Octa asks before your first commit.</p>
              <button className="btn-outline" onClick={() => onOpenPrefs('profile')}>
                Set name and email
              </button>
            </div>
          )}
          <div className="dash-card" data-test="agents-card">
            <div className="dash-card-title">
              <Icon name="terminal" size={16} /> Coding agents
            </div>
            {agentRepos === null ? (
              <Shape label="Loading the coding agents card">
                <p className="sk-flow">
                  <Bar w="92%" h={10} />
                  <Bar w="70%" h={10} />
                </p>
              </Shape>
            ) : agentRepos ? (
              <p>
                Coding agents can use {agentRepos === 1 ? '1 repository' : `${agentRepos} repositories`} through Git
                Octa, and use it to keep recovery points. Before they discard or rewrite anything, Git Octa can ask you
                first, and saves a recovery point you can go back to.
              </p>
            ) : (
              <p>
                Let Claude Code, Codex and other agents use Git through Git Octa, only in the repositories you allow.
                Agents can use it to keep recovery points, and before they discard or rewrite anything, Git Octa can ask
                you first, and saves one you can go back to.
              </p>
            )}
            <button className="btn-outline" onClick={() => onOpenPrefs('agents')}>
              {agentRepos ? 'Coding agent settings' : 'Set up coding agents'}
            </button>
          </div>
          <div className="dash-card">
            <div className="dash-card-title">
              <Icon name="sparkles" size={16} /> AI commit messages
            </div>
            {aiReady ? (
              <p>
                Using {provider.label}
                {ai.ai.providers[ai.ai.provider]?.model || provider.model
                  ? ` · ${ai.ai.providers[ai.ai.provider]?.model || provider.model}`
                  : ''}
                . Click the sparkles in the commit box to write a message from your staged changes.
              </p>
            ) : (
              <p>
                Let AI write commit and stash messages from your changes, with your own key for{' '}
                {providerNames(ai?.providers)}.
              </p>
            )}
            <button className="btn-outline" onClick={() => onOpenPrefs('ai')}>
              {aiReady ? 'AI settings' : 'Set up AI'}
            </button>
          </div>
          <div className="dash-card">
            <div className="dash-card-title">
              <Icon name="keyboard" size={16} /> Keyboard shortcuts
            </div>
            <ul className="dash-keys">
              {SHORTCUTS.map(([k, label]) => (
                <li key={k}>
                  <kbd>{keyLabel(k)}</kbd>
                  <span>{label}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="dash-resources">
            <span>Resources</span>
            <a href="https://gitocta.com/docs" target="_blank" rel="noreferrer">
              <Icon name="book" size={13} /> Git Octa documentation
            </a>
            <a href="https://github.com/Drivakos/git-octa-releases/releases" target="_blank" rel="noreferrer">
              <Icon name="book" size={13} /> Release notes
            </a>
            <a href="https://git-scm.com/doc" target="_blank" rel="noreferrer">
              <Icon name="book" size={13} /> Git documentation
            </a>
            <a href="mailto:help@gitocta.com" target="_blank" rel="noreferrer">
              <Icon name="mail" size={13} /> help@gitocta.com
            </a>
            <button className="link" onClick={() => onOpenPrefs('general')}>
              <Icon name="gear" size={13} /> Preferences
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
