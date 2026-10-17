import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { ignorePattern, short, stashName } from './util.js';
import { setDateConfig } from './datefmt.js';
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
import RebaseEditor from './components/RebaseEditor.jsx';
import RegroupDialog from './components/RegroupDialog.jsx';
import SigningDialog from './components/SigningDialog.jsx';
import MultiCommitPanel from './components/MultiCommitPanel.jsx';
import Toasts from './components/Toasts.jsx';
import Preferences from './components/Preferences.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import ConflictDetection from './components/ConflictDetection.jsx';
import { CreatePullRequest, IssuePanel, PullRequestPanel } from './components/HostingPanels.jsx';
import { AvatarContext } from './components/Avatar.jsx';
import { WIP } from './graph.js';
import { issueBranchName, parseQuery, slugOf } from './hosting.js';
import { conflictCount, parseDiff3 } from './merge.js';
import { planMove, planRebase } from './multi.js';
import { setEol } from './eol.js';
import { ENCODINGS } from './encodings.js';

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

const REJECTED = /\[rejected\]|non-fast-forward|fetch first|stale info/i;
const PULL_MODES = {
  ff: 'Pull (fast-forward if possible)',
  'ff-only': 'Pull (fast-forward only)',
  rebase: 'Pull (rebase)',
};

// Per-viewer UI preferences; storage can be unavailable, so never rely on it.
function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(`octa.${key}`));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(`octa.${key}`, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

let tabSeq = 0;
const newTab = (path = null) => ({ id: `t${++tabSeq}`, path, name: path ? path.split('/').pop() : null });

function initialTabs() {
  const saved = load('rememberTabs', true) ? load('tabs', null) : null;
  const tabs = Array.isArray(saved?.paths) && saved.paths.length ? saved.paths.map((p) => newTab(p)) : [newTab()];
  const active = tabs[Math.min(Math.max(saved?.active ?? 0, 0), tabs.length - 1)].id;
  return { tabs, active };
}

const sameHead = (a, b) => a.sha === b.sha && a.branch === b.branch;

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
  const [columns, setColumns] = useState(() => ({ ...DEFAULT_COLUMNS, ...load('columns', {}) }));
  // Hovering a label dims the rows of other branches; hovering or selecting
  // a commit without labels shows its branch's label, faded (ghost).
  // "Smart Branch Visibility": the graph solos the checked-out branch, its
  // upstream and its base, following HEAD. Changing which branches are shown
  // by hand turns it off.
  const [smartBranches, setSmartBranches] = useState(() => load('smartBranches', false));
  const [graphHover, setGraphHover] = useState(() => ({
    highlightRows: true,
    ghostRefs: true,
    ...load('graphHover', {}),
  }));
  // The Changes column's numbers by sha (null: none to show). A sha names the
  // same commit in any repository, so one cache serves every tab.
  const [commitStats, setCommitStats] = useState({});
  const statsPending = useRef(new Set());
  const [fileView, setFileView] = useState(() => load('fileView', 'path'));
  const [diffView, setDiffView] = useState(() => load('diffView', 'hunk'));
  const [diffWrap, setDiffWrap] = useState(() => load('diffWrap', true));
  // "Ignore Leading/Trailing Whitespace" in diffs.
  const [ignoreWs, setIgnoreWs] = useState(() => load('diffIgnoreWs', false));
  // Repository aliases (Rename tab), by path.
  const [aliases, setAliases] = useState(() => load('repoAliases', {}));
  const [favorites, setFavorites] = useState([]);
  // Ctrl+K hides the commit details panel on the right.
  const [detailsHidden, setDetailsHidden] = useState(() => load('detailsHidden', false));
  // Editor preferences: code font size and tab width, applied as CSS variables.
  const [editor, setEditor] = useState(() => ({
    fontSize: 12,
    tabSize: 4,
    fontFamily: '',
    lineNumbers: true,
    eol: 'auto',
    ...load('editor', {}),
  }));
  const [rememberTabs, setRememberTabs] = useState(() => load('rememberTabs', true));
  const [prefs, setPrefs] = useState(null);
  const [palette, setPalette] = useState(null);
  // Paths of closed tabs, most recent last (Ctrl+Shift+T reopens).
  const closedTabs = useRef([]);
  // Bumped when Preferences closes, so panels re-read per-repository settings.
  const [prefsEpoch, setPrefsEpoch] = useState(0);
  const [pullMode, setPullMode] = useState(() => load('pullMode', 'ff'));
  const [pushAfterCommit, setPushAfterCommit] = useState(() => load('pushAfterCommit', false));
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => load('sidebarCollapsed', false));
  const [gravatar, setGravatar] = useState(() => load('gravatar', false));
  const [githubAvatars, setGithubAvatars] = useState(() => load('githubAvatars', true));
  // Preferences > UI Customization.
  const [initialsOnly, setInitialsOnly] = useState(() => load('initialsOnly', false));
  const [toastPosition, setToastPosition] = useState(() => load('toastPosition', 'bottom-right'));
  // The app logo: 'dark' (white octopus on black), 'light' (the inverse) or
  // 'theme' to match the app theme (which may itself follow the system).
  const [logo, setLogo] = useState(() => load('logo', 'theme'));
  // Preferences > Notifications: results also go to the desktop while the
  // window isn't focused.
  const [desktopNotifications, setDesktopNotifications] = useState(() => load('desktopNotifications', false));
  const notifyRef = useRef(desktopNotifications);
  notifyRef.current = desktopNotifications;
  const [toolbarLabels, setToolbarLabels] = useState(() => load('toolbarLabels', true));
  const [spellcheck, setSpellcheck] = useState(() => load('spellcheck', true));
  const [dateFormats, setDateFormats] = useState(() => ({
    locale: '',
    date: '',
    word: '',
    dateTime: '',
    verbose: '',
    ...load('dateFormats', {}),
  }));
  // Dates are formatted while rendering, so the settings apply before children render.
  setDateConfig(dateFormats);
  const [autoFetch, setAutoFetch] = useState(() => load('autoFetch', 0));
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
  const [conflictDetection, setConflictDetection] = useState(() => load('conflictDetection', true));
  // Preferences > General: how many commits the graph loads, and whether it
  // loads more when you scroll to the end.
  const [commitLoading, setCommitLoading] = useState(() => ({
    showAll: false,
    initial: 2000,
    lazy: true,
    ...load('commitLoading', {}),
  }));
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
  const [zoom, setZoomState] = useState(() => load('zoom', 1));
  const [theme, setTheme] = useState(() => load('theme', 'dark'));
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
  useEffect(() => save('columns', columns), [columns]);
  useEffect(() => save('graphHover', graphHover), [graphHover]);
  useEffect(() => save('smartBranches', smartBranches), [smartBranches]);
  useEffect(() => save('fileView', fileView), [fileView]);
  useEffect(() => save('diffView', diffView), [diffView]);
  useEffect(() => save('diffWrap', diffWrap), [diffWrap]);
  useEffect(() => save('diffIgnoreWs', ignoreWs), [ignoreWs]);
  useEffect(() => save('repoAliases', aliases), [aliases]);
  useEffect(() => save('detailsHidden', detailsHidden), [detailsHidden]);
  useEffect(() => save('rememberTabs', rememberTabs), [rememberTabs]);
  useEffect(() => {
    save('editor', editor);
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
  useEffect(() => save('pullMode', pullMode), [pullMode]);
  useEffect(() => save('pushAfterCommit', pushAfterCommit), [pushAfterCommit]);
  useEffect(() => save('sidebarCollapsed', sidebarCollapsed), [sidebarCollapsed]);
  useEffect(() => save('gravatar', gravatar), [gravatar]);
  useEffect(() => save('githubAvatars', githubAvatars), [githubAvatars]);
  useEffect(() => save('autoFetch', autoFetch), [autoFetch]);
  useEffect(() => save('conflictDetection', conflictDetection), [conflictDetection]);
  useEffect(() => save('initialsOnly', initialsOnly), [initialsOnly]);
  useEffect(() => save('toastPosition', toastPosition), [toastPosition]);
  useEffect(() => save('desktopNotifications', desktopNotifications), [desktopNotifications]);
  useEffect(() => save('toolbarLabels', toolbarLabels), [toolbarLabels]);
  useEffect(() => save('dateFormats', dateFormats), [dateFormats]);
  // `spellcheck` is inherited, so this covers every box that doesn't set its own.
  useEffect(() => {
    save('spellcheck', spellcheck);
    document.documentElement.spellcheck = spellcheck;
  }, [spellcheck]);
  useEffect(() => save('commitLoading', commitLoading), [commitLoading]);
  useEffect(() => {
    if (!diff) setSidebarOpen(false);
  }, [diff]);
  useEffect(() => {
    window.octa.setZoom(zoom);
    save('zoom', zoom);
  }, [zoom]);
  // The window chrome (title bar, menu bar) follows the theme too; that also
  // drives prefers-color-scheme, which reports the OS again once it's 'system'.
  useEffect(() => {
    save('theme', theme);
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
  useEffect(() => save('logo', logo), [logo]);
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

  const act = {
    undo: async () => {
      const h = history();
      const e = h.undo[h.undo.length - 1];
      if (!e) return;
      if (!sameHead(await headNow(), e.after)) {
        h.undo.pop();
        bumpHistory();
        toast(`Can't undo ${e.label}: the repository has changed since.`, 'error');
        return;
      }
      if (await run(`Undoing ${e.label}…`, e.undo, `Undid ${e.label}`)) {
        h.undo.pop();
        h.redo.push(e);
        bumpHistory();
      }
    },
    redo: async () => {
      const h = history();
      const e = h.redo[h.redo.length - 1];
      if (!e) return;
      if (!sameHead(await headNow(), e.before)) {
        h.redo.pop();
        bumpHistory();
        toast(`Can't redo ${e.label}: the repository has changed since.`, 'error');
        return;
      }
      if (await run(`Redoing ${e.label}…`, e.redo, `Redid ${e.label}`)) {
        h.redo.pop();
        h.undo.push(e);
        bumpHistory();
      }
    },

    fetch: () =>
      run(
        'Fetching…',
        async () => {
          const r = await api.git('fetch');
          noteFetch(r.fetched);
          if (r.failed.length)
            throw new Error(r.failed.map((f) => `Fetch failed for '${f.remote}': ${f.error}`).join('\n\n'));
        },
        'Fetched all remotes',
      ).then((ok) => {
        if (ok && githubRemotes) loadHosting();
        return ok;
      }),
    pull: async (mode = pullMode) => {
      if (status?.oid && !status.branch) {
        toast(`${PULL_MODES[mode]} is not available when in a detached HEAD state`, 'error');
        return false;
      }
      // Offer to add a remote or pick an upstream first.
      if (status?.branch && !status.upstream) {
        if (!refs?.remotes.length) {
          const add = await dialogs.confirm({
            title: 'No remotes',
            message: 'There are no remotes to pull from. Would you like to add one?',
            confirmLabel: 'Add Remote',
          });
          if (add) await act.addRemote();
          return false;
        }
        if (!(await act.setUpstream(status.branch))) return false;
      }
      const ok = await run(`${PULL_MODES[mode]}…`, () => api.git('pull', mode), 'Pull complete');
      // The pull fetched the upstream's remote.
      const remote = refs?.remote.find((b) => b.name === status?.upstream)?.remote;
      if (ok && remote) noteFetch([remote]);
      return ok;
    },
    push: async () => {
      setBusy('Pushing…');
      try {
        await api.git('push');
        toast('Push complete', 'success');
      } catch (e) {
        if (REJECTED.test(e.message)) {
          setBusy(null);
          const force = await dialogs.confirm({
            title: 'Push rejected',
            message: `The remote has commits you don't have.\n\nPull first, or force push (with lease) to overwrite the remote branch.\n\n${e.message}`,
            confirmLabel: 'Force push',
            danger: true,
          });
          if (force) await run('Force pushing…', () => api.git('push', true), 'Force push complete');
        } else {
          toast(e.message, 'error');
        }
      } finally {
        setBusy(null);
        refresh();
      }
    },
    terminal: () => api.openTerminal().catch((e) => toast(e.message, 'error')),
    // AI with the user's own key. Checks the setup first and
    // asks once before any code is sent to the provider.
    aiReady: async () => {
      let info;
      try {
        info = await api.settingsGet();
      } catch (e) {
        toast(e.message, 'error');
        return false;
      }
      const { ai, providers, keys } = info;
      const provider = providers[ai.provider];
      const openAiPrefs = async (title, message) => {
        if (await dialogs.confirm({ title, message, confirmLabel: 'Open Preferences' })) setPrefs('ai');
        return false;
      };
      if (!ai.enabled) return openAiPrefs('AI is turned off', 'Turn on AI features in Preferences > AI.');
      if (!keys[ai.provider] && !provider.optionalKey)
        return openAiPrefs(
          'No API key set',
          `Add your ${provider.label} API key in Preferences > AI to use this feature.`,
        );
      if (!provider.baseUrl && !ai.providers[ai.provider]?.baseUrl)
        return openAiPrefs('No URL set', `Set the ${provider.label} URL in Preferences > AI.`);
      if (!ai.consent) {
        const ok = await dialogs.confirm({
          title: 'Send code to an AI provider?',
          message: `To write the message, Git Octa sends the diff, the branch name and recent commit messages to ${provider.label} using your API key.\n\nAllow this? You can change it later in Preferences > AI.`,
          confirmLabel: 'Allow',
        });
        if (!ok) return false;
        await api.settingsUpdate({ ai: { consent: true } });
      }
      return true;
    },
    notify: (text) => toast(text),
    aiCommitMessage: async (amend) => {
      if (!(await act.aiReady())) return null;
      try {
        const r = await api.aiCommitMessage(amend);
        if (r.truncated) toast('The diff was too large for the model, so only its start was sent.', 'info');
        return r;
      } catch (e) {
        toast(`AI: ${e.message}`, 'error');
        return null;
      }
    },
    aiStashMessage: async () => {
      if (!(await act.aiReady())) return undefined;
      try {
        return (await api.aiStashMessage()).message;
      } catch (e) {
        toast(`AI: ${e.message}`, 'error');
        return undefined;
      }
    },
    // A message typed on the "// WIP" row names the stash
    // straight away; with none, ask for one (AI can write it).
    // One click: the commit summary and description are the
    // stash's message; with no summary it is "WIP on <branch>".
    stash: async () => {
      // A commit template ("chore: ") is not a name.
      const template = await api
        .repoSettings(repoPath)
        .then((r) => (r.template?.apply ? r.template : null))
        .catch(() => null);
      const named = wipMessage.trim() === (template?.summary?.trim() ?? '') ? '' : wipMessage.trim();
      const body = wipBody.trim() === (template?.body?.trim() ?? '') ? '' : wipBody.trim();
      const name = named || (status?.branch ? `WIP on ${status.branch}` : '');
      const message = [name, body].filter(Boolean).join('\n\n');
      if (await run('Stashing…', () => api.git('stashPush', message), name ? `Stashed "${name}"` : 'Changes stashed')) {
        if (named || body) {
          setWipMessage('');
          setWipBody('');
        }
      }
    },
    // Applying a named stash brings its name and description back to the
    // commit message, unless one is already typed. "WIP on …" isn't a name.
    restoreWipName: (s) => {
      const n = stashName(s?.message);
      if (!n || /^WIP on /.test(n) || wipMessage.trim()) return;
      setWipMessage(n);
      if (s.body && !wipBody.trim()) setWipBody(s.body);
    },
    pop: async () => {
      const top = data?.stashes[0];
      if (await run('Popping stash…', () => api.git('stashPop', 'stash@{0}'), 'Stash popped')) act.restoreWipName(top);
    },
    stashApply: async (s) => {
      if (await run('Applying stash…', () => api.git('stashApply', s.ref), 'Stash applied')) act.restoreWipName(s);
    },
    stashPop: async (s) => {
      if (await run('Popping stash…', () => api.git('stashPop', s.ref), 'Stash popped')) {
        act.restoreWipName(s);
        setSelection({ type: 'wip' });
      }
    },
    stashFiles: async (paths) => {
      const r = await dialogs.prompt({
        title: `Stash ${paths.length > 1 ? `${paths.length} files` : paths[0]}`,
        submitLabel: 'Stash',
        fields: [{ name: 'message', label: 'Message (optional)' }],
      });
      if (r)
        run(
          'Stashing…',
          () => api.git('stashFiles', paths, r.message.trim()),
          `Stashed ${paths.length > 1 ? `${paths.length} files` : paths[0]}`,
        );
    },
    stashRename: async (s) => {
      const r = await dialogs.prompt({
        title: 'Edit stash message',
        submitLabel: 'Save',
        fields: [{ name: 'message', label: 'Message', value: s.message.replace(/^(?:WIP on|On) [^:]+: /, '') }],
      });
      if (r?.message.trim()) act.stashRenameTo(s, r.message);
    },
    // The stash keeps its place (stash@{n}), so the selection stays on it.
    stashRenameTo: (s, message) =>
      run('Updating stash…', () => api.git('stashRename', s.ref, message.trim()), 'Stash message updated'),
    // From the conflict prevention popover: deal with the conflicts now.
    resolveTarget: async (method, target) => {
      const cur = status?.branch ?? 'HEAD';
      setSelection({ type: 'wip' });
      setDiff(null);
      if (method === 'merge')
        await run(`Merging ${target} into ${cur}…`, () => api.git('merge', target), `Merged ${target} into ${cur}`);
      else
        await run(`Rebasing ${cur} onto ${target}…`, () => api.git('rebase', target), `Rebased ${cur} onto ${target}`);
    },
    stashApplyFile: (s, path) =>
      run('Applying file…', () => api.git('stashApplyFile', s.ref, path), `Applied ${path} from ${s.ref}`),
    ignore: async (f, pattern) => {
      const tracked = f.status !== '?';
      const choice = await dialogs.choose({
        title: 'Ignore',
        message: `Add ${pattern} to .gitignore?${tracked ? `\n\n${f.path} is tracked; ignoring only affects files that aren't. "Ignore and Stop Tracking" also removes it from the repository (the file stays on disk).` : ''}`,
        choices: [
          { label: 'Ignore', value: 'ignore', primary: !tracked },
          ...(tracked ? [{ label: 'Ignore and Stop Tracking', value: 'untrack', primary: true }] : []),
        ],
      });
      if (choice)
        run(
          'Ignoring…',
          () => api.git('ignore', pattern, choice === 'untrack' ? [f.path] : []),
          `Added ${pattern} to .gitignore`,
        );
    },
    // "Ignore {0} files?"
    ignoreFiles: async (files) => {
      const tracked = files.filter((f) => f.status !== '?');
      const choice = await dialogs.choose({
        title: `Ignore ${files.length} files?`,
        message: `Add ${files.length} entries to .gitignore?${tracked.length ? `\n\n${tracked.length} of them are tracked; ignoring only affects files that aren't. "Ignore and Stop Tracking" also removes them from the repository (the files stay on disk).` : ''}`,
        choices: [
          { label: 'Ignore', value: 'ignore', primary: !tracked.length },
          ...(tracked.length ? [{ label: 'Ignore and Stop Tracking', value: 'untrack', primary: true }] : []),
        ],
      });
      if (choice) {
        run(
          'Ignoring…',
          () =>
            api.git(
              'ignore',
              files.map((f) => ignorePattern(f.path)),
              choice === 'untrack' ? tracked.map((f) => f.path) : [],
            ),
          `Added ${files.length} files to .gitignore`,
        );
      }
    },
    restoreFiles: async (sha, paths) => {
      if (!paths.length) return;
      const dirty = status
        ? paths.filter((p) => [...status.unstaged, ...status.staged, ...status.untracked].some((f) => f.path === p))
        : [];
      const ok = await dialogs.confirm({
        title: 'Restore files',
        message: `Restore ${paths.length} selected files to how they were in ${short(sha)}?${dirty.length ? ` Restoring the selected files will overwrite your local changes in ${dirty.length} files.` : ''}`,
        confirmLabel: 'Restore',
        danger: dirty.length > 0,
      });
      if (ok)
        run(
          'Restoring…',
          () => api.git('restoreFromCommit', sha, paths),
          `Restored ${paths.length} files from ${short(sha)}`,
        );
    },
    restoreFile: async (sha, path) => {
      const dirty = status && [...status.unstaged, ...status.staged, ...status.untracked].some((f) => f.path === path);
      const ok = await dialogs.confirm({
        title: 'Restore file',
        message: `Restore ${path} to how it was in ${short(sha)}?${dirty ? ' This will overwrite your local changes to it.' : ''}`,
        confirmLabel: 'Restore',
        danger: dirty,
      });
      if (ok) run('Restoring…', () => api.git('restoreFromCommit', sha, [path]), `Restored ${path} from ${short(sha)}`);
    },
    stashDrop: async (s) => {
      if (
        !(await dialogs.confirm({
          title: 'Delete stash',
          message: `Delete "${s.message}"? This cannot be undone.`,
          confirmLabel: 'Delete',
          danger: true,
        }))
      )
        return;
      if (await run('Deleting stash…', () => api.git('stashDrop', s.ref), 'Stash deleted'))
        setSelection({ type: 'wip' });
    },

    // The name is asked for inline, in the graph's branch column.
    createBranch: (start) => {
      setDiff(null);
      const wipVisible =
        !start &&
        status &&
        (status.staged.length || status.unstaged.length || status.untracked.length || status.conflicted.length);
      const sha = start ?? (wipVisible ? WIP : status?.oid);
      if (!sha) return;
      if (sha !== WIP) setFocus({ sha, n: Date.now() });
      setInline({ kind: 'create', sha, start: start ?? undefined });
    },
    doCreateBranch: async (n, start, checkout = true) => {
      await undoable(
        `create branch ${n}`,
        'Creating branch…',
        () => api.git('createBranch', n, start, checkout),
        `Created branch ${n}`,
        async (before) => {
          const sha = (await api.git('refs')).local.find((b) => b.name === n)?.sha;
          if (!sha) return null;
          return {
            undo: async () => {
              if (checkout) await goTo(before);
              await api.git('deleteBranch', n, true);
            },
            redo: () => api.git('createBranch', n, sha, checkout),
          };
        },
      );
    },
    checkout: (name, auto = false) =>
      undoable(
        `checkout ${name}`,
        `Checking out ${name}…`,
        () => smartCheckout(name, () => api.git('checkout', name), auto),
        `Checked out ${name}`,
        (before, after) => ({ undo: () => goTo(before), redo: () => goTo(after) }),
      ),
    checkoutRemote: (b, auto = false) => {
      const existed = refs?.local.some((l) => l.name === b.branch);
      return undoable(
        `checkout ${b.branch}`,
        `Checking out ${b.branch}…`,
        () => smartCheckout(b.branch, () => api.git('checkoutRemote', b.name, b.branch), auto),
        existed ? `Checked out ${b.branch}` : `Created ${b.branch} tracking ${b.name}`,
        (before, after) => ({
          undo: async () => {
            await goTo(before);
            if (!existed) await api.git('deleteBranch', b.branch, true);
          },
          redo: () => api.git('checkoutRemote', b.name, b.branch).then(() => goTo(after)),
        }),
      );
    },
    checkoutCommit: async (sha) => {
      const ok = await dialogs.confirm({
        title: 'Check out commit',
        message: `Check out ${short(sha)}? You'll be in "detached HEAD" state. Create a branch if you want to keep new commits.`,
        confirmLabel: 'Check out',
      });
      if (ok) {
        undoable(
          `checkout ${short(sha)}`,
          'Checking out…',
          () => smartCheckout(short(sha), () => api.git('checkoutDetached', sha)),
          `Checked out ${short(sha)}`,
          (before, after) => ({ undo: () => goTo(before), redo: () => goTo(after) }),
        );
      }
    },
    // "Merge X into Y" always makes a merge commit (the menu's
    // "Fast-forward" item is the other choice), and starts right away, with
    // no confirmation. For `into` other than the checked-out branch it merges
    // there and comes back (git.mergeInto).
    merge: async (name, into = status?.branch) => {
      const other = into && into !== status?.branch;
      // Preferences > Commit > Merge Behavior > Squash.
      const squash = await api
        .repoSettings(repoPath)
        .then((r) => !!r.squashMerge)
        .catch(() => false);
      if (other) {
        let result;
        if (
          !(await run(`Merging ${name} into ${into}…`, async () => {
            result = await api.git('mergeInto', name, into, squash);
          }))
        )
          return;
        if (result.conflict) {
          const stay = await dialogs.confirm({
            title: 'Merge conflicts',
            message: `Merge conflicts detected. To proceed with the merge, you must stash any changes and checkout branch ${into}. Do you want to do this now?`,
            confirmLabel: 'Yes',
          });
          if (!stay)
            run(
              'Aborting merge…',
              () => api.git('mergeIntoAbort', result.back, result.stashed),
              `Merge of ${name} into ${into} cancelled`,
            );
          else setSelection({ type: 'wip' });
        } else if (result.squashed) {
          if (!wipMessage.trim()) setWipMessage(`Merge branch '${name}' into ${into}`);
          setSelection({ type: 'wip' });
          toast(
            `Staged the changes from ${name} on ${into}; commit them to finish the merge.${result.stashed ? ` Your uncommitted changes are in the stash "${result.stashed}".` : ''}`,
            'success',
          );
        } else toast(`Merged ${name} into ${into}`, 'success');
        return;
      }
      if (!squash) {
        run(`Merging ${name}…`, () => api.git('merge', name, false, true), `Merged ${name}`);
        return;
      }
      if (
        await run(
          `Merging ${name}…`,
          () => api.git('merge', name, true),
          `Staged the changes from ${name}; commit them to finish the merge`,
        )
      ) {
        if (!wipMessage.trim()) setWipMessage(`Merge branch '${name}'`);
        setSelection({ type: 'wip' });
      }
    },
    renameBranch: async (name) => {
      const b = refs?.local.find((l) => l.name === name);
      if (b && data?.log.some((c) => c.sha === b.sha)) {
        setDiff(null);
        setFocus({ sha: b.sha, n: Date.now() });
        setInline({ kind: 'rename', name });
        return;
      }
      const r = await dialogs.prompt({
        title: `Rename ${name}`,
        submitLabel: 'Rename',
        fields: [{ name: 'name', label: 'New name', value: name }],
      });
      if (r?.name.trim()) act.doRename(name, r.name.trim());
    },
    doRename: (name, n) => {
      if (!n || n === name) return undefined;
      return undoable(
        `rename ${name}`,
        'Renaming…',
        () => api.git('renameBranch', name, n),
        `Renamed to ${n}`,
        () => ({ undo: () => api.git('renameBranch', n, name), redo: () => api.git('renameBranch', name, n) }),
      );
    },
    // `branch` (one dropped onto another) is checked out by the rebase.
    rebase: async (onto, branch = status?.branch, label = onto) => {
      const cur = branch ?? 'HEAD';
      const other = branch && branch !== status?.branch ? branch : undefined;
      if (
        await dialogs.confirm({
          title: 'Rebase',
          message: `Rebase ${cur} onto ${label}? Your commits on ${cur} will be replayed on top of ${label}.${other ? ` This checks out ${cur}.` : ''}`,
          confirmLabel: 'Rebase',
        })
      ) {
        run(`Rebasing ${cur} onto ${label}…`, () => api.git('rebase', onto, other), `Rebased ${cur} onto ${label}`);
      }
    },
    // With `ontoSha`, the commits after `base` move onto it
    // ("Interactive Rebase onto X > N selected commits").
    interactiveRebase: async (base, onto, branch = status?.branch, ontoSha) => {
      const name = branch ?? cur;
      const other = branch && branch !== status?.branch ? branch : undefined;
      let commits;
      try {
        commits = await api.git('rebaseCommits', base, other);
      } catch (e) {
        toast(e.message, 'error');
        return;
      }
      if (!commits.length) {
        toast(`${name} has no commits after ${onto} to rebase`);
        return;
      }
      const steps = await dialogs.custom(
        ({ close }) => <RebaseEditor commits={commits} branch={name} onto={onto} close={close} />,
        { wide: true },
      );
      if (steps)
        run(`Rebasing ${name}…`, () => api.git('rebaseInteractive', base, steps, other, ontoSha), `Rebased ${name}`);
    },
    // "Rebase onto X > N selected commits": only the commits after
    // `upstream` move onto `onto` (`git rebase --onto`).
    rebaseSelected: async (onto, upstream, count) => {
      const cur = status?.branch ?? 'HEAD';
      const ok = await dialogs.confirm({
        title: 'Rebase',
        message: `Rebase ${count} selected commits of ${cur} onto ${onto}? The commits below them stay where they are.`,
        confirmLabel: 'Rebase',
      });
      if (ok)
        run(
          `Rebasing ${count} commits onto ${onto}…`,
          () => api.git('rebase', onto, undefined, upstream),
          `Rebased ${count} commits onto ${onto}`,
        );
    },
    rebaseContinue: () => run('Continuing rebase…', () => api.git('rebaseContinue'), 'Rebase complete'),
    rebaseSkip: async () => {
      const ok = await dialogs.confirm({
        title: 'Skip commit',
        message:
          'Leave the commit being replayed out of the rebased branch? Any changes you made while resolving it are discarded.',
        confirmLabel: 'Skip Commit',
        danger: true,
      });
      if (ok) run('Skipping commit…', () => api.git('rebaseSkip'), 'Skipped commit');
    },
    // Fast-forward `branch` to `ref`; a branch that isn't checked out moves
    // without a checkout.
    fastForwardBranch: (branch, ref) =>
      branch === status?.branch
        ? act.fastForward(ref)
        : run(
            `Fast-forwarding ${branch}…`,
            () => api.git('fastForwardBranch', branch, ref),
            `Fast-forwarded ${branch} to ${ref}`,
          ),
    fastForward: (ref) =>
      undoable(
        `fast-forward to ${ref}`,
        `Fast-forwarding to ${ref}…`,
        () => api.git('fastForward', ref),
        `Fast-forwarded ${status?.branch} to ${ref}`,
        (before, after) => ({
          undo: () => api.git('reset', before.sha, 'hard'),
          redo: () => api.git('reset', after.sha, 'hard'),
        }),
      ),
    setUpstream: async (branch) => {
      const options = refs?.remote.map((r) => r.name) ?? [];
      const guess = options.find((o) => o.endsWith(`/${branch}`)) ?? `${defaultRemote() ?? 'origin'}/${branch}`;
      const r = await dialogs.prompt({
        title: `Set upstream for ${branch}`,
        message: `What remote/branch should "${branch}" push to and pull from?\n\n${options.length ? `Remote branches: ${options.join(', ')}` : 'This repository has no remote branches yet. Push the branch to create one.'}`,
        submitLabel: 'Set Upstream',
        fields: [{ name: 'upstream', label: 'Upstream branch', value: guess }],
      });
      if (!r?.upstream.trim()) return false;
      return run(
        'Setting upstream…',
        () => api.git('setUpstream', branch, r.upstream.trim()),
        `${branch} now tracks ${r.upstream.trim()}`,
      );
    },
    createPatch: async (c) => {
      try {
        const text = await api.git('formatPatch', c.sha);
        const where = await api.savePatch(text, `${short(c.sha)}-${c.subject.slice(0, 40)}.patch`);
        if (where) toast(`Saved patch to ${where}`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    editMessage: (sha = status?.oid) => {
      if (!sha) return;
      setDiff(null);
      selectSha(sha);
      setEditRequest(Date.now());
    },
    markConflicted: (paths) =>
      run(
        'Marking conflicted…',
        () => api.git('markConflicted', paths),
        `Marked ${paths.length > 1 ? `${paths.length} files` : paths[0]} conflicted`,
      ),
    markResolved: (paths) =>
      run(
        'Marking resolved…',
        () => api.git('stage', paths),
        paths.length > 1 ? 'Marked all conflicts resolved' : `Marked ${paths[0]} resolved`,
      ),
    deleteBranch: async (name) => {
      if (
        !(await dialogs.confirm({
          title: 'Delete branch',
          message: `Delete local branch ${name}?`,
          confirmLabel: 'Delete',
          danger: true,
        }))
      )
        return;
      const sha = refs?.local.find((b) => b.name === name)?.sha;
      const inverse = () =>
        sha
          ? { undo: () => api.git('createBranch', name, sha, false), redo: () => api.git('deleteBranch', name, true) }
          : null;
      const before = await headNow().catch(() => null);
      setBusy('Deleting branch…');
      try {
        await api.git('deleteBranch', name, false);
      } catch (e) {
        setBusy(null);
        if (!/not fully merged/.test(e.message)) {
          toast(e.message, 'error');
          refresh();
          return;
        }
        const force = await dialogs.confirm({
          title: 'Branch not merged',
          message: `${name} has commits that aren't merged anywhere. Delete it anyway? You can undo this right after.`,
          confirmLabel: 'Force delete',
          danger: true,
        });
        if (!force) {
          refresh();
          return;
        }
        try {
          await api.git('deleteBranch', name, true);
        } catch (e2) {
          toast(e2.message, 'error');
          refresh();
          return;
        }
      } finally {
        setBusy(null);
      }
      toast(`Deleted ${name}`, 'success');
      const inv = inverse();
      if (inv && before) {
        const h = history();
        h.undo = [...h.undo.slice(-49), { label: `delete ${name}`, before, after: before, ...inv }];
        h.redo = [];
        bumpHistory();
      }
      refresh();
    },
    deleteRemoteBranch: async (b) => {
      const ok = await dialogs.confirm({
        title: 'Delete remote branch',
        message: `Delete ${b.branch} from ${b.remote}? This affects everyone using that remote.`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (ok)
        run('Deleting remote branch…', () => api.git('deleteRemoteBranch', b.remote, b.branch), `Deleted ${b.name}`);
    },

    // "Create tag here" (a name) and "Create annotated tag here"
    // (a name and a message, signed when tag.gpgSign says so).
    createTag: async (sha = status?.oid, annotated = false) => {
      if (!sha) return;
      const r = await dialogs.prompt({
        title: `Create ${annotated ? 'annotated ' : ''}tag at ${short(sha)}`,
        message: 'Enter a name for the new tag:',
        submitLabel: annotated ? 'Create Annotated Tag' : 'Create Tag',
        fields: [
          { name: 'name', label: 'Tag name', placeholder: 'tag name' },
          ...(annotated
            ? [
                { name: 'message', type: 'textarea', label: 'Message:', placeholder: 'Annotation message' },
                { name: 'sign', type: 'checkbox', label: 'Sign tag', value: !!data?.signing?.signTags },
              ]
            : []),
        ],
      });
      const n = r?.name.trim();
      if (!n) return;
      if (annotated && !r.message.trim()) {
        toast('An annotated tag needs a message', 'error');
        return;
      }
      run(
        'Creating tag…',
        () => api.git('createTag', n, sha, annotated ? r.message.trim() : '', annotated ? r.sign : undefined),
        `Created ${annotated && r.sign ? 'signed ' : annotated ? 'annotated ' : ''}tag ${n}`,
      );
    },
    annotateTag: async (t) => {
      const r = await dialogs.prompt({
        title: `Annotate ${t.name}`,
        submitLabel: 'Annotate',
        fields: [
          { name: 'message', type: 'textarea', label: 'Message:', placeholder: 'Annotation message' },
          { name: 'sign', type: 'checkbox', label: 'Sign tag', value: !!data?.signing?.signTags },
        ],
      });
      if (r?.message.trim())
        run(
          'Annotating tag…',
          () => api.git('annotateTag', t.name, r.message.trim(), r.sign),
          `${t.name} is now an annotated tag`,
        );
    },
    // "Checkout the commit at {0}": detached, like any commit.
    checkoutTag: (t) =>
      undoable(
        `checkout ${t.name}`,
        `Checking out ${t.name}…`,
        () => smartCheckout(t.name, () => api.git('checkoutDetached', t.sha)),
        `Checked out the commit referenced by ${t.name}`,
        (before, after) => ({ undo: () => goTo(before), redo: () => goTo(after) }),
      ),
    pushTagTo: (name, remote) =>
      run(`Pushing tag ${name}…`, () => api.git('pushTag', remote, name), `Pushed ${name} to ${remote}`),
    pushTagAll: (name) => {
      const remotes = refs?.remotes.map((r) => r.name) ?? [];
      return run(
        `Pushing tag ${name}…`,
        async () => {
          for (const r of remotes) await api.git('pushTag', r, name);
        },
        `Pushed ${name} to ${remotes.length} remotes`,
      );
    },
    // `remote` null: every remote.
    deleteRemoteTag: async (name, remote = null) => {
      const remotes = remote ? [remote] : (refs?.remotes.map((r) => r.name) ?? []);
      const ok = await dialogs.confirm({
        title: 'Delete tag from remote',
        message: remote
          ? `This is a destructive operation, are you sure you want to delete "${name}" from "${remote}"?`
          : `This is a destructive operation, are you sure you want to delete "${name}" from your remote repos?`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      run(
        `Deleting tag ${name}…`,
        async () => {
          const failed = [];
          for (const r of remotes) {
            try {
              await api.git('deleteRemoteTag', r, name);
            } catch (e) {
              if (!/remote ref does not exist|unable to delete/i.test(e.message) || remote)
                failed.push(`${r}: ${e.message.split('\n')[0]}`);
            }
          }
          if (failed.length) throw new Error(`Delete Failed: ${name}\n${failed.join('\n')}`);
        },
        remote ? `Deleted ${name} from ${remote}` : `Deleted ${name} from all remotes`,
      );
    },
    signing: async () => {
      const initial = data?.signing ?? (await api.git('signingConfig'));
      const copyKey = async () => {
        try {
          await api.copy(await api.git('publicKey'));
          toast('Public key copied to clipboard', 'success');
        } catch (e) {
          toast(e.message, 'error');
        }
      };
      const r = await dialogs.custom(({ close }) => <SigningDialog initial={initial} close={close} onCopy={copyKey} />);
      if (r)
        run(
          'Saving signing settings…',
          () => api.git('setSigningConfig', r.values, r.global),
          `Saved commit signing settings${r.global ? '' : ' for this repository'}`,
        );
    },
    deleteTag: async (name) => {
      if (
        await dialogs.confirm({
          title: 'Delete tag',
          message: `Delete local tag ${name}?`,
          confirmLabel: 'Delete',
          danger: true,
        })
      ) {
        run('Deleting tag…', () => api.git('deleteTag', name), `Deleted tag ${name}`);
      }
    },
    // "Delete {0} and {1}": the local branch and its remote one.
    deleteBranchAndRemote: async (b, rb) => {
      const ok = await dialogs.confirm({
        title: 'Delete branches',
        message: `Delete local branch ${b.name} and ${rb.name}? Deleting ${rb.name} affects everyone using ${rb.remote}.`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      run(
        `Deleting ${b.name} and ${rb.name}…`,
        async () => {
          await api.git('deleteBranch', b.name, true);
          await api.git('deleteRemoteBranch', rb.remote, rb.branch);
        },
        `Deleted ${b.name} and ${rb.name}`,
      );
    },
    // "Delete {0} local branches" (also every branch in a folder). Branches
    // with unmerged commits are listed and deleted only after a second yes;
    // Undo brings them all back.
    deleteBranches: async (list, folder) => {
      const names = list.filter((b) => !b.current).map((b) => b.name);
      if (!names.length) {
        toast("The checked-out branch can't be deleted", 'error');
        return;
      }
      const ok = await dialogs.confirm({
        title: 'Delete branches',
        message: folder
          ? `This is a destructive operation, are you sure you want to delete ${names.length === 1 ? '1 local branch' : `${names.length} local branches`} in "${folder}"?`
          : `This is a destructive operation, are you sure you want to delete ${names.length} local branches?\n\n${names.join('\n')}`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      const shas = new Map(names.map((n) => [n, refs?.local.find((b) => b.name === n)?.sha]));
      const before = await headNow().catch(() => null);
      const deleted = [];
      const unmerged = [];
      setBusy('Deleting branches…');
      try {
        for (const n of names) {
          try {
            await api.git('deleteBranch', n, false);
            deleted.push(n);
          } catch (e) {
            if (/not fully merged/.test(e.message)) unmerged.push(n);
            else toast(`${n}: ${e.message}`, 'error');
          }
        }
      } finally {
        setBusy(null);
      }
      if (
        unmerged.length &&
        (await dialogs.confirm({
          title: 'Branches not merged',
          message: `${unmerged.join(', ')} ${unmerged.length === 1 ? 'has' : 'have'} commits that aren't merged anywhere. Delete ${unmerged.length === 1 ? 'it' : 'them'} anyway? You can undo this right after.`,
          confirmLabel: 'Force delete',
          danger: true,
        }))
      ) {
        for (const n of unmerged)
          await api
            .git('deleteBranch', n, true)
            .then(() => deleted.push(n))
            .catch((e) => toast(`${n}: ${e.message}`, 'error'));
      }
      if (deleted.length) {
        toast(`Deleted ${deleted.length === 1 ? deleted[0] : `${deleted.length} branches`}`, 'success');
        if (before) {
          const h = history();
          h.undo = [
            ...h.undo.slice(-49),
            {
              label: `delete ${deleted.length} branches`,
              before,
              after: before,
              undo: async () => {
                for (const n of deleted) await api.git('createBranch', n, shas.get(n), false);
              },
              redo: async () => {
                for (const n of deleted) await api.git('deleteBranch', n, true);
              },
            },
          ];
          h.redo = [];
          bumpHistory();
        }
      }
      refresh();
    },
    // "Pin to Left": one branch's line in the graph's first column.
    togglePin: (ref) => setRefView((v) => ({ ...v, pinned: v.pinned === ref ? null : ref })),
    toggleHideTags: () => setRefView((v) => ({ ...v, hideTags: !v.hideTags })),
    toggleHideStashes: () => setRefView((v) => ({ ...v, hideStashes: !v.hideStashes })),
    // Hide, show or solo several branches at once (full ref names).
    hideRefs: (list, hide) =>
      pickRefs((v) => ({
        ...v,
        hide: hide ? [...new Set([...v.hide, ...list])] : v.hide.filter((r) => !list.includes(r)),
        solo: v.solo.filter((r) => !list.includes(r)),
      })),
    soloRefs: (list, solo) =>
      pickRefs((v) => ({
        ...v,
        hide: v.hide.filter((r) => !list.includes(r)),
        solo: solo ? [...new Set([...v.solo, ...list])] : v.solo.filter((r) => !list.includes(r)),
      })),
    pushTag: (name) => {
      const remote = defaultRemote();
      if (!remote) return toast('This repository has no remotes', 'error');
      return act.pushTagTo(name, remote);
    },

    // Ask whether to commit the cherry-picked / reverted changes.
    cherryPick: async (c) => {
      const how = await dialogs.choose({
        title: 'Cherry pick commit',
        message: `Apply ${short(c.sha)} "${c.subject}" onto ${status?.branch ?? 'HEAD'}. Do you want to immediately commit the cherry picked changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        run(
          'Cherry-picking…',
          () => api.git('cherryPick', c.sha, c.parents.length > 1, how === 'stage'),
          how === 'stage' ? `Staged the changes from ${short(c.sha)}` : `Cherry-picked ${short(c.sha)}`,
        );
    },
    revert: async (c) => {
      const how = await dialogs.choose({
        title: 'Revert commit',
        message: `Undo the changes made by ${short(c.sha)} "${c.subject}". Do you want to immediately commit the reverted changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        run(
          'Reverting…',
          () => api.git('revert', c.sha, c.parents.length > 1, how === 'stage'),
          how === 'stage' ? `Staged the revert of ${short(c.sha)}` : `Reverted ${short(c.sha)}`,
        );
    },
    // Several selected commits (newest first, as in the graph).
    cherryPickMany: async (commits) => {
      if (commits.some((c) => c.parents.length > 1)) {
        toast('The selection contains merge commits; cherry pick those one at a time.', 'error');
        return;
      }
      const how = await dialogs.choose({
        title: `Cherry pick ${commits.length} commits`,
        message: `Apply ${commits.length} commits onto ${status?.branch ?? 'HEAD'}, oldest first. Do you want to immediately commit the cherry picked changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        run(
          'Cherry-picking…',
          () =>
            api.git(
              'cherryPickMany',
              [...commits].reverse().map((c) => c.sha),
              how === 'stage',
            ),
          how === 'stage'
            ? `Staged the changes from ${commits.length} commits`
            : `Cherry-picked ${commits.length} commits`,
        );
    },
    revertMany: async (commits) => {
      if (commits.some((c) => c.parents.length > 1)) {
        toast('The selection contains merge commits; revert those one at a time.', 'error');
        return;
      }
      const how = await dialogs.choose({
        title: `Revert ${commits.length} commits`,
        message: `Undo the changes made by ${commits.length} commits, newest first. Do you want to immediately commit the reverted changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        run(
          'Reverting…',
          () =>
            api.git(
              'revertMany',
              commits.map((c) => c.sha),
              how === 'stage',
            ),
          how === 'stage' ? `Staged the revert of ${commits.length} commits` : `Reverted ${commits.length} commits`,
        );
    },
    // Squash or drop the selected commits with an interactive rebase.
    rebaseSelection: async (commits, action) => {
      const oldest = commits[commits.length - 1];
      if (!oldest.parents.length) {
        toast("The repository's first commit can't be squashed or dropped.", 'error');
        return;
      }
      const base = oldest.parents[0];
      let steps;
      try {
        steps = planRebase(await api.git('rebaseCommits', base), new Set(commits.map((c) => c.sha)), action);
      } catch (e) {
        toast(e.message, 'error');
        return;
      }
      const n = commits.length;
      const ok = await dialogs.confirm({
        title: action === 'squash' ? `Squash ${n} commits` : `Drop ${n} commits`,
        message:
          action === 'squash'
            ? `Combine ${n} commits into one, keeping all their messages? This rewrites the history of ${cur}.`
            : `Remove ${n} commits and their changes from ${cur}? This rewrites its history.`,
        confirmLabel: action === 'squash' ? 'Squash' : 'Drop',
        danger: action === 'drop',
      });
      if (
        ok &&
        (await run(
          action === 'squash' ? 'Squashing…' : 'Dropping…',
          () => api.git('rebaseInteractive', base, steps),
          action === 'squash' ? `Squashed ${n} commits` : `Dropped ${n} commits`,
        ))
      ) {
        setSelection({ type: 'wip' });
      }
    },
    // "Move {0} commits up / down" past the neighbouring commit.
    moveCommits: async (commits, direction) => {
      const oldest = commits[commits.length - 1];
      // Moving down replays from below the commit under the selection.
      const under = direction === 'down' ? data?.log.find((c) => c.sha === oldest.parents[0]) : oldest;
      const base = under?.parents[0];
      if (!base) {
        toast(
          direction === 'down'
            ? 'There is no older commit on the branch to move the selection below.'
            : "The repository's first commit can't be moved.",
          'error',
        );
        return;
      }
      try {
        const steps = planMove(await api.git('rebaseCommits', base), new Set(commits.map((c) => c.sha)), direction);
        const n = commits.length;
        if (
          await run(
            `Moving ${n} commit${n > 1 ? 's' : ''}…`,
            () => api.git('rebaseInteractive', base, steps),
            `Moved ${n} commit${n > 1 ? 's' : ''} ${direction}`,
          )
        )
          setSelection({ type: 'wip' });
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    createPatches: async (commits) => {
      try {
        const text = await api.git(
          'formatPatches',
          [...commits].reverse().map((c) => c.sha),
        );
        const where = await api.savePatch(text, `${commits.length}-commits.patch`);
        if (where) toast(`Saved patch to ${where}`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    // --- sparse checkout ---
    sparseEdit: async () => {
      const cur = data?.sparse;
      const r = await dialogs.prompt({
        title: cur?.enabled ? 'Update sparse checkout paths' : 'Enable sparse checkout',
        message:
          'Only these folders and the files at the top of the repository are checked out. Other files stay in the repository but leave your working folder.',
        submitLabel: cur?.enabled ? 'Update' : 'Enable',
        fields: [
          {
            name: 'paths',
            type: 'textarea',
            label: 'Folders to include',
            value: (cur?.paths ?? []).join('\n'),
            placeholder: 'e.g.\nsrc/\ndocs/',
            help: 'One per line. In folder mode, leave empty for only the top-level files.',
          },
          {
            name: 'patterns',
            type: 'checkbox',
            label: 'Use patterns instead of folders (files and globs like /*.md, .gitignore syntax)',
            value: cur?.enabled ? !cur.cone : false,
          },
        ],
      });
      if (r)
        act.sparseSet(
          r.paths
            .split('\n')
            .map((p) => p.trim())
            .filter(Boolean),
          !r.patterns,
        );
    },
    sparseReapply: () =>
      run('Reapplying sparse checkout…', () => api.git('sparseReapply'), 'Sparse checkout reapplied'),
    sparseDisable: async () => {
      if (
        await dialogs.confirm({
          title: 'Disable sparse checkout',
          message: 'Disable sparse checkout and restore all files to the working directory?',
          confirmLabel: 'Disable',
        })
      ) {
        run(
          'Disabling sparse checkout…',
          () => api.git('sparseDisable'),
          'Sparse checkout disabled; all files are back',
        );
      }
    },
    // --- Gitflow ---
    gitflowInit: async () => {
      const cfg = data?.gitflow;
      const names = refs?.local.map((b) => b.name) ?? [];
      const master = cfg?.master || ['main', 'master'].find((n) => names.includes(n)) || status?.branch || 'main';
      const r = await dialogs.prompt({
        title: cfg?.initialized ? 'Update Gitflow Config' : 'Initialize Gitflow',
        message: cfg?.initialized
          ? 'Changing these prefixes will cause any existing branches with different prefixes to be ignored by Gitflow.'
          : 'Gitflow keeps finished work on main/master and ongoing work on develop, with feature, release and hotfix branches.',
        submitLabel: cfg?.initialized ? 'Update Gitflow Config' : 'Initialize Gitflow',
        fields: [
          { name: 'master', label: 'Main/Master branch', value: master },
          { name: 'develop', label: 'Develop branch', value: cfg?.develop || 'develop' },
          { name: 'feature', label: 'Feature prefix', value: cfg?.prefix.feature ?? 'feature/' },
          { name: 'release', label: 'Release prefix', value: cfg?.prefix.release ?? 'release/' },
          { name: 'hotfix', label: 'Hotfix prefix', value: cfg?.prefix.hotfix ?? 'hotfix/' },
          { name: 'support', label: 'Support prefix', value: cfg?.prefix.support ?? 'support/' },
          { name: 'versionTag', label: 'Version tag prefix', value: cfg?.versionTag ?? '' },
        ],
      });
      if (!r) return;
      act.gitflowSave({
        master: r.master.trim(),
        develop: r.develop.trim(),
        prefix: {
          feature: r.feature.trim(),
          release: r.release.trim(),
          hotfix: r.hotfix.trim(),
          support: r.support.trim(),
        },
        versionTag: r.versionTag.trim(),
      });
    },
    gitflowStart: async (kind) => {
      const Kind = kind[0].toUpperCase() + kind.slice(1);
      const support = kind === 'support';
      const r = await dialogs.prompt({
        title: `Start ${Kind}`,
        message: support
          ? 'A long-lived branch for maintaining an older version. Start it from a release tag (or any branch); support branches are not finished.'
          : `A new ${kind} branch from ${kind === 'hotfix' ? data.gitflow.master : data.gitflow.develop}.`,
        submitLabel: `Start ${Kind}`,
        fields: [
          {
            name: 'name',
            label: `${data.gitflow.prefix[kind]}`,
            placeholder: kind === 'feature' ? 'my-feature' : support ? '1.x' : '1.2.0',
          },
          ...(support
            ? [{ name: 'from', label: 'Start from (tag or branch)', value: refs?.tags[0]?.name ?? data.gitflow.master }]
            : []),
        ],
      });
      const n = r?.name.trim();
      if (n)
        run(
          `Starting ${kind}…`,
          () => api.git('gitflowStart', kind, n, support ? r.from.trim() || undefined : undefined),
          `Started ${kind}: '${n}'`,
        );
    },
    gitflowFinish: async (kind, label) => {
      const Kind = kind[0].toUpperCase() + kind.slice(1);
      const { develop, master, versionTag } = data.gitflow;
      const r = await dialogs.prompt({
        title: `Finish ${Kind}`,
        message:
          kind === 'feature'
            ? `Merge ${data.gitflow.prefix.feature}${label} into ${develop}.`
            : `Merge ${data.gitflow.prefix[kind]}${label} into ${master}, tag it ${versionTag}${label}, and merge it into ${develop}.`,
        submitLabel: `Finish ${Kind}`,
        fields: [
          ...(kind === 'feature'
            ? [{ name: 'rebase', type: 'checkbox', label: `Rebase on ${develop}`, value: false }]
            : [{ name: 'tagMessage', label: 'Tag message', value: `${Kind} ${label}` }]),
          { name: 'deleteBranch', type: 'checkbox', label: 'Delete branch', value: true },
        ],
      });
      if (!r) return;
      run(
        `Finishing ${kind}…`,
        () =>
          api.git('gitflowFinish', kind, label, {
            keepBranch: !r.deleteBranch,
            rebase: !!r.rebase,
            tagMessage: r.tagMessage ?? '',
          }),
        `Finished ${kind}: '${label}'`,
      );
    },
    reset: async (sha, mode) => {
      const messages = {
        soft: 'Keep all changes staged.',
        mixed: 'Keep all changes, unstaged.',
        hard: 'Discard all uncommitted changes. Commits after this one can be restored with Undo.',
      };
      const ok = await dialogs.confirm({
        title: `Reset ${status?.branch ?? 'HEAD'} to ${short(sha)} (${mode})`,
        message: messages[mode],
        confirmLabel: `Reset ${mode}`,
        danger: mode === 'hard',
      });
      if (ok) {
        undoable(
          `reset to ${short(sha)}`,
          'Resetting…',
          () => api.git('reset', sha, mode),
          `Reset to ${short(sha)}`,
          (before, after) =>
            before.sha
              ? { undo: () => api.git('reset', before.sha, mode), redo: () => api.git('reset', after.sha, mode) }
              : null,
        );
      }
    },
    copy: (text) =>
      api
        .copy(text)
        .then(() => toast('Copied to clipboard'))
        .catch((e) => toast(e.message, 'error')),
    // "Copy file contents to clipboard": `where` is 'worktree',
    // 'index' or a commit.
    copyFileContents: async (path, where = 'worktree') => {
      try {
        const f = await api.git('fileText', where, path);
        if (!f) throw new Error(`${path} doesn't exist there`);
        if (f.binary || f.tooLarge) throw new Error(`${path} is ${f.binary ? 'a binary file' : 'too large'}`);
        await api.copy(f.text);
        toast('Copied file contents to clipboard');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    showInFolder: (path = '') => api.showInFolder(path).catch((e) => toast(e.message, 'error')),
    saveFile: (path, text) => run('Saving…', () => api.git('saveFile', path, text), `Saved ${path}`),
    // "Create a file in this folder" / "Create File".
    createFile: async (folder = '') => {
      const r = await dialogs.prompt({
        title: folder ? `Create a file in ${folder}/` : 'Create File',
        submitLabel: 'Create File',
        fields: [
          { name: 'name', label: 'File name', placeholder: 'Enter a new file name', value: folder ? `${folder}/` : '' },
        ],
      });
      const name = r?.name.trim().replace(/^\/+/, '');
      if (!name) return;
      if (await run('Creating file…', () => api.git('createFile', name), `Created ${name}`)) {
        setSelection({ type: 'wip' });
        setDiff({ kind: 'wip', path: name, status: '?', mode: 'untracked', edit: true });
      }
    },
    // "Edit File": the File View of the working copy, editing.
    editFile: (path) => {
      setSelection({ type: 'wip' });
      setDiff({ kind: 'wip', path, status: 'M', mode: 'unstaged', edit: true });
    },
    deleteFile: async (path) => {
      if (
        await dialogs.confirm({
          title: 'Delete file',
          message: `This will delete the "${path}". Are you sure you want to continue?`,
          confirmLabel: 'Delete',
          danger: true,
        })
      ) {
        if ((await run('Deleting file…', () => api.git('deleteFile', path), `Deleted ${path}`)) && diff?.path === path)
          setDiff(null);
      }
    },
    // "Create Patch from changes in directory".
    folderPatch: async (folder, paths, staged) => {
      try {
        const text = await api.git('wipPatch', paths, staged);
        if (!text.trim()) {
          toast('No changes to put in a patch');
          return;
        }
        const where = await api.savePatch(text, `${folder.replace(/\//g, '-')}.patch`);
        if (where) toast(`Saved patch to ${where}`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    // "Add a new submodule".
    addSubmodule: async () => {
      const r = await dialogs.prompt({
        title: 'Add a new submodule',
        submitLabel: 'Add Submodule',
        fields: [
          { name: 'url', label: 'URL', placeholder: 'https://github.com/owner/repo.git' },
          { name: 'path', label: 'Path (optional)', placeholder: 'Defaults to the repository name' },
        ],
      });
      const url = r?.url.trim();
      if (url)
        run(
          'Adding submodule…',
          () => api.git('submoduleAdd', url, r.path.trim().replace(/\/+$/, '') || undefined),
          'Submodule Added',
        );
    },

    addRemote: async () => {
      const r = await dialogs.prompt({
        title: 'Add remote',
        submitLabel: 'Add Remote',
        fields: [
          { name: 'name', label: 'Name', value: refs?.remotes.length ? '' : 'origin' },
          { name: 'url', label: 'Pull URL', placeholder: 'git@github.com:you/repo.git' },
          { name: 'pushUrl', label: 'Push URL (optional)', placeholder: 'Same as the pull URL' },
        ],
      });
      const n = r?.name.trim();
      if (n && r.url.trim()) {
        run(
          'Adding remote…',
          async () => {
            await api.git('addRemote', n, r.url.trim());
            if (r.pushUrl.trim()) await api.git('setRemotePushUrl', n, r.pushUrl.trim());
          },
          `Added remote ${n}`,
        );
      }
    },

    // Pull Requests and GitHub Issues (left panel).
    openUrl: (url) => window.open(url, '_blank'),
    openIntegrations: () => setPrefs('integrations'),
    toast: (message) => toast(message, 'success'),
    toastError: (message) => toast(message, 'error'),
    // The Create Pull Request panel, over the graph.
    // `from` / `to` ({ remote, branch }) preset the dialog's head and base.
    createPullRequest: (branch = status?.branch, from, to) => {
      if (hosting?.remotes.length) setCreatingPr({ branch, from, to });
    },
    // A pull request or issue opens in the right panel; the pull request's
    // head commit is highlighted in the graph. Clicking it again closes it.
    selectPullRequest: (repo, number) => {
      if (selection.type === 'pr' && selection.remote === repo.remote && selection.number === number) {
        setSelection({ type: 'wip' });
        return;
      }
      const pr = hosting?.remotes.find((r) => r.remote === repo.remote)?.pulls.find((p) => p.number === number);
      setDiff(null);
      setSelection({ type: 'pr', remote: repo.remote, number, sha: pr?.head.sha });
      if (pr && data?.log.some((c) => c.sha === pr.head.sha)) setFocus({ sha: pr.head.sha, n: Date.now() });
    },
    selectIssue: (repo, number) => {
      if (selection.type === 'issue' && selection.remote === repo.remote && selection.number === number) {
        setSelection({ type: 'wip' });
        return;
      }
      setDiff(null);
      setSelection({ type: 'issue', remote: repo.remote, number });
    },
    refreshHosting: () => loadHosting(),
    saveHostingFilters: async (kind, filters) => {
      const [key, setting] = kind === 'pr' ? ['prFilters', 'pullRequests'] : ['issueFilters', 'issues'];
      setHosting((h) => h && { ...h, [key]: filters });
      try {
        await api.setRepoSettings({ [setting]: { filters } });
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    // The filter form: a name and a query. `filter` null creates one.
    editHostingFilter: async (kind, filters, filter = null) => {
      const what = kind === 'pr' ? 'Pull Request' : 'Issue';
      const r = await dialogs.prompt({
        title: `${filter ? 'Edit' : 'Create'} ${what} Filter`,
        submitLabel: filter ? 'Save' : 'Create Filter',
        fields: [
          {
            name: 'name',
            label: 'Filter name',
            value: filter?.name ?? '',
            placeholder: 'Enter a name for this filter',
          },
          {
            name: 'query',
            label: 'Filter',
            value: filter?.query ?? '',
            placeholder:
              kind === 'pr'
                ? 'Enter a query to filter pull requests, e.g. author:octocat label:bug'
                : 'Enter a query to filter issues, e.g. assignee:octocat label:bug',
          },
        ],
      });
      if (!r) return;
      const name = r.name.trim();
      const [, err] = parseQuery(r.query, kind);
      if (!name) {
        toast('Enter a name for this filter', 'error');
        return;
      }
      if (filters.some((f) => f.name === name && f.id !== filter?.id)) {
        toast('Duplicate filter name', 'error');
        return;
      }
      if (err) {
        toast(err.message, 'error');
        return;
      }
      const next = { id: filter?.id ?? `custom-${Date.now()}`, name, query: r.query.trim() };
      act.saveHostingFilters(kind, filter ? filters.map((f) => (f.id === filter.id ? next : f)) : [...filters, next]);
    },
    removeHostingFilter: async (kind, filters, filter) => {
      if (
        await dialogs.confirm({
          title: 'Remove filter',
          message: `Do you want to remove the "${filter.name}" filter?`,
          confirmLabel: 'Remove',
          danger: true,
        })
      ) {
        act.saveHostingFilters(
          kind,
          filters.filter((f) => f.id !== filter.id),
        );
      }
    },
    moveHostingFilter: (kind, filters, filter, by) => {
      const i = filters.findIndex((f) => f.id === filter.id);
      const next = [...filters];
      next.splice(i, 1);
      next.splice(Math.max(0, Math.min(filters.length - 1, i + by)), 0, filter);
      act.saveHostingFilters(kind, next);
    },
    // Check out a pull request's branch: from the remote it lives on, or, for
    // a fork, after adding that fork as a remote named after its owner.
    checkoutPullRequest: async (pr, repo) => {
      const headSlug = (pr.head.repo ?? repo.slug).toLowerCase();
      let remote = refs?.remotes.find((r) => slugOf(r.url)?.toLowerCase() === headSlug)?.name;
      if (!remote) {
        if (!pr.head.cloneUrl) {
          toast("The pull request's repository is private or was deleted", 'error');
          return;
        }
        remote = refs?.remotes.some((r) => r.name === pr.head.owner)
          ? `${pr.head.owner}-PR${pr.number}`
          : pr.head.owner;
        if (
          !(await run(
            `Adding remote ${remote}…`,
            () => api.git('addRemote', remote, pr.head.cloneUrl),
            `Added remote ${remote}`,
          ))
        )
          return;
      }
      const name = `${remote}/${pr.head.ref}`;
      if (
        !refs?.remote.some((b) => b.name === name) &&
        !(await run(`Fetching ${remote}…`, async () => {
          await api.git('fetchRemote', remote);
          noteFetch([remote]);
        }))
      )
        return;
      await act.checkoutRemote({ name, remote, branch: pr.head.ref });
    },
    issueBranch: async (issue) => {
      const r = await dialogs.prompt({
        title: 'Create a Branch for This Issue',
        submitLabel: 'Create branch',
        fields: [
          { name: 'name', label: 'Branch name', value: issueBranchName(issue), placeholder: 'Enter a branch name' },
        ],
      });
      if (r?.name.trim()) act.doCreateBranch(r.name.trim(), undefined, true);
    },
    // Hide / solo: the graph leaves branches out or shows only some.
    toggleHide: (ref) =>
      pickRefs((v) => ({
        hide: v.hide.includes(ref) ? v.hide.filter((r) => r !== ref) : [...v.hide, ref],
        solo: v.solo.filter((r) => r !== ref),
      })),
    toggleSolo: (ref) =>
      pickRefs((v) => ({
        hide: v.hide.filter((r) => r !== ref),
        solo: v.solo.includes(ref) ? v.solo.filter((r) => r !== ref) : [...v.solo, ref],
      })),
    showAllRefs: () => pickRefs(() => ({ hide: [], solo: [] })),
    toggleSmartBranches: () => setSmartBranches((on) => !on),
    lfsTrack: (pattern) =>
      run(
        'Tracking with LFS…',
        () => api.git('lfsTrack', pattern),
        `Git LFS now tracks ${pattern} (see .gitattributes)`,
      ),
    lfsUntrack: async (pattern) => {
      if (
        await dialogs.confirm({
          title: 'Stop tracking with LFS',
          message: `Remove ${pattern} from Git LFS tracking in .gitattributes? Files already committed stay in LFS.`,
          confirmLabel: 'Untrack',
        })
      ) {
        run('Updating .gitattributes…', () => api.git('lfsUntrack', pattern), `Git LFS no longer tracks ${pattern}`);
      }
    },
    lfsPull: () => run('Pulling LFS files…', () => api.git('lfsPull'), 'LFS files downloaded'),
    lfsCommand: (command) =>
      run(
        `LFS ${command}…`,
        () => api.git('lfsCommand', command),
        {
          fetch: 'LFS fetched successfully',
          checkout: 'LFS checkout successful',
          push: 'LFS pushed successfully',
          prune: 'LFS pruned successfully',
        }[command],
      ),
    lfsAddPattern: async () => {
      const r = await dialogs.prompt({
        title: 'Add tracking pattern',
        submitLabel: 'Track',
        fields: [{ name: 'pattern', label: 'Pattern', placeholder: 'Enter a pattern (e.g., *.zip)' }],
      });
      const pattern = r?.pattern.trim();
      if (pattern) act.lfsTrack(pattern);
    },
    // Preferences > Encoding, also picked from the diff header.
    setEncoding: async (enc) => {
      try {
        const cur = await api.repoSettings(repoPath);
        await api.setRepoSettings({ ...cur, encoding: enc }, repoPath);
        setEncoding(enc);
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    lfsInit: () => run('Initializing LFS…', () => api.git('lfsInit'), 'Git LFS is set up for this repository'),
    sparseSet: (paths, cone) =>
      run(
        'Updating sparse checkout…',
        () => api.git('sparseSet', paths, cone),
        paths.length
          ? `Sparse checkout: ${paths.length} ${cone ? 'folder' : 'pattern'}${paths.length > 1 ? 's' : ''}`
          : 'Sparse checkout: top-level files only',
      ),
    gitflowSave: (opts) =>
      run(
        'Setting up Gitflow…',
        () => api.git('gitflowInit', opts),
        data?.gitflow?.initialized ? 'Gitflow config updated' : 'Gitflow has been initialized',
      ),
    unshallow: () => run('Fetching full history…', () => api.git('unshallow'), 'Fetched the full history'),
    updateSubmodules: (paths) =>
      run(
        'Updating submodules…',
        () => api.git('submoduleUpdate', paths),
        paths?.length === 1 ? `Updated ${paths[0]}` : 'Submodules updated',
      ),
    openSubmodule: (p) => openPath(`${repoPath}/${p}`),
    selectSubmodule: (p) => {
      setSelection({ type: 'submodule', path: p });
      setDiff(null);
    },
    submoduleSetUrl: (m, url) =>
      run('Updating submodule…', () => api.git('submoduleSetUrl', m.path, url), `${m.name} now points to ${url}`),
    submoduleReset: async (m) => {
      const ok = await dialogs.confirm({
        title: 'Discard Submodule Changes',
        message: `Check out the commit this repository records for ${m.name} and discard its uncommitted changes and untracked files? This cannot be undone.`,
        confirmLabel: 'Discard',
        danger: true,
      });
      if (ok)
        run('Discarding submodule changes…', () => api.git('submoduleReset', m.path), `Discarded changes in ${m.name}`);
    },
    // The pending summary (the "// WIP" text) leads the commit message.
    submoduleCommit: async (m) => {
      const others = (status?.staged ?? []).filter((f) => f.path !== m.path && f.path !== '.gitmodules');
      if (
        others.length &&
        !(await dialogs.confirm({
          title: 'Commit Changes',
          message: 'You already have staged changes, would you like to commit these too?',
          confirmLabel: 'Yes',
        }))
      )
        return;
      if (await run('Committing…', () => api.git('submoduleCommit', m.path, wipMessage), `Committed ${m.name}`))
        setWipMessage('');
    },
    submoduleRemove: async (m) => {
      const choice = await dialogs.choose({
        title: 'Delete this submodule',
        message: `This is a destructive operation, are you sure you want to delete "${m.name}"? Its folder and local copy are removed.`,
        choices: [
          { label: 'Delete', value: 'delete', danger: true },
          { label: 'Delete and Commit', value: 'commit', danger: true },
        ],
      });
      if (!choice) return;
      if (
        await run(
          'Deleting submodule…',
          () => api.git('submoduleRemove', m.path, choice === 'commit'),
          `Deleted ${m.name}`,
        )
      )
        setSelection({ type: 'wip' });
    },
    openWorktree: (p) => openPath(p),
    // With no branch or commit: a new branch from HEAD ("Add a new worktree").
    createWorktree: async (branch, start = branch ? undefined : status?.oid) => {
      if (!branch && !start) {
        toast('Make a commit first, then add a worktree', 'error');
        return;
      }
      const parent = repoPath.slice(0, repoPath.lastIndexOf('/'));
      const base = (branch ?? short(start)).replace(/[^\w.-]+/g, '-');
      const exists = branch && refs?.local.some((b) => b.name === branch);
      const r = await dialogs.prompt({
        title: branch ? `Create worktree from ${branch}` : `Create worktree from ${short(start)}`,
        message: 'A worktree is a second working folder for this repository, with its own checked-out branch.',
        submitLabel: 'Create Worktree',
        fields: [
          ...(exists ? [] : [{ name: 'branch', label: 'New branch name', value: branch ?? '' }]),
          { name: 'dir', label: 'Folder', value: `${parent}/${repo.name}-${base}` },
          { name: 'open', type: 'checkbox', label: 'Open it in a new tab', value: true },
        ],
      });
      if (!r?.dir.trim()) return;
      const name = exists ? branch : r.branch.trim();
      if (!name) return;
      const ok = await run(
        'Creating worktree…',
        () => api.git('addWorktree', r.dir.trim(), name, !exists, exists ? undefined : start),
        `Created worktree at ${r.dir.trim()}`,
      );
      if (ok && r.open) openPath(r.dir.trim());
    },
    // `deleteBranch`: also delete its branch ('local'), and the branch's
    // upstream on its remote too ('remote').
    removeWorktree: async (w, deleteBranch) => {
      const upstream =
        deleteBranch === 'remote'
          ? refs?.remote.find((r) => r.name === refs?.local.find((b) => b.name === w.branch)?.upstream)
          : null;
      const what = !deleteBranch
        ? `Its folder is deleted; the branch ${w.branch ?? ''} is kept.`
        : upstream
          ? `Its folder and the branch ${w.branch} are deleted, and ${upstream.name} is deleted from ${upstream.remote}.`
          : `Its folder and the branch ${w.branch} are deleted.`;
      const ok = await dialogs.confirm({
        title: 'Remove worktree',
        message: `Remove the worktree at ${w.path}? ${what}`,
        confirmLabel: 'Remove',
        danger: true,
      });
      if (!ok) return;
      let removed = false;
      try {
        setBusy('Removing worktree…');
        await api.git('removeWorktree', w.path, false);
        removed = true;
      } catch (e) {
        setBusy(null);
        if (!/contains modified or untracked files|is dirty|is locked/.test(e.message)) {
          toast(e.message, 'error');
          refresh();
          return;
        }
        const locked = /is locked/.test(e.message);
        if (
          await dialogs.confirm({
            title: locked ? 'Worktree is locked' : 'Worktree has changes',
            message: locked
              ? `${w.path} is locked${w.lockReason ? ` (${w.lockReason})` : ''}. Remove it anyway?`
              : `${w.path} has uncommitted changes. Remove it anyway? They will be lost.`,
            confirmLabel: 'Force Remove',
            danger: true,
          })
        )
          removed = !!(await run('Removing worktree…', () => api.git('removeWorktree', w.path, true)));
      } finally {
        setBusy(null);
      }
      if (!removed) {
        refresh();
        return;
      }
      toast(`Removed worktree ${w.path}`, 'success');
      if (deleteBranch && w.branch) {
        try {
          await api.git('deleteBranch', w.branch, false);
        } catch (e) {
          if (!/not fully merged/.test(e.message)) {
            toast(e.message, 'error');
            refresh();
            return;
          }
          if (
            !(await dialogs.confirm({
              title: 'Branch not merged',
              message: `${w.branch} has commits that aren't merged anywhere. Delete it anyway?`,
              confirmLabel: 'Force delete',
              danger: true,
            }))
          ) {
            refresh();
            return;
          }
          if (!(await run('Deleting branch…', () => api.git('deleteBranch', w.branch, true)))) return;
        }
        toast(`Deleted ${w.branch}`, 'success');
        if (upstream)
          await run(
            'Deleting remote branch…',
            () => api.git('deleteRemoteBranch', upstream.remote, upstream.branch),
            `Deleted ${upstream.name}`,
          );
      }
      refresh();
    },
    lockWorktree: async (w) => {
      const r = await dialogs.prompt({
        title: 'Lock this worktree',
        message: 'A locked worktree is kept by "Prune worktrees", say while its drive is unplugged.',
        submitLabel: 'Lock',
        fields: [{ name: 'reason', label: 'Reason (optional)', placeholder: 'Why it is locked' }],
      });
      if (r) run('Locking worktree…', () => api.git('lockWorktree', w.path, r.reason), `Locked ${w.path}`);
    },
    unlockWorktree: (w) => run('Unlocking worktree…', () => api.git('unlockWorktree', w.path), `Unlocked ${w.path}`),
    pruneWorktrees: () => run('Pruning worktrees…', () => api.git('pruneWorktrees'), 'Pruned worktrees'),
    fetchRemote: (name) =>
      run(
        `Fetching ${name}…`,
        async () => {
          await api.git('fetchRemote', name);
          noteFetch([name]);
        },
        `Fetched ${name}`,
      ),
    pushTo: (remote, branch, dest = branch) =>
      run(
        `Pushing ${branch} to ${remote}/${dest}…`,
        () => api.git('pushTo', remote, branch, dest),
        `Pushed ${branch} to ${remote}/${dest}`,
      ),
    // Edit Remote: a pull URL and, if it differs, a push URL.
    editRemote: async (r) => {
      const v = await dialogs.prompt({
        title: `Edit ${r.name}`,
        submitLabel: 'Save',
        fields: [
          { name: 'url', label: 'Pull URL', value: r.url },
          {
            name: 'pushUrl',
            label: 'Push URL',
            value: r.pushUrl ?? '',
            placeholder: 'Same as the pull URL',
            help: 'Leave empty to push to the pull URL.',
          },
        ],
      });
      if (!v?.url.trim()) return;
      const url = v.url.trim();
      const pushUrl = v.pushUrl.trim() === url ? '' : v.pushUrl.trim();
      if (url === r.url && pushUrl === (r.pushUrl ?? '')) return;
      run(
        'Updating remote…',
        async () => {
          if (url !== r.url) await api.git('setRemoteUrl', r.name, url);
          if (pushUrl !== (r.pushUrl ?? '') || url !== r.url) await api.git('setRemotePushUrl', r.name, pushUrl);
        },
        pushUrl ? `${r.name} pulls from ${url} and pushes to ${pushUrl}` : `${r.name} now points to ${url}`,
      );
    },
    removeRemote: async (name) => {
      if (
        await dialogs.confirm({
          title: 'Remove remote',
          message: `Remove remote ${name}? Its remote-tracking branches will be removed locally.`,
          confirmLabel: 'Remove',
          danger: true,
        })
      ) {
        run('Removing remote…', () => api.git('removeRemote', name), `Removed ${name}`);
      }
    },

    stage: async (paths) => (await settleEditor(paths)) && run('Staging…', () => api.git('stage', paths)),
    unstage: (paths) => run('Unstaging…', () => api.git('unstage', paths)),
    stageAll: async () => (await settleEditor(null)) && run('Staging…', () => api.git('stageAll')),
    // The file being edited in File View: { path, dirty(), save() }.
    trackEditor: (entry, old) => {
      if (entry || editorRef.current === old) editorRef.current = entry;
    },
    // Saving a file that changed on disk since editing started.
    askOverwrite: (path) =>
      dialogs.choose({
        title: `Save ${path}?`,
        message: `The file has been modified outside of Git Octa. Do you want to discard your changes, or overwrite the file?`,
        choices: [
          { label: 'Discard these changes', value: 'discard' },
          { label: 'Save and overwrite', value: 'overwrite', primary: true },
        ],
      }),
    unstageAll: () => run('Unstaging…', () => api.git('unstageAll')),
    discard: async (f) => {
      const untracked = f.status === '?';
      const ok = await dialogs.confirm({
        title: 'Discard changes',
        message: untracked
          ? `Delete the untracked file ${f.path}? This cannot be undone.`
          : `Discard unstaged changes to ${f.path}? This cannot be undone.`,
        confirmLabel: 'Discard',
        danger: true,
      });
      if (ok) run('Discarding…', () => api.git('discard', [f.path], untracked));
    },
    discardFiles: async (files) => {
      const ok = await dialogs.confirm({
        title: 'Discard changes',
        message: `This will permanently discard unstaged changes to the ${files.length} selected files${files.some((f) => f.status === '?') ? ' and delete the untracked ones' : ''}. Are you sure you want to continue?`,
        confirmLabel: 'Discard',
        danger: true,
      });
      if (!ok) return;
      const untracked = files.filter((f) => f.status === '?').map((f) => f.path);
      const tracked = files.filter((f) => f.status !== '?').map((f) => f.path);
      run(
        'Discarding…',
        async () => {
          if (tracked.length) await api.git('discard', tracked, false);
          if (untracked.length) await api.git('discard', untracked, true);
        },
        `Discarded changes to ${files.length} files`,
      );
    },
    discardAll: async () => {
      const ok = await dialogs.confirm({
        title: 'Discard all changes',
        message:
          'This reverts every unstaged change and deletes all untracked files. Staged changes are kept. This cannot be undone.',
        confirmLabel: 'Discard all',
        danger: true,
      });
      if (ok) run('Discarding…', () => api.git('discardAll'), 'Discarded unstaged changes');
    },
    applyPatch: (patch, opts) => run('Applying…', () => api.git('applyPatch', patch, opts)),
    // "Revert This Hunk" on a commit's diff.
    revertHunk: (patch) =>
      run(
        'Reverting hunk…',
        () => api.git('applyPatch', patch, { cached: false, reverse: true }),
        'Hunk reverted in the working copy',
      ),
    discardHunk: async (patch, what = 'this hunk') => {
      if (
        await dialogs.confirm({
          title: 'Discard changes',
          message: `Discard ${what} from the working copy? This cannot be undone.`,
          confirmLabel: 'Discard',
          danger: true,
        })
      ) {
        run('Discarding…', () => api.git('applyPatch', patch, { cached: false, reverse: true }));
      }
    },
    commit: async (message, amend, push, noVerify, sign) => {
      const ok = await undoable(
        amend ? 'amend' : 'commit',
        amend ? 'Amending…' : 'Committing…',
        () => api.git('commit', message, amend, noVerify, sign),
        amend ? 'Commit amended' : 'Committed',
        (before, after) =>
          before.sha
            ? { undo: () => api.git('reset', before.sha, 'soft'), redo: () => api.git('reset', after.sha, 'soft') }
            : null,
      );
      if (ok && push) await act.push();
      return ok;
    },
    // Reword any commit on the branch; trees don't change, so a soft reset
    // undoes it.
    reword: async (sha, message) => {
      let next = null;
      const ok = await undoable(
        'reword',
        'Updating message…',
        async () => {
          next = await api.git('rewordCommit', sha, message);
        },
        'Commit message updated',
        (before, after) => ({
          undo: () => api.git('reset', before.sha, 'soft'),
          redo: () => api.git('reset', after.sha, 'soft'),
        }),
      );
      // Rewording creates a new commit; keep the panel on it.
      if (ok && next) setSelection({ type: 'commit', sha: next });
      return ok;
    },
    // "Regroup commits with AI": the AI regroups the commits'
    // changes (`commits` newest first, one after another) into new commits,
    // reviewed in the regroup dialog before anything changes.
    regroup: async (commits) => {
      if (!(await act.aiReady())) return;
      const n = commits.length;
      const newest = commits[0].sha;
      const oldest = commits[n - 1].sha;
      let res;
      setBusy(`Regrouping ${n === 1 ? 'commit' : `${n} commits`} with AI…`);
      try {
        res = await api.aiRegroup(newest, oldest);
      } catch (e) {
        toast(`AI: ${e.message}`, 'error');
        return;
      } finally {
        setBusy(null);
      }
      const planned = await dialogs.custom(({ close }) => <RegroupDialog result={res} close={close} />, { wide: true });
      if (!planned) return;
      const ok = await undoable(
        'regroup',
        'Creating commits…',
        () => api.git('regroupApply', { head: res.plan.head, newest, oldest, commits: planned }),
        `Regrouped into ${planned.length} commit${planned.length === 1 ? '' : 's'}`,
        (before, after) => ({
          undo: () => api.git('reset', before.sha, 'soft'),
          redo: () => api.git('reset', after.sha, 'soft'),
        }),
      );
      if (ok) setSelection({ type: 'wip' });
    },
    openFile: (file) => api.openFile(file).catch((e) => toast(e.message, 'error')),
    // "Open in external diff tool": `at` is 'unstaged', 'staged'
    // or a commit. The tool runs on its own; nothing waits for it to close.
    difftool: (path, at) => {
      api.git('difftool', path, at).catch((e) => toast(e.message, 'error'));
    },
    openRepoInEditor: () => api.openRepoInEditor().catch((e) => toast(e.message, 'error')),
    resolveOurs: (path) => run('Resolving…', () => api.git('resolveOurs', path), `Kept the current version of ${path}`),
    resolveTheirs: (path) =>
      run('Resolving…', () => api.git('resolveTheirs', path), `Took the incoming version of ${path}`),
    abort: async (kind) => {
      if (
        await dialogs.confirm({
          title: `Abort ${kind}`,
          message: `Abort the ${kind} and return to the state before it started?`,
          confirmLabel: 'Abort',
          danger: true,
        })
      ) {
        run('Aborting…', () => api.git('abort', kind), `Aborted ${kind}`);
      }
    },
  };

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
  }, [searchOpen]);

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

  const selectSha = (sha) => {
    setSelection({ type: 'commit', sha });
    setFocus({ sha, n: Date.now() });
    setDiff(null);
  };

  const openMenu = (e, items) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  const menuBelow = (e, items) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4, items });
  };

  const cur = status?.branch ?? 'HEAD';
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
