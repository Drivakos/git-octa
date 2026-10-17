import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { ignorePattern, short } from './util.js';
import { setDateConfig } from './datefmt.js';
import { load, save, usePersistedState } from './storage.js';
import { useDialogs } from './components/Dialogs.jsx';
import Dashboard from './components/Dashboard.jsx';
import TabBar from './components/TabBar.jsx';
import Toolbar from './components/Toolbar.jsx';
import Sidebar from './components/Sidebar.jsx';
import Graph, { COMPACT_COLUMNS, DEFAULT_COLUMNS } from './components/Graph.jsx';
import WipPanel from './components/WipPanel.jsx';
import CommitPanel from './components/CommitPanel.jsx';
import DiffView from './components/DiffView.jsx';
import ContextMenu from './components/ContextMenu.jsx';
import Picker from './components/Picker.jsx';
import StatusBar from './components/StatusBar.jsx';
import CloneDialog from './components/CloneDialog.jsx';
import InitDialog from './components/InitDialog.jsx';
import SubmodulePanel from './components/SubmodulePanel.jsx';
import ConflictEditor from './components/ConflictEditor.jsx';
import MultiCommitPanel from './components/MultiCommitPanel.jsx';
import Toasts from './components/Toasts.jsx';
import Preferences from './components/Preferences.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import ConflictDetection from './components/ConflictDetection.jsx';
import { CreatePullRequest, IssuePanel, PullRequestPanel } from './components/HostingPanels.jsx';
import { AvatarContext } from './components/Avatar.jsx';
import { slugOf } from './hosting.js';
import { conflictCount, parseDiff3 } from './merge.js';
import { setEol } from './eol.js';
import { ENCODINGS } from './encodings.js';
import commitActions from './actions/commits.jsx';
import branchActions from './actions/branches.jsx';
import tagActions from './actions/tags.js';
import remoteActions, { PULL_MODES } from './actions/remotes.js';
import stashActions from './actions/stash.js';
import fileActions from './actions/files.js';
import conflictActions from './actions/conflicts.js';
import hostingActions from './actions/hosting.js';
import graphViewActions from './actions/graph-view.js';
import lfsActions from './actions/lfs.js';
import sparseActions from './actions/sparse.js';
import gitflowActions from './actions/gitflow.js';
import submoduleActions from './actions/submodules.js';
import worktreeActions from './actions/worktrees.js';
import systemActions from './actions/system.js';

// The keyboard shortcuts, as Ctrl+/ lists them.
const SHORTCUTS = [
  ['Ctrl+Shift+P', 'Command palette'],
  ['Ctrl+Shift+O', 'Open a repository'],
  ['Ctrl+Shift+H', 'File history'],
  ['Ctrl+T / Ctrl+W', 'New tab / close tab'],
  ['Ctrl+Shift+T', 'Reopen closed tab'],
  ['Ctrl+,', 'Preferences'],
  ['Ctrl+F', 'Search commits'],
  ['Ctrl+L', 'Fetch'],
  ['Ctrl+D', 'Open the file in the external diff tool'],
  ['Ctrl+B', 'Create branch'],
  ['Ctrl+Shift+S', 'Stage all changes'],
  ['Ctrl+Shift+U', 'Unstage all changes'],
  ['Ctrl+Shift+M', 'Focus the commit message'],
  ['Ctrl+Enter', 'Commit (in the message box)'],
  ['Ctrl+Shift+Enter', 'Stage all changes and commit (in the message box)'],
  ['S / U', 'Stage / unstage the open file'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
  ['Ctrl+J', 'Toggle the left panel'],
  ['Ctrl+K', 'Toggle the commit details panel'],
  ['↑ ↓ / K J', 'Previous / next commit in the graph'],
  ['Shift+↑ ↓ / Shift+K J', 'Child / parent of the selected commit'],
  ['Ctrl+Home / Ctrl+End', 'First / last commit in the graph'],
  ['Ctrl+Shift+A', 'Tabs list'],
  ['Ctrl+Alt+1 … 9', 'Open favorite repository 1 to 9'],
  ['Ctrl+S', 'Save (merge editor, file editor)'],
  ['P R S F D', 'Pick, reword, squash, fixup, drop (interactive rebase)'],
  ['Ctrl+= / Ctrl+- / Ctrl+0', 'Zoom in / out / reset'],
  ['Ctrl+/', 'This list'],
  ['Esc', 'Close the open view'],
];

const ACTIONS = [
  commitActions,
  branchActions,
  tagActions,
  remoteActions,
  stashActions,
  fileActions,
  conflictActions,
  hostingActions,
  graphViewActions,
  lfsActions,
  sparseActions,
  gitflowActions,
  submoduleActions,
  worktreeActions,
  systemActions,
];

let tabSeq = 0;
const newTab = (path = null) => ({ id: `t${++tabSeq}`, path, name: path ? path.split('/').pop() : null });

function initialTabs() {
  const saved = load('rememberTabs', true) ? load('tabs', null) : null;
  const tabs = Array.isArray(saved?.paths) && saved.paths.length ? saved.paths.map((p) => newTab(p)) : [newTab()];
  const active = tabs[Math.min(Math.max(saved?.active ?? 0, 0), tabs.length - 1)].id;
  return { tabs, active };
}

export default function App() {
  const dialogs = useDialogs();
  const [{ tabs, active: activeId }, setTabState] = useState(initialTabs);
  const [recent, setRecent] = useState([]);
  const [data, setData] = useState(null);
  const [selection, setSelection] = useState({ type: 'wip' });
  const [diff, setDiff] = useState(null);
  const [focus, setFocus] = useState(null);
  const [busy, setBusy] = useState(null);
  const [menu, setMenu] = useState(null);
  const [picker, setPicker] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  // Commit search over the whole history: { q, list: [{ sha, index }] }.
  const [historyHits, setHistoryHits] = useState(null);
  const [columns, setColumns] = usePersistedState('columns', DEFAULT_COLUMNS);
  // Hovering a label dims the rows of other branches; hovering or selecting
  // a commit without labels shows its branch's label, faded (ghost).
  // "Smart Branch Visibility": the graph solos the checked-out branch, its
  // upstream and its base, following HEAD. Changing which branches are shown
  // by hand turns it off.
  const [smartBranches, setSmartBranches] = usePersistedState('smartBranches', false);
  const [graphHover, setGraphHover] = usePersistedState('graphHover', {
    highlightRows: true,
    ghostRefs: true,
  });
  // The Changes column's numbers by sha (null: none to show). A sha names the
  // same commit in any repository, so one cache serves every tab.
  const [commitStats, setCommitStats] = useState({});
  const statsPending = useRef(new Set());
  const [fileView, setFileView] = usePersistedState('fileView', 'path');
  const [diffView, setDiffView] = usePersistedState('diffView', 'hunk');
  const [diffWrap, setDiffWrap] = usePersistedState('diffWrap', true);
  // "Ignore Leading/Trailing Whitespace" in diffs.
  const [ignoreWs, setIgnoreWs] = usePersistedState('diffIgnoreWs', false);
  // Repository aliases (Rename tab), by path.
  const [aliases, setAliases] = usePersistedState('repoAliases', {});
  const [favorites, setFavorites] = useState([]);
  // Ctrl+K hides the commit details panel on the right.
  const [detailsHidden, setDetailsHidden] = usePersistedState('detailsHidden', false);
  // Editor preferences: code font size and tab width, applied as CSS variables.
  const [editor, setEditor] = usePersistedState('editor', {
    fontSize: 12,
    tabSize: 4,
    fontFamily: '',
    lineNumbers: true,
    eol: 'auto',
  });
  const [rememberTabs, setRememberTabs] = usePersistedState('rememberTabs', true);
  const [prefs, setPrefs] = useState(null);
  const [palette, setPalette] = useState(null);
  // Paths of closed tabs, most recent last (Ctrl+Shift+T reopens).
  const closedTabs = useRef([]);
  // Bumped when Preferences closes, so panels re-read per-repository settings.
  const [prefsEpoch, setPrefsEpoch] = useState(0);
  const [pullMode, setPullMode] = usePersistedState('pullMode', 'ff');
  const [pushAfterCommit, setPushAfterCommit] = usePersistedState('pushAfterCommit', false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedState('sidebarCollapsed', false);
  const [gravatar, setGravatar] = usePersistedState('gravatar', false);
  const [githubAvatars, setGithubAvatars] = usePersistedState('githubAvatars', true);
  // Preferences > UI Customization.
  const [initialsOnly, setInitialsOnly] = usePersistedState('initialsOnly', false);
  const [toastPosition, setToastPosition] = usePersistedState('toastPosition', 'bottom-right');
  // The app logo: 'dark' (white octopus on black), 'light' (the inverse) or
  // 'theme' to match the app theme (which may itself follow the system).
  const [logo, setLogo] = usePersistedState('logo', 'theme');
  // Preferences > Notifications: results also go to the desktop while the
  // window isn't focused.
  const [desktopNotifications, setDesktopNotifications] = usePersistedState('desktopNotifications', false);
  const notifyRef = useRef(desktopNotifications);
  notifyRef.current = desktopNotifications;
  const [toolbarLabels, setToolbarLabels] = usePersistedState('toolbarLabels', true);
  const [spellcheck, setSpellcheck] = usePersistedState('spellcheck', true);
  const [dateFormats, setDateFormats] = usePersistedState('dateFormats', {
    locale: '',
    date: '',
    word: '',
    dateTime: '',
    verbose: '',
  });
  // Dates are formatted while rendering, so the settings apply before children render.
  setDateConfig(dateFormats);
  const [autoFetch, setAutoFetch] = usePersistedState('autoFetch', 0);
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
  // Conflict Prevention for all repositories (each can also turn it off).
  const [conflictDetection, setConflictDetection] = usePersistedState('conflictDetection', true);
  // Preferences > General: how many commits the graph loads, and whether it
  // loads more when you scroll to the end.
  const [commitLoading, setCommitLoading] = usePersistedState('commitLoading', {
    showAll: false,
    initial: 2000,
    lazy: true,
  });
  const commitLoadingRef = useRef(commitLoading);
  const logLimitRef = useRef(commitLoading.initial);
  const loadingMoreRef = useRef(false);
  // The "// WIP" message per repository: typed in the graph's WIP row or the
  // commit summary (they are the same text), and used to name a stash.
  const [wipMessages, setWipMessages] = useState({});
  const [wipBodies, setWipBodies] = useState({});
  const [encoding, setEncoding] = useState('utf-8');
  const [inline, setInline] = useState(null);
  const [editRequest, setEditRequest] = useState(0);
  const [zoom, setZoomState] = usePersistedState('zoom', 1);
  const [theme, setTheme] = usePersistedState('theme', 'dark');
  const [systemLight, setSystemLight] = useState(() => window.matchMedia('(prefers-color-scheme: light)').matches);
  const [version, setVersion] = useState('');
  const [, setHistoryTick] = useState(0);
  const histories = useRef(new Map());
  // Branches hidden from / soloed in the graph, per repository (full ref names).
  const [refView, setRefViewState] = useState({ hide: [], solo: [] });
  const refViewRef = useRef(refView);
  const repoRef = useRef(null);
  // Refreshes overlap (watcher, focus, actions); only the newest may land,
  // or one that started before a change can overwrite fresher data.
  const refreshSeq = useRef(0);
  const searchRef = useRef(null);
  // Where a Shift+click range in the graph starts.
  const anchorRef = useRef(null);

  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  const repo = activeTab?.path ? { path: activeTab.path, name: activeTab.name } : null;
  const repoPath = repo?.path ?? null;
  useEffect(() => {
    if (!repoPath) return;
    api
      .repoSettings(repoPath)
      .then((r) => setEncoding(r.encoding || 'utf-8'))
      .catch(() => setEncoding('utf-8'));
  }, [repoPath, prefsEpoch]);
  const wipMessage = wipMessages[repoPath] ?? '';
  // The commit description, kept here too so Stash can use it.
  const wipBody = wipBodies[repoPath] ?? '';
  const setWipBody = useCallback(
    (v) =>
      setWipBodies((m) => {
        const next = typeof v === 'function' ? v(m[repoPath] ?? '') : v;
        return next === (m[repoPath] ?? '') ? m : { ...m, [repoPath]: next };
      }),
    [repoPath],
  );
  const setWipMessage = useCallback(
    (v) =>
      setWipMessages((m) => {
        const next = typeof v === 'function' ? v(m[repoPath] ?? '') : v;
        return next === (m[repoPath] ?? '') ? m : { ...m, [repoPath]: next };
      }),
    [repoPath],
  );

  // Loads the Changes column for the graph's rows on screen.
  const needStats = useCallback((shas) => {
    const want = shas.filter((sha) => !statsPending.current.has(sha));
    if (!want.length) return;
    want.forEach((sha) => statsPending.current.add(sha));
    // A failed read leaves those rows empty instead of asking again.
    const store = (found) =>
      setCommitStats((prev) => {
        const next = { ...prev };
        for (const sha of want) next[sha] = found[sha] ?? null;
        return next;
      });
    api
      .git('commitStats', want)
      .then(store, () => store({}))
      .finally(() => want.forEach((sha) => statsPending.current.delete(sha)));
  }, []);

  useEffect(() => {
    if (rememberTabs)
      save('tabs', {
        paths: tabs.filter((t) => t.path).map((t) => t.path),
        active: Math.max(
          0,
          tabs.filter((t) => t.path).findIndex((t) => t.id === activeId),
        ),
      });
  }, [tabs, activeId, rememberTabs]);
  useEffect(() => {
    document.documentElement.style.setProperty('--code-size', `${editor.fontSize}px`);
    document.documentElement.style.setProperty('--tab-size', String(editor.tabSize));
    if (editor.fontFamily)
      document.documentElement.style.setProperty(
        '--code-font',
        `"${editor.fontFamily.replace(/"/g, '')}", var(--mono)`,
      );
    else document.documentElement.style.removeProperty('--code-font');
    document.documentElement.classList.toggle('no-line-numbers', editor.lineNumbers === false);
    setEol(editor.eol);
  }, [editor]);
  // `spellcheck` is inherited, so this covers every box that doesn't set its own.
  useEffect(() => {
    document.documentElement.spellcheck = spellcheck;
  }, [spellcheck]);
  useEffect(() => {
    if (!diff) setSidebarOpen(false);
  }, [diff]);
  useEffect(() => {
    window.octa.setZoom(zoom);
  }, [zoom]);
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
  useEffect(() => {
    api
      .version()
      .then(setVersion)
      .catch(() => {});
  }, []);
  const setZoom = (z) => setZoomState(Math.round(Math.min(2, Math.max(0.5, z)) * 10) / 10);

  // --- feedback --------------------------------------------------------

  const dismissToast = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (text, kind = 'info') => {
      const id = Math.random();
      setToasts((t) => [...t.slice(-4), { id, text, kind }]);
      if (notifyRef.current && kind !== 'info' && !document.hasFocus() && typeof Notification === 'function') {
        const n = new Notification(kind === 'error' ? 'Git Octa: something went wrong' : 'Git Octa', { body: text });
        n.onclick = () => window.octa.focusWindow();
      }
      setTimeout(() => dismissToast(id), kind === 'error' ? 10000 : 3500);
    },
    [dismissToast],
  );

  // --- loading ---------------------------------------------------------

  const loadRecent = useCallback(
    () =>
      api
        .recentList()
        .then(setRecent)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    loadRecent();
  }, [loadRecent]);
  const loadFavorites = useCallback(
    () =>
      api
        .favorites()
        .then(setFavorites)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    loadFavorites();
  }, [loadFavorites]);
  const aliasOf = (p) => aliases[p] || p.split('/').pop();

  const refresh = useCallback(async () => {
    const path = repoRef.current;
    if (!path) return;
    const seq = ++refreshSeq.current;
    try {
      const refs = await api.git('refs');
      // Forget hidden / soloed branches that no longer exist.
      const names = new Set([
        ...refs.local.map((b) => `refs/heads/${b.name}`),
        ...refs.remote.map((b) => `refs/remotes/${b.name}`),
      ]);
      const view = {
        hide: refViewRef.current.hide.filter((r) => names.has(r)),
        solo: refViewRef.current.solo.filter((r) => names.has(r)),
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

  const refreshStatus = useCallback(async () => {
    const path = repoRef.current;
    if (!path) return;
    try {
      const status = await api.git('status');
      if (repoRef.current === path) {
        setData((d) => (d && JSON.stringify(d.status) !== JSON.stringify(status) ? { ...d, status } : d));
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

  // Staging a file (or everything) while File View has unsaved edits to it:
  // save first, stage what is on disk, or cancel (false).
  const editorRef = useRef(null);
  const settleEditor = async (paths) => {
    const e = editorRef.current;
    if (!e?.dirty() || (paths && !paths.includes(e.path))) return true;
    const choice = await dialogs.choose({
      title: `Unsaved changes in ${e.path}`,
      message: "Do you want to save your changes before staging, or only stage what's already saved to the disk?",
      choices: [
        { label: 'Stage saved changes only', value: 'saved' },
        { label: 'Save and stage', value: 'save', primary: true },
      ],
    });
    if (choice === 'save') return e.save();
    return choice === 'saved';
  };

  // Showing or hiding branches by hand: Smart Branch Visibility stops.
  const pickRefs = (fn) => {
    if (refViewRef.current.smart) setSmartBranches(false);
    setRefView((v) => ({ ...fn(v), smart: false }));
  };

  // Switching tabs (or restoring them at startup) opens that repository.
  useEffect(() => {
    refViewRef.current = { hide: [], solo: [], ...load(`refView:${repoPath}`, {}) };
    logLimitRef.current = commitLoadingRef.current.initial;
    setRefViewState(refViewRef.current);
    repoRef.current = null;
    api.setRepo(null);
    setData(null);
    setSelection({ type: 'wip' });
    setDiff(null);
    setSearch('');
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
        setTabState((s) => ({
          ...s,
          tabs: s.tabs.map((t) => (t.path === repoPath ? { ...t, path: null, name: null } : t)),
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, refresh, toast, loadRecent]);

  useEffect(() => {
    if (!repoPath) return undefined;
    const off = window.octa.onRepoChanged(refresh);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => document.hasFocus() && refreshStatus(), 4000);
    return () => {
      off();
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, [repoPath, refresh, refreshStatus]);

  useEffect(() => {
    const text = search.trim();
    setHistoryHits(null);
    if (!searchOpen || !text || !repoPath) return undefined;
    const timer = setTimeout(() => {
      const { hide, solo } = refViewRef.current;
      api
        .git('searchCommits', text, { hide, solo })
        .then((list) => {
          if (repoRef.current === repoPath) setHistoryHits({ q: text, list });
        })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [search, searchOpen, repoPath]);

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
  }, []);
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

  // Smart Branch Visibility: solo the branches it picks whenever HEAD, the
  // branches or the current branch's pull request change. Turned off, it
  // drops the solo it made (in this repository when it is opened).
  const headBranch = data?.status.branch ?? null;
  const prBase =
    (headBranch &&
      hosting?.remotes?.flatMap((r) => r.pulls ?? []).find((p) => p.head?.ref === headBranch)?.base?.ref) ||
    null;
  const branchNames = data
    ? [...data.refs.local.map((b) => `${b.name}>${b.upstream ?? ''}`), ...data.refs.remote.map((b) => b.name)].join(
        '\n',
      )
    : '';
  useEffect(() => {
    if (!repoPath || !branchNames) return undefined;
    if (!smartBranches) {
      if (refViewRef.current.smart) setRefView(() => ({ hide: [], solo: [], smart: false }));
      return undefined;
    }
    if (!headBranch) return undefined;
    let stale = false;
    api
      .git('smartBranches', prBase)
      .then((list) => {
        const v = refViewRef.current;
        if (stale || repoRef.current !== repoPath || !list.length) return;
        if (v.smart && !v.hide.length && v.solo.length === list.length && list.every((r) => v.solo.includes(r))) return;
        setRefView(() => ({ hide: [], solo: list, smart: true }));
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [smartBranches, repoPath, headBranch, prBase, branchNames]); // eslint-disable-line react-hooks/exhaustive-deps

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
          if (githubRemotes) loadHosting();
        })
        .catch(() => {});
    }, autoFetch * 60000);
    return () => clearInterval(timer);
  }, [repoPath, autoFetch, refresh, githubRemotes, loadHosting, noteFetch]);
  useEffect(() => setFetchFailed({}), [repoPath]);

  // Credentials for private repos: git/ssh ask, we show a dialog.
  useEffect(
    () =>
      window.octa.onAskpass(async (id, prompt) => {
        const secret = /pass|token|secret|pin/i.test(prompt);
        const r = await dialogs.prompt({
          title: 'Authentication required',
          message: prompt,
          submitLabel: 'Continue',
          fields: [{ name: 'value', type: secret ? 'password' : 'text' }],
        });
        window.octa.askpassReply(id, r ? r.value : null);
      }),
    [dialogs.prompt], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // --- tabs ------------------------------------------------------------

  const activate = (id) => setTabState((s) => ({ ...s, active: id }));
  const addTab = () => {
    const t = newTab();
    setTabState((s) => ({ tabs: [...s.tabs, t], active: t.id }));
  };
  const closeTab = (id) => {
    const tab = tabs.find((t) => t.id === id);
    if (tab?.path) closedTabs.current = [...closedTabs.current.filter((p) => p !== tab.path), tab.path].slice(-20);
    if (tab?.path && !tabs.some((t) => t.id !== id && t.path === tab.path)) api.closeRepo(tab.path).catch(() => {});
    setTabState((s) => {
      const idx = s.tabs.findIndex((t) => t.id === id);
      let next = s.tabs.filter((t) => t.id !== id);
      if (!next.length) next = [newTab()];
      const active = s.active === id ? next[Math.max(0, idx - 1)].id : s.active;
      return { tabs: next, active };
    });
  };

  // "Close other tabs" / "Close tabs to the right".
  const closeTabs = (ids) => {
    const gone = tabs.filter((t) => ids.includes(t.id));
    for (const t of gone.filter((x) => x.path))
      closedTabs.current = [...closedTabs.current.filter((p) => p !== t.path), t.path].slice(-20);
    for (const t of gone)
      if (t.path && !tabs.some((x) => !ids.includes(x.id) && x.path === t.path)) api.closeRepo(t.path).catch(() => {});
    setTabState((s) => {
      let next = s.tabs.filter((t) => !ids.includes(t.id));
      if (!next.length) next = [newTab()];
      return { tabs: next, active: next.some((t) => t.id === s.active) ? s.active : next[next.length - 1].id };
    });
  };
  // "Rename tab": a repository alias, shown on the tab, the
  // dashboard and the repository picker.
  const renameTab = async (t) => {
    const r = await dialogs.prompt({
      title: 'Rename tab',
      message: t.path,
      submitLabel: 'Save alias',
      fields: [
        {
          name: 'alias',
          label: 'Repository alias',
          value: aliases[t.path] ?? '',
          placeholder: t.name,
          help: 'Leave empty to clear the alias.',
        },
      ],
    });
    if (!r) return;
    const alias = r.alias.trim();
    setAliases((m) => {
      const next = { ...m };
      if (alias && alias !== t.path.split('/').pop()) next[t.path] = alias;
      else delete next[t.path];
      return next;
    });
  };

  // Show a repository: switch to its tab if open, fill the current tab if it
  // is empty, otherwise open it in a new tab.
  const showRepo = (r) => {
    setTabState((s) => {
      const existing = s.tabs.find((t) => t.path === r.path);
      if (existing) return { ...s, active: existing.id };
      const current = s.tabs.find((t) => t.id === s.active);
      if (current && !current.path) {
        return { ...s, tabs: s.tabs.map((t) => (t.id === s.active ? { ...t, path: r.path, name: r.name } : t)) };
      }
      const t = { ...newTab(r.path), name: r.name };
      return { tabs: [...s.tabs, t], active: t.id };
    });
  };

  const withBusy = async (label, fn) => {
    setBusy(label);
    try {
      return await fn();
    } catch (e) {
      toast(e.message, 'error');
      return null;
    } finally {
      setBusy(null);
    }
  };

  const openPath = (dir) => withBusy('Opening…', async () => showRepo(await api.openRepo(dir)));
  // "Open all repos in new tabs": each in a tab of its own.
  const openInNewTab = (dirs) =>
    withBusy('Opening…', async () => {
      for (const dir of dirs) showRepo(await api.openRepo(dir));
    });
  const repoActions = {
    open: async () => {
      const dir = await api.pickDir('Open a Git repository');
      if (dir) openPath(dir);
    },
    clone: async () => {
      const r = await dialogs.custom(({ close }) => <CloneDialog close={close} />);
      if (r) withBusy(`Cloning ${r.url}…`, async () => showRepo(await api.cloneRepo(r.url, r.dest, r.opts)));
    },
    init: async () => {
      const r = await dialogs.custom(({ close }) => <InitDialog close={close} />);
      if (!r) return;
      withBusy(r.github ? `Creating ${r.name} on GitHub…` : 'Creating repository…', async () => {
        const out = await api.createRepo(r);
        if (out.path) showRepo(out);
        if (out.warning) toast(out.warning, 'error');
        else if (out.created) toast(`Created ${out.created.slug} on GitHub`);
      });
    },
  };

  // --- undo / redo ------------------------------------------------------

  const history = () => {
    if (!histories.current.has(repoPath)) histories.current.set(repoPath, { undo: [], redo: [] });
    return histories.current.get(repoPath);
  };
  const bumpHistory = () => setHistoryTick((n) => n + 1);
  const headNow = async () => {
    const s = await api.git('status');
    return { sha: s.oid, branch: s.branch };
  };

  // --- git actions -----------------------------------------------------

  const run = async (label, fn, success) => {
    setBusy(label);
    try {
      await fn();
      if (success) toast(success, 'success');
      return true;
    } catch (e) {
      if (!e.silent) toast(e.message, 'error');
      return false;
    } finally {
      setBusy(null);
      refresh();
    }
  };

  // Run an action and remember how to reverse it. `inverse(before, after)`
  // returns { undo, redo } (or null when the action can't be undone).
  const undoable = async (label, busyLabel, fn, success, inverse) => {
    const before = await headNow().catch(() => null);
    if (!(await run(busyLabel, fn, success))) return false;
    try {
      const after = await headNow();
      const inv = before && (await inverse(before, after));
      if (inv) {
        const h = history();
        h.undo = [...h.undo.slice(-49), { label, before, after, ...inv }];
        h.redo = [];
        bumpHistory();
      }
    } catch {
      // history is best-effort
    }
    return true;
  };

  // Check out, offering "stash, check out, reapply" when
  // local changes would be overwritten. `auto` (double-clicks) does it
  // without asking.
  const smartCheckout = async (target, doCheckout, auto = false) => {
    try {
      return await doCheckout();
    } catch (e) {
      // Offer to open the worktree that has the branch checked out.
      const wt = /already (?:checked out|used by worktree) at '([^']+)'/.exec(e.message)?.[1];
      if (wt) {
        setBusy(null);
        if (
          await dialogs.confirm({
            title: 'Branch is in another worktree',
            message: `${target} is checked out in the worktree at ${wt}. Open that worktree?`,
            confirmLabel: 'Open Worktree',
          })
        )
          openPath(wt);
        throw Object.assign(new Error('Checkout cancelled'), { silent: true });
      }
      if (!/would be overwritten by checkout/.test(e.message)) throw e;
      setBusy(null);
      const ok =
        auto ||
        (await dialogs.confirm({
          title: 'Local changes',
          message: `Your local changes would be overwritten by checking out ${target}.\n\nStash them, check out ${target}, then reapply them?`,
          confirmLabel: 'Stash & Checkout',
        }));
      if (!ok) throw Object.assign(new Error('Checkout cancelled'), { silent: true });
      setBusy(`Checking out ${target}…`);
      await api.git('stashPush', `Auto-stash before checking out ${target}`);
      try {
        await doCheckout();
      } catch (e2) {
        await api.git('stashPop', 'stash@{0}').catch(() => {});
        throw e2;
      }
      try {
        await api.git('stashPop', 'stash@{0}');
      } catch (e3) {
        throw new Error(
          `Checked out ${target}, but reapplying your changes caused conflicts. Resolve them; your changes are also kept in the stash.\n\n${e3.message}`,
          { cause: e3 },
        );
      }
      return undefined;
    }
  };

  const goTo = (head) =>
    smartCheckout(head.branch ?? short(head.sha), () =>
      head.branch ? api.git('checkout', head.branch) : api.git('checkoutDetached', head.sha),
    );

  const status = data?.status;
  const refs = data?.refs;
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
  const defaultRemote = () => {
    const names = refs?.remotes.map((r) => r.name) ?? [];
    return names.includes('origin') ? 'origin' : names[0];
  };

  const selectSha = (sha) => {
    setSelection({ type: 'commit', sha });
    setFocus({ sha, n: Date.now() });
    setDiff(null);
  };

  const cur = status?.branch ?? 'HEAD';

  // Every git action, built from the modules in src/actions on each render, so
  // they see this render's state. `act` is filled in place because the actions
  // call each other through it.
  const act = {};
  const ctx = {
    act,
    bumpHistory,
    cur,
    data,
    defaultRemote,
    dialogs,
    diff,
    editorRef,
    githubRemotes,
    goTo,
    headNow,
    history,
    hosting,
    loadHosting,
    noteFetch,
    openPath,
    pickRefs,
    pullMode,
    refresh,
    refs,
    repo,
    repoPath,
    run,
    selectSha,
    selection,
    setBusy,
    setCreatingPr,
    setDiff,
    setEditRequest,
    setEncoding,
    setFocus,
    setHosting,
    setInline,
    setPrefs,
    setRefView,
    setSelection,
    setSmartBranches,
    setWipBody,
    setWipMessage,
    settleEditor,
    smartCheckout,
    status,
    toast,
    undoable,
    wipBody,
    wipMessage,
  };
  for (const actions of ACTIONS) Object.assign(act, actions(ctx));

  // "<file> has been modified on X, but deleted on Y" prompt.
  const resolveDeleted = async (f) => {
    const into = status?.operationInto ?? 'the current branch';
    const from = status?.operationFrom ?? 'the incoming branch';
    const [modifiedOn, deletedOn] = f.kind === 'DU' ? [from, into] : [into, from];
    const choice = await dialogs.choose({
      title: 'Modified on one side, deleted on the other',
      message:
        f.kind === 'DD'
          ? `${f.path} was deleted on both sides.`
          : `${f.path} has been modified on ${modifiedOn}, but deleted on ${deletedOn}.`,
      choices: [
        ...(f.kind === 'DD' ? [] : [{ label: 'Keep Modified Version', value: 'keep', primary: true }]),
        { label: 'Delete The File', value: 'delete', danger: true },
      ],
    });
    if (choice === 'keep') run('Resolving…', () => api.git('resolveKeep', f.path), `Kept ${f.path}`);
    if (choice === 'delete') run('Resolving…', () => api.git('resolveDelete', f.path), `Deleted ${f.path}`);
  };
  const isDeleteConflict = (f) => /D/.test(f.kind ?? '');

  const openMergeTool = (path) =>
    run('Waiting for the merge tool…', () => api.git('mergetool', path), `Merge tool finished for ${path}`);

  const editConflict = async (path) => {
    const f = status?.conflicted.find((c) => c.path === path);
    if (f && isDeleteConflict(f)) return resolveDeleted(f);
    let parts;
    try {
      parts = await api.git('conflictParts', path);
    } catch (e) {
      toast(e.message, 'error');
      return undefined;
    }
    const labels = { a: status?.operationInto ?? 'current', b: status?.operationFrom ?? 'incoming' };
    if (parts.binary || parts.missing) {
      const side = await dialogs.choose({
        title: 'Resolve conflict',
        message: `${path} is ${parts.binary ? 'a binary file' : 'missing on one side'}, so it can't be merged line by line. Which version do you want?`,
        choices: [
          { label: `Take current (${labels.a})`, value: 'ours' },
          { label: `Take incoming (${labels.b})`, value: 'theirs' },
        ],
      });
      if (side === 'ours') act.resolveOurs(path);
      if (side === 'theirs') act.resolveTheirs(path);
      return undefined;
    }
    const segments = parseDiff3(parts.merged);
    if (!conflictCount(segments)) {
      return run(
        'Resolving…',
        async () => {
          await api.git('writeFile', path, parts.merged);
          await api.git('stage', [path]);
        },
        'Merge tool automatically resolved your conflict',
      );
    }
    const saved = await dialogs.custom(
      ({ close }) => (
        <ConflictEditor
          path={path}
          segments={segments}
          labels={labels}
          close={close}
          onExternal={() => openMergeTool(path)}
        />
      ),
      { full: true },
    );
    if (saved === 'resolved') toast(`Marked ${path} as resolved`, 'success');
    if (saved === 'markers') toast(`Saved ${path} with conflict markers; it is still conflicted`);
    if (saved) refresh();
    return undefined;
  };

  // --- keyboard ----------------------------------------------------------

  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      const blocked = document.querySelector('.modal, .context-menu, .picker, .palette-backdrop');
      const overlay = blocked || document.querySelector('.prefs');
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const keys = keysRef.current;
      const take = (fn) => {
        e.preventDefault();
        fn();
      };
      if (e.key === 'Escape' && !overlay) {
        if (searchOpen) {
          setSearchOpen(false);
          setSearch('');
        } else setDiff(null);
      } else if (mod && e.shiftKey && k === 'p' && !blocked) take(() => paletteRef.current());
      else if (mod && e.shiftKey && k === 'o' && !blocked) take(() => paletteRef.current('repo'));
      else if (mod && e.shiftKey && k === 'h' && !blocked && repoRef.current) take(() => paletteRef.current('history'));
      else if (mod && e.key === ',' && !blocked) take(keys.prefs);
      else if (mod && e.key === '/' && !blocked) take(keys.shortcutsSheet);
      else if (mod && e.shiftKey && k === 't') take(keys.reopenTab);
      else if (mod && e.shiftKey && k === 'a' && !blocked) take(keys.tabsList);
      // Ctrl+Alt+1…9: the favorite repositories, in order.
      else if (mod && e.altKey && /^Digit[1-9]$/.test(e.code) && !blocked)
        take(() => keys.openFavorite(Number(e.code.slice(5)) - 1));
      else if (mod && k === 't' && !e.shiftKey) take(addTab);
      else if (mod && k === 'w' && !e.shiftKey && !blocked) take(keys.closeTab);
      else if (mod && k === 'f' && !e.altKey && repoRef.current && !overlay) {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchRef.current?.focus(), 0);
      } else if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        setZoomState((z) => Math.min(2, Math.round((z + 0.1) * 10) / 10));
      } else if (mod && e.key === '-') {
        e.preventDefault();
        setZoomState((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10));
      } else if (mod && e.key === '0') {
        e.preventDefault();
        setZoomState(1);
      } else if (!repoRef.current || overlay) {
        // The rest act on the open repository.
      } else if (mod && k === 'j' && !e.shiftKey) take(keys.toggleLeft);
      else if (mod && k === 'k' && !e.shiftKey) take(keys.toggleDetails);
      else if (mod && k === 'l' && !e.shiftKey) take(actRef.current.fetch);
      else if (mod && k === 'd' && !e.shiftKey && !typing) take(keys.diffTool);
      else if (mod && e.shiftKey && k === 's') take(() => actRef.current.stageAll());
      else if (mod && e.shiftKey && k === 'u') take(() => actRef.current.unstageAll());
      else if (mod && e.shiftKey && k === 'm') take(() => keys.wipEvent('octa:focus-commit'));
      else if (mod && k === 'b' && !e.shiftKey && !typing) take(() => actRef.current.createBranch());
      else if (mod && k === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) actRef.current.redo();
        else actRef.current.undo();
      } else if (mod && k === 'y' && !typing) take(actRef.current.redo);
      else if (mod && !e.altKey && !typing && e.key === 'Home') take(() => keys.edgeGraph(-1));
      else if (mod && !e.altKey && !typing && e.key === 'End') take(() => keys.edgeGraph(1));
      // Shift: along the commit's own line (its parent / its child).
      else if (!mod && !e.altKey && !typing && e.shiftKey && (e.key === 'ArrowDown' || k === 'j'))
        take(() => keys.stepTopo(1));
      else if (!mod && !e.altKey && !typing && e.shiftKey && (e.key === 'ArrowUp' || k === 'k'))
        take(() => keys.stepTopo(-1));
      else if (!mod && !e.altKey && !typing && (e.key === 'ArrowDown' || e.key === 'j')) take(() => keys.stepGraph(1));
      else if (!mod && !e.altKey && !typing && (e.key === 'ArrowUp' || e.key === 'k')) take(() => keys.stepGraph(-1));
      // S / U: stage or unstage the file that's open.
      else if (!mod && !e.altKey && !e.shiftKey && !typing && (k === 's' || k === 'u')) keys.stageKey(k, e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen, setZoomState]);

  // --- selection, menus, pickers ----------------------------------------

  // Graph clicks: Ctrl/Cmd+click adds or removes a commit, Shift+click
  // selects a range, a plain click selects one commit (or the WIP row).
  const selectFromGraph = (s, e) => {
    setDiff(null);
    if (s.type !== 'commit' || !data || !(e?.ctrlKey || e?.metaKey || e?.shiftKey)) {
      anchorRef.current = s.sha ?? null;
      setSelection(s);
      return;
    }
    const order = new Map(data.log.map((c, i) => [c.sha, i]));
    const current = selection.type === 'commit' ? [selection.sha] : selection.type === 'commits' ? selection.shas : [];
    let shas;
    if (e.shiftKey && order.has(anchorRef.current)) {
      const [a, b] = [order.get(anchorRef.current), order.get(s.sha)].sort((x, y) => x - y);
      shas = data.log.slice(a, b + 1).map((c) => c.sha);
    } else {
      shas = current.includes(s.sha) ? current.filter((x) => x !== s.sha) : [...current, s.sha];
      anchorRef.current = s.sha;
    }
    shas = shas.filter((x) => order.has(x)).sort((x, y) => order.get(x) - order.get(y));
    setSelection(
      shas.length > 1 ? { type: 'commits', shas } : shas.length ? { type: 'commit', sha: shas[0] } : { type: 'wip' },
    );
  };

  // Lazy loading: scrolling to the last loaded commit fetches the next batch.
  const loadMoreCommits = async () => {
    const c = commitLoadingRef.current;
    if (!c.lazy || c.showAll || loadingMoreRef.current || !data || data.graphLog.length < logLimitRef.current) return;
    loadingMoreRef.current = true;
    logLimitRef.current += c.initial;
    try {
      await refresh();
    } finally {
      loadingMoreRef.current = false;
    }
  };

  const openMenu = (e, items) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  const menuBelow = (e, items) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4, items });
  };

  const resetItem = (sha) => ({
    label: `Reset ${cur} to this commit`,
    submenu: [
      { label: 'Soft - keep all changes', onClick: () => act.reset(sha, 'soft') },
      { label: 'Mixed - keep working copy but reset index', onClick: () => act.reset(sha, 'mixed') },
      { label: 'Hard - discard all changes', onClick: () => act.reset(sha, 'hard'), danger: true },
    ],
  });
  // The commit part of the context menus, shared by rows and branch labels.
  const commitItems = (c, { withCheckout = true } = {}) => {
    const isHead = c.sha === status?.oid;
    return [
      ...(withCheckout
        ? [{ label: 'Checkout this commit', onClick: () => act.checkoutCommit(c.sha), disabled: isHead }, '-']
        : []),
      { label: 'Create branch here', onClick: () => act.createBranch(c.sha) },
      { label: 'Create worktree from this commit', onClick: () => act.createWorktree(undefined, c.sha) },
      { label: 'Create tag here', onClick: () => act.createTag(c.sha) },
      { label: 'Create annotated tag here', onClick: () => act.createTag(c.sha, true) },
      '-',
      { label: 'Cherry pick commit', onClick: () => act.cherryPick(c), disabled: isHead },
      ...(status?.branch && !status.operation && !isHead
        ? [{ label: `Rebase ${cur} onto this commit`, onClick: () => act.rebase(c.sha, status.branch, short(c.sha)) }]
        : []),
      resetItem(c.sha),
      ...(rewordable.has(c.sha) ? [{ label: 'Edit commit message', onClick: () => act.editMessage(c.sha) }] : []),
      ...(regroupable([c]) ? [{ label: 'Regroup commit with AI', onClick: () => act.regroup([c]) }] : []),
      { label: 'Revert commit', onClick: () => act.revert(c) },
      ...(rebaseChildren(c.sha)
        ? [
            {
              label: `Interactive Rebase ${rebaseChildren(c.sha)} children of ${short(c.sha)}`,
              onClick: () => act.interactiveRebase(c.sha, short(c.sha)),
            },
          ]
        : []),
    ];
  };
  const commitOf = (sha) => data?.log.find((c) => c.sha === sha) ?? { sha, parents: [], subject: short(sha) };
  const refOf = (name, remote) => (remote ? `refs/remotes/${name}` : `refs/heads/${name}`);
  const viewItems = (ref, current) => {
    const hidden = refView.hide.includes(ref);
    const soloed = refView.solo.includes(ref);
    return [
      { label: hidden ? 'Show in graph' : 'Hide', onClick: () => act.toggleHide(ref), disabled: current && !hidden },
      { label: soloed ? 'Stop soloing' : 'Solo', onClick: () => act.toggleSolo(ref) },
      { label: refView.pinned === ref ? 'Unpin from Left' : 'Pin to Left', onClick: () => act.togglePin(ref) },
      ...(refView.hide.length || refView.solo.length ? [{ label: 'Show all branches', onClick: act.showAllRefs }] : []),
    ];
  };
  // Which Gitflow branch type (and name) a local branch is, if any.
  const flowOf = (name) => {
    const gf = data?.gitflow;
    if (!gf?.initialized) return null;
    const kind = ['feature', 'release', 'hotfix', 'support'].find(
      (k) => name.startsWith(gf.prefix[k]) && name.length > gf.prefix[k].length,
    );
    return kind ? { kind, label: name.slice(gf.prefix[kind].length) } : null;
  };
  const branchItems = (name, sha, { current, remote }) => [
    ...(!remote && flowOf(name) && flowOf(name).kind !== 'support'
      ? [
          {
            label: `Gitflow: Finish ${flowOf(name).kind} ${flowOf(name).label}`,
            onClick: () => act.gitflowFinish(flowOf(name).kind, flowOf(name).label),
          },
          '-',
        ]
      : []),
    ...(current
      ? [
          { label: 'Pull (fast-forward if possible)', onClick: () => act.pull('ff') },
          { label: 'Push', onClick: act.push },
          { label: 'Set Upstream', onClick: () => act.setUpstream(name) },
        ]
      : [
          { label: `Rebase ${cur} onto ${name}`, onClick: () => act.rebase(name), disabled: !status?.branch },
          ...(status?.branch && rebasable(status.oid, sha)
            ? [{ label: `Interactive Rebase ${cur} onto ${name}`, onClick: () => act.interactiveRebase(sha, name) }]
            : []),
          { label: `Fast-forward ${cur} to ${name}`, onClick: () => act.fastForward(name), disabled: !status?.branch },
          { label: `Merge ${name} into ${cur}`, onClick: () => act.merge(name) },
          '-',
          { label: `Checkout ${name}`, onClick: () => (remote ? act.checkoutRemote(remote) : act.checkout(name)) },
        ]),
    ...(!remote && !current
      ? [{ label: `Create worktree from ${name}`, onClick: () => act.createWorktree(name) }]
      : []),
    ...(!remote && hosting?.remotes.length
      ? [{ label: `Start a pull request from ${name}`, onClick: () => act.createPullRequest(name) }]
      : []),
    ...(!remote && refs?.remotes.length
      ? [
          {
            label: `Push ${name} to`,
            submenu: refs.remotes.map((r) => ({ label: r.name, onClick: () => act.pushTo(r.name, name) })),
          },
        ]
      : []),
    '-',
    ...commitItems(commitOf(sha), { withCheckout: false }),
    '-',
    ...(remote
      ? [{ label: `Delete ${name}`, onClick: () => act.deleteRemoteBranch(remote), danger: true }]
      : [
          { label: `Rename ${name}`, onClick: () => act.renameBranch(name) },
          { label: `Delete ${name}`, onClick: () => act.deleteBranch(name), disabled: current, danger: true },
          ...(() => {
            const b = refs?.local.find((l) => l.name === name);
            const rb = b?.upstream && refs.remote.find((r) => r.name === b.upstream);
            return rb
              ? [
                  {
                    label: `Delete ${name} and ${rb.name}`,
                    onClick: () => act.deleteBranchAndRemote(b, rb),
                    disabled: current,
                    danger: true,
                  },
                ]
              : [];
          })(),
        ]),
    '-',
    ...viewItems(refOf(name, !!remote), current),
    '-',
    { label: 'Copy branch name', onClick: () => act.copy(name) },
    { label: 'Copy commit sha', onClick: () => act.copy(sha) },
  ];

  // The drop menu: merge the dragged ref
  // into the target branch, rebase the dragged branch onto the target, push
  // it to the target's remote branch, reset the checked-out branch there, and
  // start a pull request between them. `base` is their merge base.
  const refDropItems = (from, to, base) => {
    const nameOf = (r) => r.local?.name ?? r.remotes[0]?.name ?? r.name;
    const src = nameOf(from);
    const dst = nameOf(to);
    const groups = [];
    if (to.local && base !== from.sha) {
      const into = to.local.name;
      groups.push([
        ...(base === to.sha
          ? [{ label: `Fast-forward ${into} to ${src}`, onClick: () => act.fastForwardBranch(into, src) }]
          : []),
        { label: `Merge ${src} into ${into}`, onClick: () => act.merge(src, into) },
      ]);
    }
    if (from.local) {
      const b = from.local.name;
      const all = rebasable(from.sha, to.sha);
      const sel = from.local.current && rebaseSelection(from.sha, to.sha);
      groups.push(
        sel
          ? [
              // Several commits selected in the graph: move just those, or all.
              {
                label: `Rebase onto ${dst}`,
                submenu: [
                  {
                    label: `${sel.moved.length} selected commits`,
                    onClick: () => act.rebaseSelected(dst, sel.oldParent, sel.moved.length),
                  },
                  { label: `All of ${b}`, onClick: () => act.rebase(dst, b) },
                ],
              },
              {
                label: `Interactive Rebase onto ${dst}`,
                submenu: [
                  {
                    label: `${sel.moved.length} selected commits`,
                    onClick: () => act.interactiveRebase(sel.oldParent, dst, b, to.sha),
                  },
                  ...(all ? [{ label: `All of ${b}`, onClick: () => act.interactiveRebase(to.sha, dst, b) }] : []),
                ],
              },
            ]
          : [
              { label: `Rebase ${b} onto ${dst}`, onClick: () => act.rebase(dst, b) },
              ...(all
                ? [
                    {
                      label: `Interactive Rebase ${b} onto ${dst}`,
                      onClick: () => act.interactiveRebase(to.sha, dst, b),
                    },
                  ]
                : []),
            ],
      );
    }
    groups.push([
      ...(from.local
        ? to.remotes.map((r) => ({
            label: `Push ${from.local.name} to ${r.name}`,
            onClick: () => act.pushTo(r.remote, from.local.name, r.branch),
          }))
        : []),
      ...(from.local?.current ? [resetItem(to.sha)] : []),
    ]);
    // A pull request needs both ends on a GitHub remote; a local branch with
    // no remote branch yet is pushed first.
    const hosted = (r) => hosting?.remotes.some((h) => h.remote === r.remote);
    const up = from.local?.upstream && refs?.remote.find((r) => r.name === from.local.upstream);
    const head = from.remotes.find(hosted) ?? (up && hosted(up) ? up : null);
    groups.push(
      to.remotes
        .filter(hosted)
        .filter((r) => !head || r.name !== head.name)
        .map((r) =>
          head
            ? {
                label: `Start a pull request to ${r.name} from ${head.name}`,
                onClick: () => act.createPullRequest(head.branch, head, r),
              }
            : from.local && {
                label: `Push ${from.local.name} and start a pull request to ${r.name}`,
                onClick: async () => {
                  if (await act.pushTo(r.remote, from.local.name))
                    act.createPullRequest(from.local.name, { remote: r.remote, branch: from.local.name }, r);
                },
              },
        )
        .filter(Boolean),
    );
    return groups.filter((g) => g.length).flatMap((g, i) => (i ? ['-', ...g] : g));
  };

  // --- command palette (fuzzy finder) -----------------------------------

  const showWip = () => {
    setSelection({ type: 'wip' });
    setDiff(null);
  };
  // The WIP panel owns the message box, so it's driven through events.
  const wipEvent = (name) => {
    showWip();
    setTimeout(() => window.dispatchEvent(new Event(name)), 50);
  };
  const reopenTab = () => {
    const p = closedTabs.current.pop();
    if (p) openPath(p);
  };
  const shortcutsSheet = () =>
    dialogs.custom(
      ({ close }) => (
        <div className="modal-body shortcuts">
          <h3>Keyboard shortcuts</h3>
          <table>
            <tbody>
              {SHORTCUTS.map(([k, label]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{label}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="dialog-actions">
            <button onClick={() => close(null)}>Close</button>
          </div>
        </div>
      ),
      { wide: true },
    );

  const fileList = async (prefix, placeholder, open) => {
    const files = await api.git('trackedFiles');
    return {
      prefix,
      placeholder,
      items: files.map((f) => ({
        id: f,
        label: f.split('/').pop(),
        detail: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '',
        keywords: f,
        run: () => open(f),
      })),
    };
  };
  const openFileMode = (path, initialMode) => {
    if (!status?.oid) return;
    setSelection({ type: 'commit', sha: status.oid });
    setDiff({ kind: 'commit', sha: status.oid, path, status: 'M', initialMode });
  };

  // The tabs list (Ctrl+Shift+A): open tabs, then recently closed.
  const tabsList = () => ({
    prefix: 'Tabs',
    placeholder: 'Search Tabs',
    items: [
      ...tabs.map((t) => ({
        id: t.id,
        label: t.path ? aliasOf(t.path) : 'New tab',
        detail: t.id === activeTab.id ? 'Open Tabs · current' : 'Open Tabs',
        keywords: t.path ?? 'new tab',
        run: () => activate(t.id),
      })),
      ...[...closedTabs.current]
        .reverse()
        .filter((p) => !tabs.some((t) => t.path === p))
        .map((p) => ({
          id: `closed:${p}`,
          label: aliasOf(p),
          detail: 'Closed Recently',
          keywords: p,
          run: () => {
            closedTabs.current = closedTabs.current.filter((x) => x !== p);
            openPath(p);
          },
        })),
    ],
  });

  const paletteRoot = (start) => {
    const C = (label, run, extra = {}) => ({ label, run, ...extra });
    const repoOpen = {
      prefix: 'Open Repo',
      placeholder: 'Search for a repository to open',
      items: [
        ...recent.map((p) => ({ id: p, label: p.split('/').pop(), detail: p, keywords: p, run: () => openPath(p) })),
        C('Browse for a repository…', repoActions.open),
      ],
    };
    const themes = {
      prefix: 'Theme',
      placeholder: 'Search for a theme to switch to',
      items: [
        ['dark', 'Dark'],
        ['light', 'Light'],
        ['system', 'Follow system'],
      ].map(([v, label]) => ({ label: `${theme === v ? '✓ ' : ''}${label}`, keywords: label, run: () => setTheme(v) })),
    };
    const items = [
      C('Open Repo', null, { list: async () => repoOpen, keys: 'Ctrl+Shift+O' }),
      C('Clone Repository', repoActions.clone),
      C('Create Repository', repoActions.init),
      C('New Tab', addTab, { keys: 'Ctrl+T' }),
      C('Tabs List', () => setPalette(tabsList()), { keys: 'Ctrl+Shift+A', keywords: 'search tabs' }),
      C('Close Tab', () => closeTab(activeTab.id), { keys: 'Ctrl+W' }),
      ...(closedTabs.current.length ? [C('Reopen Closed Tab', reopenTab, { keys: 'Ctrl+Shift+T' })] : []),
      C('Preferences', () => setPrefs('general'), { keys: 'Ctrl+,', keywords: 'settings options' }),
      C('AI Preferences', () => setPrefs('ai'), { keywords: 'api key openai anthropic claude gemini ollama' }),
      C('Switch Theme', null, { list: async () => themes, keywords: 'dark light' }),
      C(
        'Toggle Syntax Highlighting',
        () => setEditor((e) => ({ ...e, syntaxHighlighting: e.syntaxHighlighting === false })),
        { keywords: 'colors code language' },
      ),
      C('Keyboard Shortcuts', shortcutsSheet, { keys: 'Ctrl+/' }),
      C('Toggle Left Panel', () => setSidebarCollapsed((v) => !v), { keys: 'Ctrl+J' }),
      C('Zoom In', () => setZoom(zoom + 0.1), { keys: 'Ctrl+=' }),
      C('Zoom Out', () => setZoom(zoom - 0.1), { keys: 'Ctrl+-' }),
      C('Reset Zoom', () => setZoom(1), { keys: 'Ctrl+0' }),
    ];
    if (repoPath && data) {
      const branches = (title, prefix, run) => ({
        prefix,
        placeholder: title,
        items: [
          ...refs.local
            .filter((b) => !b.current)
            .map((b) => ({ id: `l:${b.name}`, label: b.name, detail: 'local', run: () => run(b.name, b) })),
          ...refs.remote
            .filter((b) => !b.name.endsWith('/HEAD'))
            .map((b) => ({ id: `r:${b.name}`, label: b.name, detail: 'remote', run: () => run(b.name, b, true) })),
        ],
      });
      items.push(
        C('Fetch', act.fetch, { keys: 'Ctrl+L' }),
        C('Pull', () => act.pull()),
        C('Push', act.push),
        C('Create Branch', () => act.createBranch(), { keys: 'Ctrl+B' }),
        C('Checkout', null, {
          list: async () =>
            branches('Search for a branch to check out', 'Checkout', (n, b, remote) =>
              remote ? act.checkoutRemote({ name: n, branch: n.slice(n.indexOf('/') + 1) }) : act.checkout(n),
            ),
          keywords: 'switch branch',
        }),
        C('Merge into current branch', null, {
          list: async () => branches('Search for a branch to merge', 'Merge', (n) => act.merge(n)),
        }),
        C('Stash Changes', act.stash),
        C('Pop Stash', act.pop),
        C('Stage All Changes', () => act.stageAll(), { keys: 'Ctrl+Shift+S' }),
        C('Unstage All Changes', () => act.unstageAll(), { keys: 'Ctrl+Shift+U' }),
        C('Discard All Changes', act.discardAll),
        C('View Working Directory Changes', showWip, { keywords: 'wip' }),
        C('Focus Commit Message', () => wipEvent('octa:focus-commit'), { keys: 'Ctrl+Shift+M' }),
        C('Generate Commit Message with AI', () => wipEvent('octa:ai-commit'), {
          keywords: 'chatgpt openai claude anthropic ai',
        }),
        C(
          'Search Commits',
          () => {
            setSearchOpen(true);
            setTimeout(() => searchRef.current?.focus(), 0);
          },
          { keys: 'Ctrl+F' },
        ),
        C('Undo', act.undo, { keys: 'Ctrl+Z' }),
        C('Redo', act.redo, { keys: 'Ctrl+Y' }),
        C('History', null, {
          list: () => fileList('History', 'Search for a file to view its history', (f) => openFileMode(f, 'history')),
          keys: 'Ctrl+Shift+H',
          keywords: 'file log',
        }),
        C('Blame', null, {
          list: () =>
            fileList('Blame', 'Search for a file to view who changed each line', (f) => openFileMode(f, 'blame')),
        }),
        C('Open File', null, {
          list: () => fileList('Open File', 'Search for a file to open', (f) => act.openFile(f)),
        }),
        C('Edit File', null, {
          list: () => fileList('Edit File', 'Search for a file to edit', (f) => act.editFile(f)),
        }),
        C('Create File', () => act.createFile(), { keywords: 'create new file' }),
        C('Delete File', null, {
          list: () => fileList('Delete File', 'Search for a file to delete', (f) => act.deleteFile(f)),
        }),
        C('Create Tag', () => act.createTag()),
        C('Create Annotated Tag', () => act.createTag(undefined, true)),
        C('Add Submodule', act.addSubmodule),
        C('Add Worktree', () => act.createWorktree()),
        C('Open in File Manager', () => act.showInFolder(), { keywords: 'folder explorer finder' }),
        C(refView.hideTags ? 'Show All Tags' : 'Hide All Tags', act.toggleHideTags),
        C(refView.hideStashes ? 'Show All Stashes' : 'Hide All Stashes', act.toggleHideStashes),
        C('Toggle Commit Details Panel', () => setDetailsHidden((v) => !v), { keys: 'Ctrl+K' }),
        C('Open in Terminal', act.terminal),
        C('Add Remote', act.addRemote),
        C('Configure Commit Signing', act.signing, { keywords: 'gpg ssh' }),
        C(data.gitflow?.initialized ? 'Gitflow Settings' : 'Initialize Gitflow', act.gitflowInit),
      );
    }
    const root = { placeholder: 'Search for commands and actions (e.g., Open Repo)', items };
    if (start === 'repo') return { ...repoOpen, items: repoOpen.items };
    return root;
  };
  const openPalette = async (start) => {
    if (start === 'history') {
      if (!repoPath || !data) return;
      try {
        setPalette(
          await fileList('History', 'Search for a file to view its history', (f) => openFileMode(f, 'history')),
        );
      } catch (e) {
        toast(e.message, 'error');
      }
      return;
    }
    setPalette(paletteRoot(start));
  };
  const paletteRef = useRef(openPalette);
  paletteRef.current = openPalette;

  // Up/Down (or J/K) in the graph.
  const stepGraph = (delta) => {
    if (!data || diff) return;
    const rows = [...(wipCounts ? ['wip'] : []), ...data.log.map((c) => c.sha)];
    const cur = selection.type === 'wip' ? 'wip' : selection.type === 'commit' ? selection.sha : null;
    const next = rows[Math.max(0, Math.min(rows.length - 1, (cur ? rows.indexOf(cur) : -1) + delta))];
    if (!next || next === cur) return;
    if (next === 'wip') showWip();
    else selectSha(next);
  };
  // Shift+Up/Down: the selected commit's child / first parent.
  const stepTopo = (delta) => {
    if (!data || diff || selection.type !== 'commit') return;
    const c = data.log.find((x) => x.sha === selection.sha);
    if (!c) return;
    const next =
      delta > 0
        ? c.parents[0]
        : (data.log.find((x) => x.parents[0] === c.sha)?.sha ?? data.log.find((x) => x.parents.includes(c.sha))?.sha);
    if (next && data.log.some((x) => x.sha === next)) selectSha(next);
    else if (delta < 0 && wipCounts && c.sha === status?.oid) showWip();
  };
  // Ctrl+Home / Ctrl+End: the first / last row of the graph.
  const edgeGraph = (dir) => {
    if (!data || diff) return;
    if (dir < 0 && wipCounts) {
      showWip();
      return;
    }
    const c = dir < 0 ? data.log[0] : data.log[data.log.length - 1];
    if (c) selectSha(c.sha);
  };
  const keysRef = useRef({});
  keysRef.current = {
    stepGraph,
    stepTopo,
    edgeGraph,
    reopenTab,
    shortcutsSheet,
    closeTab: () => closeTab(activeTab.id),
    wipEvent,
    toggleLeft: () => setSidebarCollapsed((v) => !v),
    prefs: () => setPrefs((p) => p ?? 'general'),
    toggleDetails: () => setDetailsHidden((v) => !v),
    tabsList: () => setPalette(tabsList()),
    openFavorite: (i) => {
      if (favorites[i]) openPath(favorites[i]);
    },
    stageKey: (k, e) => {
      if (diff?.kind !== 'wip') return;
      e.preventDefault();
      if (k === 's' && diff.mode !== 'staged') act.stage([diff.path]);
      if (k === 'u' && diff.mode === 'staged') act.unstage([diff.path]);
    },
    // Ctrl+D: the open diff, else nothing.
    diffTool: () => {
      if (diff?.kind === 'wip' && diff.mode !== 'untracked') act.difftool(diff.path, diff.mode);
      else if (diff?.kind === 'commit' && diff.sha) act.difftool(diff.path, diff.sha);
      else toast('Open a changed file first, then press Ctrl+D to see it in the external diff tool');
    },
  };

  // The application menu (File, Edit, View, Help) sends commands here.
  const menuRef = useRef({});
  menuRef.current = {
    newTab: addTab,
    closeTab: keysRef.current.closeTab,
    reopenTab,
    tabsList: keysRef.current.tabsList,
    clone: repoActions.clone,
    init: repoActions.init,
    open: repoActions.open,
    repoList: () => paletteRef.current('repo'),
    editor: act.openRepoInEditor,
    terminal: act.terminal,
    fileManager: () => act.showInFolder(),
    preferences: keysRef.current.prefs,
    palette: () => paletteRef.current(),
    shortcuts: shortcutsSheet,
    // In a text box these edit the text; elsewhere they undo Git actions.
    undo: () =>
      /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)
        ? document.execCommand('undo')
        : repoRef.current && act.undo(),
    redo: () =>
      /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)
        ? document.execCommand('redo')
        : repoRef.current && act.redo(),
    zoomIn: () => setZoom(zoom + 0.1),
    zoomOut: () => setZoom(zoom - 0.1),
    zoomReset: () => setZoom(1),
    nextTab: () => activate(tabs[(tabs.indexOf(activeTab) + 1) % tabs.length].id),
    previousTab: () => activate(tabs[(tabs.indexOf(activeTab) - 1 + tabs.length) % tabs.length].id),
    toggleLeft: keysRef.current.toggleLeft,
    toggleDetails: keysRef.current.toggleDetails,
    tab: (i) => {
      if (tabs[i]) activate(tabs[i].id);
    },
    favorite: keysRef.current.openFavorite,
  };
  // "tab:2", "favorite:0": a command with an index.
  useEffect(
    () =>
      window.octa.onMenu((cmd) => {
        const [name, n] = cmd.split(':');
        if (/^(editor|terminal|fileManager|toggleLeft|toggleDetails)$/.test(name) && !repoRef.current) return;
        const fn = menuRef.current[name];
        if (fn) {
          if (n === undefined) fn();
          else fn(Number(n));
        }
      }),
    [],
  );
  useEffect(() => {
    window.octa.menuState({
      repo: !!repoPath,
      left: !sidebarCollapsed,
      details: !detailsHidden,
      reopen: closedTabs.current.length > 0,
      favorites: favorites.map((p) => ({ path: p, name: aliasOf(p) })),
    });
  }, [repoPath, sidebarCollapsed, detailsHidden, favorites, tabs, aliases]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleGravatar = async (on) => {
    if (!on) {
      setGravatar(false);
      return;
    }
    const ok = await dialogs.confirm({
      title: 'Show Gravatar profile pictures',
      message:
        "To show authors' Gravatar pictures, Git Octa sends a SHA-256 hash of each commit author's email address to gravatar.com. Turn this on?",
      confirmLabel: 'Turn on',
    });
    if (ok) setGravatar(true);
  };
  const ui = {
    theme,
    setTheme,
    columns,
    setColumns,
    smartBranches,
    setSmartBranches,
    graphHover,
    setGraphHover: (patch) => setGraphHover((g) => ({ ...g, ...patch })),
    gravatar,
    toggleGravatar,
    githubAvatars,
    setGithubAvatars,
    sidebarCollapsed,
    setSidebarCollapsed,
    initialsOnly,
    setInitialsOnly,
    toastPosition,
    setToastPosition,
    logo,
    setLogo,
    desktopNotifications,
    setDesktopNotifications,
    toolbarLabels,
    setToolbarLabels,
    spellcheck,
    setSpellcheck,
    dateFormats,
    setDateFormats: (patch) => setDateFormats((d) => ({ ...d, ...patch })),
    autoFetch,
    setAutoFetch,
    conflictDetection,
    setConflictDetection,
    pushAfterCommit,
    setPushAfterCommit,
    commitLoading,
    setCommitLoading: (patch) => {
      const next = { ...commitLoadingRef.current, ...patch };
      commitLoadingRef.current = next;
      logLimitRef.current = next.initial;
      setCommitLoading(next);
      refresh();
    },
    pullMode,
    setPullMode,
    diffView,
    setDiffView,
    diffWrap,
    setDiffWrap,
    editor,
    setEditor,
    rememberTabs,
    setRememberTabs,
    zoom,
    setZoom,
  };

  const menus = {
    commit: (e, c) =>
      selection.type === 'commits' && selection.shas.includes(c.sha)
        ? menus.commits(e, selectedCommits)
        : openMenu(e, [
            ...commitItems(c),
            '-',
            { label: 'Copy commit sha', onClick: () => act.copy(c.sha) },
            { label: 'Create patch from commit', onClick: () => act.createPatch(c) },
          ]),
    commits: (e, list) =>
      openMenu(e, [
        { label: `${list.length} selected commits`, disabled: true },
        '-',
        { label: `Cherry pick ${list.length} commits`, onClick: () => act.cherryPickMany(list) },
        { label: `Revert ${list.length} commits`, onClick: () => act.revertMany(list) },
        { label: `Squash ${list.length} commits`, onClick: () => act.rebaseSelection(list, 'squash') },
        { label: `Drop ${list.length} commits`, onClick: () => act.rebaseSelection(list, 'drop'), danger: true },
        { label: `Move ${list.length} commits up`, onClick: () => act.moveCommits(list, 'up') },
        { label: `Move ${list.length} commits down`, onClick: () => act.moveCommits(list, 'down') },
        ...(regroupable(list)
          ? [{ label: `Regroup ${list.length} commits with AI`, onClick: () => act.regroup(list) }]
          : []),
        '-',
        { label: 'Create patch from commits', onClick: () => act.createPatches(list) },
        { label: 'Copy commit shas', onClick: () => act.copy(list.map((c) => c.sha).join('\n')) },
      ]),
    local: (e, b) => openMenu(e, branchItems(b.name, b.sha, { current: b.current })),
    remoteBranch: (e, b) => openMenu(e, branchItems(b.name, b.sha, { remote: b })),
    remote: (e, r) =>
      openMenu(e, [
        { label: `Fetch ${r.name}`, onClick: () => act.fetchRemote(r.name) },
        { label: `Edit ${r.name}`, onClick: () => act.editRemote(r) },
        { label: 'Copy remote url', onClick: () => act.copy(r.url) },
        '-',
        { label: `Remove ${r.name}`, onClick: () => act.removeRemote(r.name), danger: true },
      ]),
    // The tag menu.
    tag: (e, t) => {
      const remotes = refs?.remotes.map((r) => r.name) ?? [];
      openMenu(e, [
        {
          label: `Checkout the commit at ${t.name}`,
          onClick: () => act.checkoutTag(t),
          disabled: t.sha === status?.oid && !status?.branch,
        },
        { label: 'Create branch here', onClick: () => act.createBranch(t.sha) },
        ...(t.annotated ? [] : [{ label: `Annotate ${t.name}`, onClick: () => act.annotateTag(t) }]),
        '-',
        remotes.length > 1
          ? {
              label: 'Push tag to remote',
              submenu: [
                ...remotes.map((r) => ({ label: r, onClick: () => act.pushTagTo(t.name, r) })),
                '-',
                { label: 'All remotes', onClick: () => act.pushTagAll(t.name) },
              ],
            }
          : {
              label: `Push ${t.name} to ${remotes[0] ?? 'remote'}`,
              onClick: () => act.pushTagTo(t.name, remotes[0]),
              disabled: !remotes.length,
            },
        '-',
        { label: `Delete ${t.name} locally`, onClick: () => act.deleteTag(t.name), danger: true },
        ...(remotes.length
          ? [
              {
                label: 'Delete tag from remote',
                submenu: [
                  ...remotes.map((r) => ({
                    label: `Delete ${t.name} from ${r}`,
                    onClick: () => act.deleteRemoteTag(t.name, r),
                    danger: true,
                  })),
                  ...(remotes.length > 1
                    ? [
                        '-',
                        {
                          label: `Delete ${t.name} from all remotes`,
                          onClick: () => act.deleteRemoteTag(t.name),
                          danger: true,
                        },
                      ]
                    : []),
                ],
              },
            ]
          : []),
        '-',
        { label: refView.hideTags ? 'Show all tags' : 'Hide all tags', onClick: act.toggleHideTags },
        { label: 'Copy tag name', onClick: () => act.copy(t.name) },
        { label: 'Copy commit sha', onClick: () => act.copy(t.sha) },
      ]);
    },
    tagSection: (e) =>
      openMenu(e, [
        { label: refView.hideTags ? 'Show all tags' : 'Hide all tags', onClick: act.toggleHideTags },
        { label: 'Create tag at HEAD', onClick: () => act.createTag(), disabled: !status?.oid },
      ]),
    stashSection: (e) =>
      openMenu(e, [
        { label: refView.hideStashes ? 'Show all stashes' : 'Hide all stashes', onClick: act.toggleHideStashes },
      ]),
    // The Local header: hide or show every local branch at once.
    localSection: (e) => {
      const all = refs?.local.filter((b) => !b.current).map((b) => `refs/heads/${b.name}`) ?? [];
      const anyHidden = all.some((r) => refView.hide.includes(r));
      openMenu(e, [
        {
          label: 'Hide all local branches',
          onClick: () => act.hideRefs(all, true),
          disabled: !all.length || all.every((r) => refView.hide.includes(r)),
        },
        { label: 'Show all local branches', onClick: () => act.hideRefs(all, false), disabled: !anyHidden },
      ]);
    },
    // Several local branches picked in the left panel.
    locals: (e, list) => {
      const refsOf = list.map((b) => `refs/heads/${b.name}`);
      const allHidden = refsOf.every((r) => refView.hide.includes(r));
      const allSolo = refsOf.every((r) => refView.solo.includes(r));
      openMenu(e, [
        { label: `${list.length} branches selected`, disabled: true },
        '-',
        {
          label: allHidden ? `Show ${list.length} branches` : `Hide ${list.length} branches`,
          onClick: () =>
            act.hideRefs(
              refsOf.filter((r, i) => !list[i].current),
              !allHidden,
            ),
        },
        {
          label: allSolo ? `Stop soloing ${list.length} branches` : `Solo ${list.length} branches`,
          onClick: () => act.soloRefs(refsOf, !allSolo),
        },
        '-',
        {
          label: `Delete ${list.filter((b) => !b.current).length} local branches`,
          onClick: () => act.deleteBranches(list),
          danger: true,
          disabled: list.every((b) => b.current),
        },
        '-',
        { label: 'Copy branch names', onClick: () => act.copy(list.map((b) => b.name).join('\n')) },
      ]);
    },
    // A branch folder ("feature/") in the left panel.
    branchFolder: (e, folder, list) => {
      const n = list.filter((b) => !b.current).length;
      const refsOf = list.map((b) => `refs/heads/${b.name}`);
      const allHidden = refsOf.every((r, i) => list[i].current || refView.hide.includes(r));
      openMenu(e, [
        {
          label: allHidden ? `Show ${list.length} branches` : `Hide ${list.length} branches`,
          onClick: () =>
            act.hideRefs(
              refsOf.filter((r, i) => !list[i].current),
              !allHidden,
            ),
        },
        { label: `Solo ${list.length} branches`, onClick: () => act.soloRefs(refsOf, true) },
        '-',
        {
          label: n === 1 ? `Delete 1 branch in folder "${folder}"` : `Delete ${n} branches in folder "${folder}"`,
          onClick: () => act.deleteBranches(list, folder),
          danger: true,
          disabled: !n,
        },
      ]);
    },
    // A folder in the working copy's tree view (the Folder menu).
    wipFolder: (e, folder, files, mode) => {
      const paths = files.map((f) => f.path);
      if (mode === 'conflicted') {
        return openMenu(e, [
          { label: 'Mark all resolved', onClick: () => act.markResolved(paths) },
          '-',
          { label: 'Copy folder path', onClick: () => act.copy(folder) },
        ]);
      }
      return openMenu(e, [
        mode === 'staged'
          ? { label: 'Unstage folder', onClick: () => act.unstage(paths) }
          : { label: 'Stage folder', onClick: () => act.stage(paths) },
        ...(mode === 'staged'
          ? []
          : [{ label: 'Discard all changes in folder', onClick: () => act.discardFiles(files), danger: true }]),
        { label: 'Stash folder', onClick: () => act.stashFiles(paths) },
        ...(mode === 'staged'
          ? []
          : [
              {
                label: `Ignore all files in '${folder}/'`,
                onClick: () => act.ignore(files[0], `${ignorePattern(folder)}/`),
              },
            ]),
        '-',
        {
          label: 'Create Patch from changes in directory',
          onClick: () => act.folderPatch(folder, paths, mode === 'staged'),
        },
        { label: 'Create a file in this folder', onClick: () => act.createFile(folder) },
        '-',
        { label: 'Open folder', onClick: () => act.showInFolder(folder) },
        { label: 'Copy folder path', onClick: () => act.copy(folder) },
      ]);
    },
    // A repository tab (the tab menu).
    tab: (e, t) => {
      const i = tabs.findIndex((x) => x.id === t.id);
      openMenu(e, [
        { label: 'Close tab', onClick: () => closeTab(t.id) },
        {
          label: 'Close other tabs',
          onClick: () => closeTabs(tabs.filter((x) => x.id !== t.id).map((x) => x.id)),
          disabled: tabs.length < 2,
        },
        {
          label: 'Close tabs to the right',
          onClick: () => closeTabs(tabs.slice(i + 1).map((x) => x.id)),
          disabled: i === tabs.length - 1,
        },
        '-',
        { label: 'Rename tab', onClick: () => renameTab(t), disabled: !t.path },
        { label: 'Reopen Closed Tab', onClick: reopenTab, disabled: !closedTabs.current.length, keys: 'Ctrl+Shift+T' },
        '-',
        { label: 'New tab', onClick: addTab, keys: 'Ctrl+T' },
        ...(t.path ? [{ label: 'Copy repository path', onClick: () => act.copy(t.path) }] : []),
      ]);
    },
    sparse: (e) =>
      openMenu(e, [
        { label: 'Edit sparse checkout paths', onClick: act.sparseEdit },
        { label: 'Reapply sparse checkout', onClick: act.sparseReapply },
        '-',
        { label: 'Disable sparse checkout', onClick: act.sparseDisable, danger: true },
      ]),
    gitflow: (e) =>
      openMenu(e, [
        { label: 'Start Feature', onClick: () => act.gitflowStart('feature') },
        { label: 'Start Release', onClick: () => act.gitflowStart('release') },
        { label: 'Start Hotfix', onClick: () => act.gitflowStart('hotfix') },
        { label: 'Start Support', onClick: () => act.gitflowStart('support') },
        '-',
        { label: 'Update Gitflow Config…', onClick: act.gitflowInit },
      ]),
    submodule: (e, m) =>
      openMenu(e, [
        {
          label: m.state === 'uninitialized' ? 'Initialize and update' : 'Update to recorded commit',
          onClick: () => act.updateSubmodules([m.path]),
        },
        { label: 'Open submodule', onClick: () => act.openSubmodule(m.path), disabled: m.state === 'uninitialized' },
        { label: 'Edit Submodule', onClick: () => act.selectSubmodule(m.path) },
        {
          label: 'Discard Submodule Changes',
          onClick: () => act.submoduleReset({ path: m.path, name: m.path }),
          disabled: m.state === 'uninitialized',
        },
        {
          label: 'Delete this submodule',
          onClick: () => act.submoduleRemove({ path: m.path, name: m.path }),
          danger: true,
        },
        '-',
        { label: 'Update all submodules', onClick: () => act.updateSubmodules() },
        { label: 'Copy path', onClick: () => act.copy(m.path) },
      ]),
    // The LFS section (`p` is a pattern when the click was on one).
    lfsPattern: (e, p) =>
      openMenu(e, [
        { label: 'Fetch all LFS files', onClick: () => act.lfsCommand('fetch') },
        { label: 'Pull all LFS files', onClick: act.lfsPull },
        { label: 'Push all LFS files', onClick: () => act.lfsCommand('push') },
        { label: 'Checkout all LFS files', onClick: () => act.lfsCommand('checkout') },
        { label: 'Prune local LFS repository', onClick: () => act.lfsCommand('prune') },
        '-',
        { label: 'Add tracking pattern…', onClick: act.lfsAddPattern },
        { label: 'View .gitattributes in editor', onClick: () => act.editFile('.gitattributes') },
        ...(p ? ['-', { label: `Stop tracking ${p}`, onClick: () => act.lfsUntrack(p), danger: true }] : []),
      ]),
    worktree: (e, w) => {
      const upstream = w.branch && refs?.local.find((b) => b.name === w.branch)?.upstream;
      openMenu(e, [
        ...(w.prunable || w.path === repoPath
          ? []
          : [
              { label: 'Open worktree', onClick: () => act.openWorktree(w.path) },
              { label: 'Open worktree in new tab', onClick: () => openInNewTab([w.path]) },
            ]),
        { label: 'Copy path', onClick: () => act.copy(w.path) },
        ...(w.main
          ? []
          : [
              '-',
              w.locked
                ? { label: 'Unlock this worktree', onClick: () => act.unlockWorktree(w) }
                : { label: 'Lock this worktree', onClick: () => act.lockWorktree(w) },
              ...(w.prunable ? [{ label: 'Prune worktrees', onClick: act.pruneWorktrees }] : []),
              '-',
              { label: 'Remove worktree', onClick: () => act.removeWorktree(w), danger: true },
              ...(w.branch
                ? [
                    {
                      label: 'Remove worktree and delete branch',
                      onClick: () => act.removeWorktree(w, 'local'),
                      danger: true,
                    },
                  ]
                : []),
              ...(w.branch && upstream
                ? [
                    {
                      label: 'Remove worktree and delete branch (local and remote)',
                      onClick: () => act.removeWorktree(w, 'remote'),
                      danger: true,
                    },
                  ]
                : []),
            ]),
      ]);
    },
    // The pull request and issue menus.
    pullRequest: (e, pr, repo) => {
      const headSlug = (pr.head.repo ?? repo.slug).toLowerCase();
      const known = refs?.remotes.some((r) => slugOf(r.url)?.toLowerCase() === headSlug);
      openMenu(e, [
        { label: `View pull request #${pr.number} on GitHub`, onClick: () => act.openUrl(pr.url) },
        { label: `Copy link for pull request #${pr.number}`, onClick: () => act.copy(pr.url) },
        '-',
        {
          label: `Go to ${pr.head.ref} in graph`,
          disabled: !data?.log.some((c) => c.sha === pr.head.sha),
          onClick: () => selectSha(pr.head.sha),
        },
        {
          label: known ? `Checkout ${pr.head.ref}` : `Add remote and checkout ${pr.head.ref}`,
          onClick: () => act.checkoutPullRequest(pr, repo),
        },
      ]);
    },
    issue: (e, issue) =>
      openMenu(e, [
        { label: `View issue #${issue.number} in browser`, onClick: () => act.openUrl(issue.url) },
        { label: 'Copy issue link', onClick: () => act.copy(issue.url) },
        '-',
        { label: 'Create a Branch for This Issue', onClick: () => act.issueBranch(issue) },
      ]),
    hostingFilter: (e, kind, filters, f) => {
      const i = filters.findIndex((x) => x.id === f.id);
      openMenu(e, [
        { label: 'Edit this filter', onClick: () => act.editHostingFilter(kind, filters, f) },
        { label: 'Move this filter up', disabled: i === 0, onClick: () => act.moveHostingFilter(kind, filters, f, -1) },
        {
          label: 'Move this filter down',
          disabled: i === filters.length - 1,
          onClick: () => act.moveHostingFilter(kind, filters, f, 1),
        },
        '-',
        { label: 'Remove this filter', danger: true, onClick: () => act.removeHostingFilter(kind, filters, f) },
      ]);
    },
    stash: (e, s) =>
      openMenu(e, [
        { label: 'Apply stash', onClick: () => act.stashApply(s) },
        { label: 'Pop stash', onClick: () => act.stashPop(s) },
        { label: 'Edit stash message', onClick: () => act.stashRename(s) },
        '-',
        { label: 'Delete stash', onClick: () => act.stashDrop(s), danger: true },
      ]),
    // A ref dropped onto another: the drag-and-drop menu.
    refDrop: async (e, from, to) => {
      const at = { x: e.clientX, y: e.clientY };
      const base = await api.git('mergeBase', to.sha, from.sha).catch(() => null);
      const items = refDropItems(from, to, base);
      if (items.length) setMenu({ ...at, items });
    },
    label: (e, l) => {
      if (l.local) return menus.local(e, l.local);
      if (l.remotes.length) return menus.remoteBranch(e, l.remotes[0]);
      if (l.tag) return menus.tag(e, l.tag);
      if (l.head && status?.oid) return menus.commit(e, commitOf(status.oid));
      return undefined;
    },
    conflict: (e, f) =>
      openMenu(e, [
        isDeleteConflict(f)
          ? { label: 'Keep modified version or delete…', onClick: () => resolveDeleted(f) }
          : { label: 'Open in merge editor', onClick: () => editConflict(f.path) },
        ...(isDeleteConflict(f)
          ? []
          : [{ label: 'Open in external merge tool', onClick: () => openMergeTool(f.path) }]),
        { label: `Take current (${status?.operationInto ?? 'ours'})`, onClick: () => act.resolveOurs(f.path) },
        { label: `Take incoming (${status?.operationFrom ?? 'theirs'})`, onClick: () => act.resolveTheirs(f.path) },
        { label: 'Mark resolved', onClick: () => act.markResolved([f.path]) },
      ]),
    wipFile: (e, f, mode, files = [f]) => {
      if (files.length > 1) {
        const paths = files.map((x) => x.path);
        const n = `${files.length} files`;
        return openMenu(e, [
          { label: `${files.length} files selected`, disabled: true },
          '-',
          mode === 'staged'
            ? { label: `Unstage ${n}`, onClick: () => act.unstage(paths) }
            : { label: `Stage ${n}`, onClick: () => act.stage(paths) },
          ...(mode === 'staged'
            ? []
            : [{ label: `Discard changes to ${n}`, onClick: () => act.discardFiles(files), danger: true }]),
          { label: `Stash ${n}`, onClick: () => act.stashFiles(paths) },
          { label: `Ignore ${n}`, onClick: () => act.ignoreFiles(files) },
          '-',
          { label: 'Copy file paths', onClick: () => act.copy(paths.join('\n')) },
        ]);
      }
      const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : null;
      const ext = /\.([^./]+)$/.exec(f.path)?.[1];
      openMenu(e, [
        mode === 'staged'
          ? { label: 'Unstage', onClick: () => act.unstage([f.path]) }
          : { label: 'Stage', onClick: () => act.stage([f.path]) },
        ...(mode === 'staged' ? [] : [{ label: 'Discard changes', onClick: () => act.discard(f), danger: true }]),
        { label: 'Stash file', onClick: () => act.stashFiles([f.path]) },
        '-',
        {
          label: 'Track with Git LFS',
          submenu: [
            { label: `Track '${f.path}'`, onClick: () => act.lfsTrack(f.path.replace(/ /g, '[[:space:]]')) },
            ...(ext ? [{ label: `Track all .${ext} files`, onClick: () => act.lfsTrack(`*.${ext}`) }] : []),
            ...(dir
              ? [
                  {
                    label: `Track all files in '${dir}/'`,
                    onClick: () => act.lfsTrack(`${dir.replace(/ /g, '[[:space:]]')}/**`),
                  },
                ]
              : []),
          ],
        },
        {
          label: 'Ignore',
          submenu: [
            { label: `Ignore '${f.path}'`, onClick: () => act.ignore(f, ignorePattern(f.path)) },
            ...(ext ? [{ label: `Ignore all .${ext} files`, onClick: () => act.ignore(f, `*.${ext}`) }] : []),
            ...(dir
              ? [{ label: `Ignore all files in '${dir}/'`, onClick: () => act.ignore(f, `${ignorePattern(dir)}/`) }]
              : []),
          ],
        },
        '-',
        {
          label: 'Open in external diff tool',
          onClick: () => act.difftool(f.path, mode),
          disabled: mode === 'untracked' || f.status === '?',
          keys: 'Ctrl+D',
        },
        { label: 'Open file', onClick: () => act.openFile(f.path) },
        { label: 'Edit file', onClick: () => act.editFile(f.path), disabled: f.status === 'D' },
        { label: 'Show in folder', onClick: () => act.showInFolder(f.path), disabled: f.status === 'D' },
        '-',
        { label: 'Copy file path', onClick: () => act.copy(f.path) },
        {
          label: 'Copy file contents to clipboard',
          onClick: () => act.copyFileContents(f.path, mode === 'staged' ? 'index' : 'worktree'),
          disabled: f.status === 'D',
        },
        ...(f.status === 'D'
          ? []
          : ['-', { label: 'Delete file', onClick: () => act.deleteFile(f.path), danger: true }]),
      ]);
    },
    commitFile: (e, f, { sha, stash, files = [f], folder }) =>
      openMenu(
        e,
        folder
          ? [
              ...(stash
                ? [
                    {
                      label: 'Apply stashed folder',
                      onClick: () =>
                        run(
                          'Applying files…',
                          async () => {
                            for (const x of files.filter((y) => y.status !== 'D'))
                              await api.git('stashApplyFile', stash.ref, x.path);
                          },
                          `Applied ${folder}/ from ${stash.ref}`,
                        ),
                    },
                  ]
                : [
                    {
                      label: 'Restore folder from this commit',
                      onClick: () =>
                        act.restoreFiles(
                          sha,
                          files.filter((x) => x.status !== 'D').map((x) => x.path),
                        ),
                    },
                  ]),
              '-',
              { label: 'Open folder', onClick: () => act.showInFolder(folder) },
              { label: 'Copy folder path', onClick: () => act.copy(folder) },
            ]
          : files.length > 1
            ? [
                { label: `${files.length} files selected`, disabled: true },
                '-',
                ...(stash
                  ? [
                      {
                        label: `Apply ${files.length} stashed files`,
                        onClick: () =>
                          run(
                            'Applying files…',
                            async () => {
                              for (const x of files.filter((y) => y.status !== 'D'))
                                await api.git('stashApplyFile', stash.ref, x.path);
                            },
                            `Applied ${files.length} files from ${stash.ref}`,
                          ),
                      },
                    ]
                  : [
                      {
                        label: 'Restore selected files from this commit',
                        onClick: () =>
                          act.restoreFiles(
                            sha,
                            files.filter((x) => x.status !== 'D').map((x) => x.path),
                          ),
                      },
                    ]),
                '-',
                { label: 'Copy file paths', onClick: () => act.copy(files.map((x) => x.path).join('\n')) },
              ]
            : [
                ...(stash
                  ? [
                      {
                        label: 'Apply stashed file',
                        onClick: () => act.stashApplyFile(stash, f.path),
                        disabled: f.status === 'D',
                      },
                    ]
                  : [
                      {
                        label: 'Restore file from this commit',
                        onClick: () => act.restoreFile(sha, f.path),
                        disabled: f.status === 'D',
                      },
                      {
                        label: 'Compare with working copy',
                        onClick: () =>
                          setDiff({
                            kind: 'compare',
                            sha,
                            path: f.path,
                            status: f.status,
                            label: `${short(sha)} ↔ working copy`,
                          }),
                      },
                    ]),
                '-',
                { label: 'Open in external diff tool', onClick: () => act.difftool(f.path, sha), keys: 'Ctrl+D' },
                { label: 'Open file', onClick: () => act.openFile(f.path), disabled: f.status === 'D' },
                { label: 'Show in folder', onClick: () => act.showInFolder(f.path), disabled: f.status === 'D' },
                '-',
                { label: 'Copy file path', onClick: () => act.copy(f.path) },
                {
                  label: 'Copy file contents to clipboard',
                  onClick: () => act.copyFileContents(f.path, sha),
                  disabled: f.status === 'D',
                },
              ],
      ),
    // The repository picker: Favorites (Ctrl+Alt+1…9), Recently
    // opened, and "View all repositories" (the dashboard, in a new tab).
    repo: (e) =>
      menuBelow(e, [
        ...(favorites.length ? [{ label: 'Favorites', disabled: true }] : []),
        ...favorites.map((p, i) => ({
          label: `${p === repoPath ? '✓ ' : ''}${aliasOf(p)}`,
          onClick: () => openPath(p),
          keys: i < 9 ? `Ctrl+Alt+${i + 1}` : undefined,
          disabled: p === repoPath,
        })),
        ...(favorites.length ? ['-'] : []),
        ...(recent.some((p) => p !== repoPath && !favorites.includes(p))
          ? [{ label: 'Recently opened', disabled: true }]
          : []),
        ...recent
          .filter((p) => p !== repoPath && !favorites.includes(p))
          .slice(0, 10)
          .map((p) => ({ label: aliasOf(p), onClick: () => openPath(p) })),
        { label: 'View all repositories', onClick: addTab },
        '-',
        { label: 'Open repository…', onClick: repoActions.open },
        { label: 'Clone repository…', onClick: repoActions.clone },
        { label: 'Init repository…', onClick: repoActions.init },
        '-',
        { label: data?.gitflow?.initialized ? 'Gitflow settings…' : 'Initialize Gitflow…', onClick: act.gitflowInit },
        {
          label: data?.sparse?.enabled ? 'Edit sparse checkout paths…' : 'Enable sparse checkout…',
          onClick: act.sparseEdit,
        },
        '-',
        { label: 'Open in external editor', onClick: act.openRepoInEditor },
        { label: 'Copy repository path', onClick: () => act.copy(repoPath) },
      ]),
    pull: (e) => {
      const r = e.currentTarget.closest('.tool').getBoundingClientRect();
      setMenu({
        x: r.left,
        y: r.bottom + 4,
        items: [
          { label: 'Fetch All', onClick: act.fetch },
          ...(status?.shallow ? [{ label: 'Fetch full history (unshallow)', onClick: act.unshallow }] : []),
          ...(data?.lfs?.patterns.length ? [{ label: 'Pull LFS files', onClick: act.lfsPull }] : []),
          '-',
          ...Object.entries(PULL_MODES).map(([mode, label]) => ({
            label: `${mode === pullMode ? '✓ ' : ' '}${label}`,
            disabled: !!status?.oid && !status.branch,
            onClick: () => {
              setPullMode(mode);
              act.pull(mode);
            },
          })),
        ],
      });
    },
    columns: (e) =>
      menuBelow(e, [
        ...[
          ['refs', 'Branch / Tag'],
          ['graph', 'Graph'],
          ['message', 'Commit message'],
          ['author', 'Author'],
          ['changes', 'Changes'],
          ['date', 'Date / Time'],
          ['sha', 'SHA'],
        ].map(([key, label]) => ({
          label: `${{ ...DEFAULT_COLUMNS, ...columns }[key] ? '✓ ' : ' '}${label}`,
          onClick: () => setColumns((c) => ({ ...c, [key]: !{ ...DEFAULT_COLUMNS, ...c }[key] })),
        })),
        '-',
        {
          label: `${columns.compactGraph ? '✓ ' : ' '}Compact Graph Column`,
          onClick: () => setColumns((c) => ({ ...c, compactGraph: !c.compactGraph })),
        },
        { label: `${smartBranches ? '✓ ' : ' '}Smart Branch Visibility`, onClick: act.toggleSmartBranches },
        '-',
        { label: 'Reset columns to default layout', onClick: () => setColumns({ ...DEFAULT_COLUMNS }) },
        { label: 'Reset columns to compact layout', onClick: () => setColumns({ ...COMPACT_COLUMNS }) },
      ]),
  };

  const openBranchPicker = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPicker({
      x: r.left,
      y: r.bottom + 4,
      placeholder: 'Filter branches',
      groups: [
        {
          title: 'Local',
          items: (refs?.local ?? []).map((b) => ({
            key: b.name,
            label: b.name,
            icon: 'laptop',
            current: b.current,
            onSelect: () => !b.current && act.checkout(b.name),
          })),
        },
        {
          title: 'Remote',
          items: (refs?.remote ?? []).map((b) => ({
            key: b.name,
            label: b.name,
            icon: 'cloud',
            onSelect: () => act.checkoutRemote(b),
          })),
        },
      ],
    });
  };

  // Double-click a label: check out at once, stashing local changes around it.
  const labelCheckout = (l) => {
    if (l.local && !l.current) act.checkout(l.local.name, true);
    else if (!l.local && l.remotes.length) act.checkoutRemote(l.remotes[0], true);
  };

  // --- search -------------------------------------------------------------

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
    const next = (matchIndex + dir + searchMatches.length) % searchMatches.length;
    const m = searchMatches[next === -1 ? 0 : next];
    // A match past the loaded commits: load the graph down to it first.
    if (data && !data.graphLog.some((c) => c.sha === m.sha) && !commitLoadingRef.current.showAll) {
      logLimitRef.current = Math.max(logLimitRef.current, m.index + 50);
      await refresh();
    }
    selectSha(m.sha);
  };

  // --- render ------------------------------------------------------------

  const overlays = (
    <>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {picker && <Picker {...picker} onClose={() => setPicker(null)} />}
      {dialogs.element}
      <Toasts toasts={toasts} onDismiss={dismissToast} position={toastPosition} />
    </>
  );

  const h = histories.current.get(repoPath) ?? { undo: [], redo: [] };
  const historyLabels = { undo: h.undo[h.undo.length - 1]?.label, redo: h.redo[h.redo.length - 1]?.label };

  const wipFiles = status ? [...status.unstaged, ...status.untracked, ...status.staged, ...status.conflicted] : [];
  // Commits whose message can be edited in place: HEAD and its first-parent
  // ancestors back to the first merge (rewording past a merge would flatten
  // it), and not the root unless it is HEAD. Matches ops.rewordCommit.
  const rewordChain = (() => {
    const chain = [];
    const bySha = new Map((data?.log ?? []).map((c) => [c.sha, c]));
    for (let c = bySha.get(status?.oid); c && c.parents.length === 1; c = bySha.get(c.parents[0])) chain.push(c.sha);
    if (status?.oid && bySha.get(status.oid)?.parents.length === 0) chain.push(status.oid);
    return chain;
  })();
  const rewordable = new Set(rewordChain);
  // "Interactive Rebase N children of X": X is on that chain or
  // the commit just below it (the first merge), and N commits sit above it.
  // Past a merge there is no interactive rebase at all.
  const rebaseChildren = (sha) => {
    if (status?.operation) return 0;
    const i = rewordChain.indexOf(sha);
    if (i > 0) return i;
    const last = rewordChain[rewordChain.length - 1];
    return last && commitOf(last).parents[0] === sha ? rewordChain.length : 0;
  };
  // Rebase onto, from a graph selection: several commits
  // selected that are exactly the newest ones on HEAD's chain (before the
  // first merge), including the dragged branch's tip. They move onto the
  // target; `oldParent` is the commit below the oldest of them.
  const rebaseSelection = (fromSha, toSha) => {
    if (selection.type !== 'commits' || selection.shas.length < 2 || status?.operation) return null;
    const chain = rewordChain.filter((sha) => commitOf(sha).parents.length === 1);
    const moved = chain.slice(0, selection.shas.length);
    if (
      !selection.shas.includes(fromSha) ||
      moved.length !== selection.shas.length ||
      !moved.every((sha) => selection.shas.includes(sha))
    )
      return null;
    const oldParent = commitOf(moved[moved.length - 1]).parents[0];
    if (!oldParent || moved.includes(toSha) || toSha === oldParent) return null;
    return { oldParent, moved };
  };
  // Whether rebasing `from` onto `onto` replays at least one commit and no
  // merge commits, as needed before offering an interactive
  // rebase. Judged from the loaded graph; past it, the editor checks.
  const rebasable = (from, onto) => {
    if (status?.operation || !from || !onto) return false;
    const bySha = new Map((data?.log ?? []).map((c) => [c.sha, c]));
    const below = new Set();
    for (const stack = [onto]; stack.length;) {
      const sha = stack.pop();
      if (below.has(sha)) continue;
      below.add(sha);
      stack.push(...(bySha.get(sha)?.parents ?? []));
    }
    let count = 0;
    const seen = new Set();
    for (const stack = [from]; stack.length;) {
      const sha = stack.pop();
      if (below.has(sha) || seen.has(sha)) continue;
      seen.add(sha);
      const c = bySha.get(sha);
      if (!c) return count > 0;
      if (c.parents.length > 1) return false;
      count++;
      stack.push(...c.parents);
    }
    return count > 0;
  };
  // Commits (newest first) that can be regrouped with AI: one after another
  // on that chain, and not the root. Matches ops.regroupPlan.
  const regroupable = (list) => {
    if (!list.length) return false;
    const at = list.map((c) => rewordChain.indexOf(c.sha));
    return (
      at.every((x, i) => x !== -1 && (i === 0 || x === at[i - 1] + 1)) && list[list.length - 1].parents.length === 1
    );
  };
  const wipCounts = (() => {
    if (!status || (!wipFiles.length && !status.operation)) return null;
    const seen = new Map();
    for (const f of wipFiles) if (!seen.has(f.path) || f.status === 'U') seen.set(f.path, f.status);
    const c = { modified: 0, added: 0, deleted: 0, conflicted: 0, conflict: null };
    if (status.operation && status.conflicted.length) {
      const verb = {
        merge: ['merge', 'into'],
        rebase: ['rebase', 'onto'],
        'cherry-pick': ['cherry-pick', 'onto'],
        revert: ['revert', 'on'],
      }[status.operation];
      c.conflict = `A file conflict was found when attempting to ${verb[0]} ${status.operationFrom} ${verb[1]} ${status.operationInto}`;
    }
    for (const s of seen.values()) {
      if (s === 'U') c.conflicted++;
      else if (s === 'A' || s === '?') c.added++;
      else if (s === 'D') c.deleted++;
      else c.modified++;
    }
    return c;
  })();
  const stash = selection.type === 'stash' ? data?.stashes.find((s) => s.ref === selection.ref) : null;
  const hostingRepo =
    selection.type === 'pr' || selection.type === 'issue'
      ? hosting?.remotes.find((r) => r.remote === selection.remote)
      : null;
  const selectedCommits =
    selection.type === 'commits' ? (data?.log ?? []).filter((c) => selection.shas.includes(c.sha)) : [];
  // The graph only labels branches that are shown (the current one always is).
  const shown = (ref, current) =>
    current || (refView.solo.length ? refView.solo.includes(ref) : !refView.hide.includes(ref));
  const graphRefs =
    refs && (refView.hide.length || refView.solo.length || refView.hideTags)
      ? {
          ...refs,
          local: refs.local.filter((b) => shown(`refs/heads/${b.name}`, b.current)),
          remote: refs.remote.filter((b) => shown(`refs/remotes/${b.name}`, false)),
          // "Hide all tags": tags leave the graph's labels (the left panel keeps them).
          tags: refView.hideTags ? [] : refs.tags,
        }
      : refs;
  const avatarSources = useMemo(
    () => ({ github: githubAvatars, gravatar, initials: initialsOnly, repo: repoPath }),
    [githubAvatars, gravatar, initialsOnly, repoPath],
  );
  // Co-author suggestions: everyone who has committed here.

  return (
    <AvatarContext.Provider value={avatarSources}>
      <div className="app">
        <TabBar
          tabs={tabs}
          activeId={activeTab.id}
          onActivate={activate}
          onClose={closeTab}
          onNew={addTab}
          onOpen={repoActions.open}
          onSettings={() => {
            if (prefs) {
              setPrefs(null);
              setPrefsEpoch((n) => n + 1);
            } else setPrefs('general');
          }}
          onContext={menus.tab}
          onTabsList={() => setPalette(tabsList())}
          aliases={aliases}
        />
        {repo ? (
          <>
            <Toolbar
              showLabels={toolbarLabels}
              repo={repo}
              status={status}
              stashes={data?.stashes}
              busy={busy}
              history={historyLabels}
              act={act}
              onRepoMenu={menus.repo}
              onBranchPicker={openBranchPicker}
              onPullMenu={menus.pull}
              searchOpen={searchOpen}
              onSearch={() => {
                setSearchOpen((o) => !o);
                setSearch('');
                setTimeout(() => searchRef.current?.focus(), 0);
              }}
            >
              <ConflictDetection
                repoPath={repoPath}
                status={status}
                refs={refs}
                enabled={conflictDetection}
                busy={busy}
                prefsEpoch={prefsEpoch}
                onResolve={act.resolveTarget}
                onSelectSha={selectSha}
                onOpenPrefs={setPrefs}
              />
            </Toolbar>
            <div
              className={`main ${(diff && !sidebarOpen) || sidebarCollapsed ? 'compact' : ''} ${detailsHidden ? 'no-details' : ''}`}
            >
              <Sidebar
                refs={refs}
                refView={refView}
                submodules={data?.submodules}
                worktrees={data?.worktrees}
                lfs={data?.lfs}
                gitflow={data?.gitflow}
                sparse={data?.sparse}
                repoPath={repoPath}
                stashes={data?.stashes}
                hosting={hosting}
                fetchFailed={remoteFetchFailed}
                selection={selection}
                onSelectPullRequest={act.selectPullRequest}
                onSelectIssue={act.selectIssue}
                act={act}
                menus={menus}
                onSelectSha={selectSha}
                onSelectStash={(s) => {
                  setSelection({ type: 'stash', ref: s.ref, sha: s.sha });
                  setDiff(null);
                }}
                compact={(!!diff && !sidebarOpen) || sidebarCollapsed}
                onExpand={() => {
                  if (sidebarCollapsed) setSidebarCollapsed(false);
                  else setSidebarOpen(true);
                }}
                onCollapse={() => setSidebarCollapsed(true)}
              />
              <main className="center">
                {creatingPr && hosting?.remotes.length > 0 && (
                  <CreatePullRequest
                    hosting={hosting}
                    refs={refs}
                    log={data?.log}
                    branch={creatingPr.branch}
                    from={creatingPr.from}
                    to={creatingPr.to}
                    act={act}
                    onClose={() => setCreatingPr(null)}
                  />
                )}
                {searchOpen && !diff && (
                  <div className="search-bar">
                    <input
                      ref={searchRef}
                      placeholder="Search commits by message, author or SHA"
                      value={search}
                      spellCheck={false}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') stepMatch(e.shiftKey ? -1 : 1);
                      }}
                    />
                    <span className="muted small">
                      {search.trim() ? `${matchIndex >= 0 ? matchIndex + 1 : 0} of ${searchMatches.length}` : ''}
                    </span>
                    <button className="icon-btn tiny" title="Previous (Shift+Enter)" onClick={() => stepMatch(-1)}>
                      ▲
                    </button>
                    <button className="icon-btn tiny" title="Next (Enter)" onClick={() => stepMatch(1)}>
                      ▼
                    </button>
                    <button
                      className="icon-btn tiny"
                      title="Close (Esc)"
                      onClick={() => {
                        setSearchOpen(false);
                        setSearch('');
                      }}
                    >
                      ✕
                    </button>
                  </div>
                )}
                {diff ? (
                  <DiffView
                    key={encoding}
                    encoding={encoding}
                    encodings={ENCODINGS}
                    onEncoding={act.setEncoding}
                    spec={diff}
                    refreshKey={diff.kind === 'wip' ? status : null}
                    onClose={() => setDiff(null)}
                    act={act}
                    view={diffView}
                    setView={setDiffView}
                    wrap={diffWrap}
                    setWrap={setDiffWrap}
                    ignoreWs={ignoreWs}
                    setIgnoreWs={setIgnoreWs}
                    onSelectSha={selectSha}
                    syntax={editor.syntaxHighlighting !== false}
                  />
                ) : data ? (
                  <Graph
                    log={data.graphLog}
                    stashes={refView.hideStashes ? [] : data.stashes}
                    onEndReached={loadMoreCommits}
                    refs={graphRefs}
                    pinned={refView.pinned}
                    onJumpToPinned={selectSha}
                    searchHits={searchHits}
                    status={status}
                    selection={selection}
                    focus={focus}
                    search={searchOpen ? search : ''}
                    columns={columns}
                    onColumnsMenu={menus.columns}
                    stats={commitStats}
                    onNeedStats={needStats}
                    highlightRows={graphHover.highlightRows}
                    ghostRefs={graphHover.ghostRefs}
                    wipCounts={wipCounts}
                    wipMessage={wipMessage}
                    onWipMessage={setWipMessage}
                    onSelect={selectFromGraph}
                    onCommitMenu={menus.commit}
                    onStashMenu={menus.stash}
                    onLabelMenu={menus.label}
                    onRefDrop={menus.refDrop}
                    onLabelCheckout={labelCheckout}
                    onLabelTrack={(l, t) => {
                      // The checked-out branch pulls (when behind) or pushes; another
                      // branch can only be pushed, and only to its same-named upstream.
                      if (l.current) t.behind ? act.pull() : act.push();
                      else if (t.ahead && !t.behind && l.local.upstream.endsWith(`/${l.name}`))
                        act.pushTo(l.local.upstream.slice(0, -(l.name.length + 1)), l.name);
                      else toast(`Check out ${l.name} to pull its changes`);
                    }}
                    inline={
                      inline && {
                        ...inline,
                        onCancel: () => setInline(null),
                        onSubmit: (value) => {
                          setInline(null);
                          if (inline.kind === 'create') act.doCreateBranch(value, inline.start, true);
                          else act.doRename(inline.name, value);
                        },
                      }
                    }
                  />
                ) : (
                  <div className="loading muted">
                    <span className="spinner" /> Loading repository…
                  </div>
                )}
              </main>
              <aside className="right">
                {selection.type === 'wip' && (
                  <WipPanel
                    status={status}
                    act={act}
                    activeDiff={diff}
                    onOpenDiff={setDiff}
                    onEditConflict={editConflict}
                    onConflictMenu={menus.conflict}
                    onFileMenu={menus.wipFile}
                    onFolderMenu={menus.wipFolder}
                    signing={data?.signing}
                    fileView={fileView}
                    setFileView={setFileView}
                    pushAfterCommit={pushAfterCommit}
                    setPushAfterCommit={setPushAfterCommit}
                    repoPath={repoPath}
                    prefsEpoch={prefsEpoch}
                    summary={wipMessage}
                    setSummary={setWipMessage}
                    body={wipBody}
                    setBody={setWipBody}
                  />
                )}
                {selection.type === 'commit' && (
                  <CommitPanel
                    key={selection.sha}
                    sha={selection.sha}
                    canReword={rewordable.has(selection.sha)}
                    onRegroup={
                      regroupable([commitOf(selection.sha)]) ? () => act.regroup([commitOf(selection.sha)]) : null
                    }
                    editRequest={editRequest}
                    act={act}
                    activeDiff={diff}
                    onOpenDiff={setDiff}
                    onSelectSha={selectSha}
                    onFileMenu={menus.commitFile}
                    fileView={fileView}
                    setFileView={setFileView}
                  />
                )}
                {selection.type === 'commits' && selectedCommits.length > 1 && (
                  <MultiCommitPanel
                    commits={selectedCommits}
                    act={act}
                    onRegroup={regroupable(selectedCommits) ? () => act.regroup(selectedCommits) : null}
                    activeDiff={diff}
                    onOpenDiff={setDiff}
                    onSelectSha={selectSha}
                    fileView={fileView}
                    setFileView={setFileView}
                  />
                )}
                {selection.type === 'stash' && stash && (
                  <CommitPanel
                    key={stash.sha}
                    sha={stash.sha}
                    stash={stash}
                    act={act}
                    activeDiff={diff}
                    onOpenDiff={setDiff}
                    onSelectSha={selectSha}
                    onFileMenu={menus.commitFile}
                    fileView={fileView}
                    setFileView={setFileView}
                  />
                )}
                {selection.type === 'stash' && !stash && (
                  <div className="panel">
                    <p className="muted pad">That stash no longer exists.</p>
                  </div>
                )}
                {selection.type === 'submodule' && (
                  <SubmodulePanel
                    path={selection.path}
                    repoName={repo?.name ?? ''}
                    refreshKey={data}
                    act={act}
                    onClose={() => setSelection({ type: 'wip' })}
                  />
                )}
                {selection.type === 'pr' && hostingRepo && (
                  <PullRequestPanel
                    key={`${selection.remote}#${selection.number}`}
                    repo={hostingRepo}
                    number={selection.number}
                    act={act}
                    inGraph={(sha) => !!data?.log.some((c) => c.sha === sha)}
                    onSelectSha={selectSha}
                    onClose={() => setSelection({ type: 'wip' })}
                    activeDiff={diff}
                    onOpenDiff={setDiff}
                    fileView={fileView}
                    setFileView={setFileView}
                  />
                )}
                {selection.type === 'issue' && hostingRepo && (
                  <IssuePanel
                    key={`${selection.remote}#${selection.number}`}
                    repo={hostingRepo}
                    number={selection.number}
                    act={act}
                    refs={refs}
                    status={status}
                    onSelectSha={selectSha}
                    onClose={() => setSelection({ type: 'wip' })}
                  />
                )}
              </aside>
            </div>
          </>
        ) : (
          <Dashboard
            recent={recent}
            favorites={favorites}
            setFavorites={setFavorites}
            aliases={aliases}
            busy={busy}
            onOpen={repoActions.open}
            onOpenPath={openPath}
            onOpenInNewTab={openInNewTab}
            onClone={repoActions.clone}
            onInit={repoActions.init}
            onRemoveRecent={(p) => api.recentRemove(p).then(loadRecent)}
            onMenu={openMenu}
            onOpenPrefs={setPrefs}
            toast={toast}
            prefsEpoch={prefsEpoch}
            logo={logoVariant}
          />
        )}
        <StatusBar busy={busy} zoom={zoom} setZoom={setZoom} version={version} repo={repo} />
        {prefs && (
          <Preferences
            section={prefs}
            setSection={setPrefs}
            onClose={() => {
              setPrefs(null);
              setPrefsEpoch((n) => n + 1);
            }}
            repo={repo}
            ui={ui}
            act={act}
            toast={toast}
            gitflow={data?.gitflow}
            lfs={data?.lfs}
            sparse={data?.sparse}
          />
        )}
        {palette && <CommandPalette root={palette} onClose={() => setPalette(null)} />}
        {overlays}
      </div>
    </AvatarContext.Provider>
  );
}
