import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { short } from './util.js';
import { useDialogs } from './components/Dialogs.jsx';
import Dashboard from './components/Dashboard.jsx';
import TabBar from './components/TabBar.jsx';
import Toolbar from './components/Toolbar.jsx';
import Sidebar from './components/Sidebar.jsx';
import Graph, { GraphSkeleton } from './components/Graph.jsx';
import DiffView from './components/DiffView.jsx';
import ContextMenu from './components/ContextMenu.jsx';
import Picker from './components/Picker.jsx';
import StatusBar from './components/StatusBar.jsx';
import DetailsPanel from './components/DetailsPanel.jsx';
import SearchBar from './components/SearchBar.jsx';
import { CloneDialog, CreatePullRequest, InitDialog, Preferences } from './components/LazyPanels.js';
import Toasts from './components/Toasts.jsx';
import Splitter from './components/Splitter.jsx';
import { MIN_CENTER, RAIL, fitPanels } from './layout.js';
import CommandPalette from './components/CommandPalette.jsx';
import { openReport, reportSent } from './components/ReportDialog.jsx';
import ConflictDetection from './components/ConflictDetection.jsx';
import { AvatarContext } from './components/Avatar.jsx';
import { ENCODINGS } from './encodings.js';
import commitActions from './actions/commits.jsx';
import branchActions from './actions/branches.jsx';
import tagActions from './actions/tags.js';
import remoteActions from './actions/remotes.js';
import stashActions from './actions/stash.js';
import recoveryActions from './actions/recovery.js';
import bisectActions from './actions/bisect.js';
import fileActions from './actions/files.js';
import conflictActions, { isDeleteConflict } from './actions/conflicts.jsx';
import hostingActions from './actions/hosting.js';
import graphViewActions from './actions/graph-view.js';
import lfsActions from './actions/lfs.js';
import sparseActions from './actions/sparse.js';
import gitflowActions from './actions/gitflow.js';
import submoduleActions from './actions/submodules.js';
import worktreeActions from './actions/worktrees.js';
import systemActions from './actions/system.js';
import refMenus from './menus/refs.js';
import commitMenus from './menus/commits.js';
import fileMenus from './menus/files.js';
import repoMenus from './menus/repo.js';
import hostingMenus from './menus/hosting.js';
import menuItems from './menus/items.js';
import appCommands from './commands.jsx';
import useShortcuts from './hooks/useShortcuts.js';
import usePreferences from './hooks/usePreferences.js';
import useSelection from './hooks/useSelection.js';
import { useAgentTasks, useBisect, useCommitStats, useWindowWidth, useWipDraft } from './hooks/useRepoExtras.js';
import { useAskpassPrompt, usePendingReports } from './hooks/useMainPrompts.js';
import useToasts from './hooks/useToasts.js';
import useReleaseNote from './hooks/useReleaseNote.js';
import useUpdates from './hooks/useUpdates.js';
import useHosting from './hooks/useHosting.js';
import useAutoFetch from './hooks/useAutoFetch.js';
import useTabs from './hooks/useTabs.js';
import historyRules from './history-rules.js';
import useCommitSearch from './hooks/useCommitSearch.js';
import useRepoData from './hooks/useRepoData.js';
import actionRunner from './actions/runner.js';
import { explainGitError } from './git-errors.js';
import { CreatePullRequestSkeleton, PreferencesSkeleton } from './components/PanelSkeletons.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import BisectBar from './components/BisectBar.jsx';

const ACTIONS = [
  commitActions,
  branchActions,
  tagActions,
  remoteActions,
  stashActions,
  recoveryActions,
  bisectActions,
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

const MENUS = [refMenus, commitMenus, fileMenus, repoMenus, hostingMenus];

// Adds `more` to `into`. A name two modules define would quietly replace the
// first, so it throws, as main does for git operations (electron/git.js).
function addOnce(into, more, what) {
  for (const [name, value] of Object.entries(more)) {
    if (Object.hasOwn(into, name)) throw new Error(`${what} ${name} is defined twice`);
    into[name] = value;
  }
}

export default function App() {
  const dialogs = useDialogs();
  const [recent, setRecent] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [busy, setBusy] = useState(null);
  // How many network commands the user started are running (they can be cancelled).
  const [networkRuns, setNetworkRuns] = useState(0);
  useEffect(() => window.octa.onGitNetwork(setNetworkRuns), []);
  const [menu, setMenu] = useState(null);
  const [picker, setPicker] = useState(null);
  const [prefs, setPrefs] = useState(null);
  const [palette, setPalette] = useState(null);
  // Bumped when Preferences closes, so panels re-read per-repository settings.
  const [prefsEpoch, setPrefsEpoch] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const loadingMoreRef = useRef(false);
  const [encoding, setEncoding] = useState('utf-8');
  const [inline, setInline] = useState(null);
  const [editRequest, setEditRequest] = useState(0);
  const [version, setVersion] = useState('');
  const [, setHistoryTick] = useState(0);
  const histories = useRef(new Map());
  const appRef = useRef(null);
  const fileNavRef = useRef(null);

  const p = usePreferences();
  const {
    columns,
    setColumns,
    autoFocusBranches,
    setAutoFocusBranches,
    graphHover,
    fileView,
    setFileView,
    diffView,
    setDiffView,
    diffWrap,
    setDiffWrap,
    ignoreWs,
    setIgnoreWs,
    aliases,
    setAliases,
    detailsHidden,
    setDetailsHidden,
    panelWidths,
    setPanelWidths,
    editor,
    setEditor,
    rememberTabs,
    pullMode,
    setPullMode,
    pushAfterCommit,
    setPushAfterCommit,
    sidebarCollapsed,
    setSidebarCollapsed,
    gravatar,
    setGravatar,
    githubAvatars,
    initialsOnly,
    toastPosition,
    desktopNotifications,
    toolbarLabels,
    autoFetch,
    conflictDetection,
    commitLoading,
    setCommitLoading,
    zoom,
    setZoom,
    setZoomState,
    theme,
    setTheme,
    logoVariant,
  } = p;
  const {
    selection,
    setSelection,
    diff,
    setDiff,
    setFileCursor,
    focus,
    setFocus,
    resetView,
    selectSha,
    selectFromGraph,
    panelDiff,
    fileKey,
  } = useSelection();
  const { commitStats, needStats } = useCommitStats();
  const windowW = useWindowWidth();

  const tabState = useTabs(rememberTabs);
  const {
    tabs,
    groups,
    visibleTabs,
    activeTab,
    closedTabs,
    activate,
    addTab,
    closeTab,
    closeTabs,
    showRepo,
    clearRepo,
  } = tabState;
  const repo = activeTab?.path ? { path: activeTab.path, name: activeTab.name } : null;
  const repoPath = repo?.path ?? null;
  useEffect(() => {
    if (!repoPath) return;
    api
      .repoSettings(repoPath)
      .then((r) => setEncoding(r.encoding || 'utf-8'))
      .catch(() => setEncoding('utf-8'));
  }, [repoPath, prefsEpoch]);
  const wip = useWipDraft(repoPath);
  const { wipMessage, setWipMessage, wipBody, setWipBody } = wip;

  useEffect(() => {
    if (!diff) setSidebarOpen(false);
  }, [diff]);
  useEffect(() => {
    api
      .version()
      .then(setVersion)
      .catch(() => {});
  }, []);

  // --- feedback --------------------------------------------------------

  const { toasts, toast, dismissToast, holdToast, note } = useToasts(desktopNotifications);
  const updates = useUpdates(toast, desktopNotifications);
  useReleaseNote(toast, desktopNotifications);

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

  const openPaths = useMemo(() => tabs.map((t) => t.path).filter(Boolean), [tabs]);
  const { data, refresh, refreshing, repoRef, refView, refViewRef, setRefView, commitLoadingRef, logLimitRef } =
    useRepoData({
      repoPath,
      openPaths,
      commitLoading,
      toast,
      loadRecent,
      clearRepo,
      resetView,
    });

  // Staging a file (or everything) while File View has unsaved edits to it:
  // save first, stage what is on disk, or cancel (false).
  const editorRef = useRef(null);
  const settleEditor = async (paths) => {
    const e = editorRef.current;
    if (!e?.dirty() || (paths && !paths.includes(e.path))) return true;
    const choice = await dialogs.choose({
      title: `Unsaved changes in ${e.path}`,
      message:
        'This file has edits that are not saved yet. Save them and stage the file, or stage the version on disk?',
      choices: [
        { label: 'Stage the saved version', value: 'saved' },
        { label: 'Save and stage', value: 'save', primary: true },
      ],
    });
    if (choice === 'save') return e.save();
    return choice === 'saved';
  };

  // Showing or hiding branches by hand: Auto-Focus Branches stops.
  const pickRefs = (fn) => {
    if (refViewRef.current.auto) setAutoFocusBranches(false);
    setRefView((v) => ({ ...fn(v), auto: false }));
  };

  const { hosting, hostingLoading, setHosting, creatingPr, setCreatingPr, hostedRemotes, loadHosting } = useHosting({
    data,
    repoPath,
    openPaths,
    repoRef,
    prefsEpoch,
  });

  // Auto-Focus Branches: focus on the branches it picks whenever HEAD, the
  // branches or the current branch's pull request change. Turned off, it
  // drops the focus it made (in this repository when it is opened).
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
    if (!autoFocusBranches) {
      if (refViewRef.current.auto) setRefView(() => ({ hide: [], focus: [], auto: false }));
      return undefined;
    }
    if (!headBranch) return undefined;
    let stale = false;
    api
      .git('autoFocusBranches', prBase)
      .then((list) => {
        const v = refViewRef.current;
        if (stale || repoRef.current !== repoPath || !list.length) return;
        if (v.auto && !v.hide.length && v.focus.length === list.length && list.every((r) => v.focus.includes(r)))
          return;
        setRefView(() => ({ hide: [], focus: list, auto: true }));
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [autoFocusBranches, repoPath, headBranch, prBase, branchNames]); // eslint-disable-line react-hooks/exhaustive-deps

  const { noteFetch, remoteFetchFailed } = useAutoFetch({
    autoFetch,
    repoPath,
    repoRef,
    refs: data?.refs,
    refresh,
    hostedRemotes,
    loadHosting,
  });

  useAskpassPrompt(dialogs);

  // --- tabs ------------------------------------------------------------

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

  // A failed action's toast: common git errors in plain words with a button
  // that fixes them (git-errors.js), git's own text under Show details.
  // One Git Octa can't explain may be reported (Preferences > Privacy): a
  // Report… button, or straight away when the user chose not to be asked.
  const errorToast = (e) => {
    const x = explainGitError(e.message);
    if (!x) {
      const offer = e.report;
      if (offer && !offer.ask)
        api
          .reportSend(offer.id)
          .then((r) => reportSent(toast, r.reportId, { quiet: true }))
          .catch(() => {});
      return toast(
        e.message,
        e.message === 'Cancelled' ? 'info' : 'error',
        offer?.ask ? { action: { label: 'Report…', run: () => openReport({ dialogs, toast, id: offer.id }) } } : {},
      );
    }
    const fixes = {
      removeLock: () =>
        withBusy('Removing the lock…', async () => {
          await api.git('removeIndexLock');
          toast('Removed the lock file. Try again.', 'success', { pop: true });
          refresh();
        }),
      trustFolder: (dir) =>
        withBusy('Trusting the folder…', async () => {
          await api.trustFolder(dir);
          toast(`Git now trusts ${dir}.`, 'success', { pop: true });
          if (!repoPath) openPath(dir);
          else refresh();
        }),
      prefs: (section) => setPrefs(section),
      pullMerge: () => act.pull('ff'),
      stash: () => act.stash(),
    };
    const fix = x.action && fixes[x.action.id];
    return toast(x.text, 'error', {
      details: e.message,
      action: fix && { label: x.action.label, run: () => fix(x.action.arg) },
    });
  };

  const withBusy = async (label, fn) => {
    setBusy(label);
    try {
      return await fn();
    } catch (e) {
      errorToast(e);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const openPath = (dir) => withBusy('Opening…', async () => showRepo(await api.openRepo(dir)));
  // "Open each in its own tab": each in a tab of its own.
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
      withBusy(r.hosted ? `Creating ${r.name} on ${r.hostName}…` : 'Creating repository…', async () => {
        const out = await api.createRepo(r);
        if (out.path) showRepo(out);
        if (out.warning) toast(out.warning, 'error');
        else if (out.created) toast(`Created ${out.created.slug} on ${out.created.providerName}`);
      });
    },
  };

  // --- undo / redo ------------------------------------------------------

  // The git calls actions make, kept to this render's repository: an action
  // the user switches tabs during still finishes where it started.
  const repoApi = api.at(repoPath);
  const { history, bumpHistory, headNow, run, undoable, moveInverse, smartCheckout, goTo } = actionRunner({
    api: repoApi,
    dialogs,
    errorToast,
    histories,
    openPath,
    refresh,
    repoPath,
    setBusy,
    setHistoryTick,
    toast,
  });

  // --- git actions -----------------------------------------------------

  const status = data?.status;
  const refs = data?.refs;
  const defaultRemote = () => {
    const names = refs?.remotes.map((r) => r.name) ?? [];
    return names.includes('origin') ? 'origin' : names[0];
  };

  // Repositories from the command line (`git-octa <path>`) and git-octa://
  // links. A link may also name a commit or branch, selected once the graph
  // has loaded (`reveal`).
  const [reveal, setReveal] = useState(null);
  const { agentTasks, loadAgentTasks } = useAgentTasks(data);
  const bisecting = !!status?.bisecting;
  const bisect = useBisect(bisecting, data, repoPath);
  const openTarget = async (t) => {
    if (t.link && !t.known) {
      const ok = await dialogs.confirm({
        title: 'Open a repository from a link',
        message: `A git-octa:// link asks to open ${t.path}, which Git Octa hasn't opened before.\n\nA repository's own settings can run programs as soon as it opens. Open it only if you trust where this folder came from.`,
        confirmLabel: 'Open',
      });
      if (!ok) return;
    }
    const r = await withBusy('Opening…', async () => {
      const opened = await api.openRepo(t.path);
      showRepo(opened);
      return opened;
    });
    if (!r || !(t.commit || t.branch)) return;
    const candidates = t.commit ? [t.commit] : [`refs/heads/${t.branch}`, t.branch];
    for (const rev of candidates) {
      const sha = await api.gitIn(r.path, 'resolveCommit', rev).catch(() => null);
      if (sha) return setReveal({ path: r.path, sha });
    }
    toast(`${t.commit ?? t.branch} is not in ${r.name}`, 'error');
  };
  const openTargetRef = useRef(openTarget);
  openTargetRef.current = openTarget;
  useEffect(() => {
    const take = async () => {
      for (const t of await api.takeOpens().catch(() => [])) await openTargetRef.current(t);
    };
    take();
    return window.octa.onOpenRequest(take);
  }, []);
  usePendingReports(dialogs, toast);
  useEffect(() => {
    if (!reveal || !data || repoRef.current !== reveal.path) return;
    setReveal(null);
    (async () => {
      // Past the loaded commits: load the graph down to it first.
      if (!data.graphLog.some((c) => c.sha === reveal.sha) && !commitLoadingRef.current.showAll) {
        const hits = await api.git('searchCommits', reveal.sha, refViewRef.current).catch(() => []);
        const hit = hits.find((m) => m.sha === reveal.sha);
        if (!hit) {
          toast(`${short(reveal.sha)} is hidden from the graph`, 'info');
          return;
        }
        logLimitRef.current = Math.max(logLimitRef.current, hit.index + 50);
        await refresh();
      }
      selectSha(reveal.sha);
    })();
  }, [reveal, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = status?.branch ?? 'HEAD';

  // Every git action, built from the modules in src/actions on each render, so
  // they see this render's state. `act` is filled in place because the actions
  // call each other through it.
  const act = {};
  const ctx = {
    act,
    api: repoApi,
    // Select a commit in the graph, loading the graph down to it first.
    revealCommit: (sha) => setReveal({ path: repoPath, sha }),
    loadAgentTasks,
    bumpHistory,
    cur,
    data,
    defaultRemote,
    dialogs,
    diff,
    editorRef,
    hostedRemotes,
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
    setAutoFocusBranches,
    setWipBody,
    setWipMessage,
    settleEditor,
    smartCheckout,
    status,
    toast,
    errorToast,
    undoable,
    moveInverse,
    wipBody,
    wipMessage,
  };
  for (const actions of ACTIONS) addOnce(act, actions(ctx), 'Action');

  const { resolveDeleted, openMergeTool, editConflict } = act;

  // --- keyboard ----------------------------------------------------------

  const actRef = useRef(act);
  actRef.current = act;
  // Handlers for the keyboard, the application menu and the palette; set on
  // every render from src/commands.jsx.
  const keysRef = useRef({});
  const menuRef = useRef({});
  const paletteRef = useRef(null);
  useShortcuts({ keysRef, actRef, paletteRef, repoRef });

  // --- selection, menus, pickers ----------------------------------------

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

  const commitOf = (sha) => data?.log.find((c) => c.sha === sha) ?? { sha, parents: [], subject: short(sha) };

  // --- command palette (fuzzy finder) -----------------------------------

  // "tab:2", "favorite:0": a command with an index.
  useEffect(
    () =>
      window.octa.onMenu((cmd) => {
        const [name, n] = cmd.split(':');
        if (
          /^(editor|terminal|fileManager|findFile|applyPatch|toggleLeft|toggleDetails)$/.test(name) &&
          !repoRef.current
        )
          return;
        const fn = menuRef.current[name];
        if (fn) {
          if (n === undefined) fn();
          else fn(Number(n));
        }
      }),
    [repoRef],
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
  // What Preferences changes: every preference, and two that do more than save.
  const ui = {
    ...p,
    toggleGravatar,
    setCommitLoading: (patch) => {
      const next = { ...commitLoadingRef.current, ...patch };
      commitLoadingRef.current = next;
      logLimitRef.current = next.initial;
      setCommitLoading(next);
      refresh();
    },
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
    if (l.local?.worktree) act.openWorktree(l.local.worktree);
    else if (l.local && !l.current) act.checkout(l.local.name, true);
    else if (!l.local && l.remotes.length) act.checkoutRemote(l.remotes[0], true);
  };

  // --- search -------------------------------------------------------------

  const searchState = useCommitSearch({
    data,
    selection,
    repoPath,
    repoRef,
    refViewRef,
    refresh,
    selectSha,
    commitLoadingRef,
    logLimitRef,
  });
  const { search, setSearch, searchBy, setSearchBy, searchOpen, setSearchOpen, searchRef, searchHits } = searchState;
  // An arrow key in the search box opened a file's diff, which hides the box:
  // focus goes back to it when the diff closes, to go on through the matches.
  const searchResumeRef = useRef(false);
  useEffect(() => {
    if (diff || !searchResumeRef.current) return;
    searchResumeRef.current = false;
    searchRef.current?.focus();
  }, [diff, searchRef]);

  // --- render ------------------------------------------------------------

  const overlays = (
    <>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {picker && <Picker {...picker} onClose={() => setPicker(null)} />}
      {dialogs.element}
      <Toasts toasts={toasts} onDismiss={dismissToast} onHold={holdToast} position={toastPosition} />
    </>
  );

  const h = histories.current.get(repoPath) ?? { undo: [], redo: [] };
  const historyLabels = { undo: h.undo[h.undo.length - 1]?.label, redo: h.redo[h.redo.length - 1]?.label };

  const wipFiles = status ? [...status.unstaged, ...status.untracked, ...status.staged, ...status.conflicted] : [];
  const { rewordable, rebaseChildren, rebaseSelection, rebasable, regroupable, onHead, wipCounts } = historyRules({
    data,
    status,
    selection,
    commitOf,
    wipFiles,
  });
  const hostingRepo =
    selection.type === 'pr' || selection.type === 'issue'
      ? hosting?.remotes.find((r) => r.remote === selection.remote)
      : null;
  const selectedCommits =
    selection.type === 'commits' ? (data?.log ?? []).filter((c) => selection.shas.includes(c.sha)) : [];
  // The graph only labels branches that are shown (the current one always is).
  const shown = (ref, current) =>
    current || (refView.focus.length ? refView.focus.includes(ref) : !refView.hide.includes(ref));
  const graphRefs =
    refs && (refView.hide.length || refView.focus.length || refView.hideTags)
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

  // The context menus, from the modules in src/menus. Built last, as they use
  // values derived above; `menus` is filled in place for the same reason as `act`.
  const commandCtx = {
    act,
    commitOf,
    hosting,
    onHead,
    rewordable,
    updates,
    searchOpen,
    setSearch,
    setSearchBy,
    setZoomState,
    activate,
    activeTab,
    addTab,
    aliasOf,
    closeTab,
    closedTabs,
    data,
    panelDiff,
    detailsHidden,
    dialogs,
    diff,
    favorites,
    fileNavRef,
    fileKey,
    openPath,
    paletteRef,
    recent,
    refView,
    refs,
    repoActions,
    repoPath,
    repoRef,
    searchRef,
    selectSha,
    selection,
    setDetailsHidden,
    setDiff,
    setEditor,
    setFileCursor,
    setFocus,
    setPalette,
    setPrefs,
    setSearchOpen,
    setSelection,
    setSidebarCollapsed,
    setTheme,
    setZoom,
    status,
    tabs,
    groups,
    visibleTabs,
    theme,
    toast,
    wipCounts,
    zoom,
  };
  const { keys, appMenu, openPalette, reopenTab, tabsList } = appCommands(commandCtx);
  keysRef.current = keys;
  menuRef.current = appMenu;
  paletteRef.current = openPalette;

  const itemCtx = {
    act,
    commitOf,
    cur,
    data,
    hosting,
    onHead,
    rebasable,
    rebaseChildren,
    rebaseSelection,
    refView,
    refs,
    regroupable,
    rewordable,
    status,
  };
  const { commitItems, branchItems, refDropItems, resetItem } = menuItems(itemCtx);
  const menus = {};
  const menuCtx = {
    menus,
    act,
    addTab,
    aliasOf,
    branchItems,
    closeTab,
    closeTabs,
    closedTabs,
    columns,
    commitItems,
    resetItem,
    commitOf,
    data,
    editConflict,
    favorites,
    hosting,
    isDeleteConflict,
    menuBelow,
    openInNewTab,
    openMenu,
    openMergeTool,
    openPath,
    pullMode,
    recent,
    refDropItems,
    refView,
    refs,
    regroupable,
    renameTab,
    reopenTab,
    repoActions,
    repoPath,
    resolveDeleted,
    run,
    selectSha,
    selectedCommits,
    selection,
    setColumns,
    setDiff,
    setMenu,
    setPullMode,
    autoFocusBranches,
    status,
    tabs,
    tabState,
  };
  for (const build of MENUS) addOnce(menus, build(menuCtx), 'Menu');

  // The left panel shrinks to an icon strip while a file is open.
  const userCompact = (!!diff && !sidebarOpen) || sidebarCollapsed;
  const fit = fitPanels(windowW, panelWidths.left ?? 240, panelWidths.right ?? 380, {
    leftCompact: userCompact,
    rightHidden: detailsHidden,
  });
  // Too narrow even then: the left panel becomes its icon strip until opened.
  const compactLeft = userCompact || (fit.squeezed && !sidebarOpen);
  const leftW = fit.left;
  const rightW = fit.right || (panelWidths.right ?? 380);

  return (
    <AvatarContext.Provider value={avatarSources}>
      <div ref={appRef} className="app" style={{ '--left-w': `${leftW}px`, '--right-w': `${rightW}px` }}>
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
          groups={groups}
          onGroupContext={menus.tabGroup}
          onToggleGroup={tabState.toggleGroup}
          onDropTab={(id, target, after) => (target ? tabState.dropTab(id, target, after) : tabState.dropTabAtEnd(id))}
          onDropGroup={(group, target, after) =>
            target ? tabState.dropGroup(group, target, after) : tabState.dropGroupAtEnd(group)
          }
          onDropOnGroup={(id, group) => tabState.addToGroup([id], group)}
          onGroupTabs={menus.groupTabs}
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
            <div className={`main ${compactLeft ? 'compact' : ''} ${detailsHidden ? 'no-details' : ''}`}>
              <Sidebar
                refs={refs}
                refView={refView}
                submodules={data?.submodules}
                worktrees={data?.worktrees}
                agentTasks={agentTasks}
                lfs={data?.lfs}
                gitflow={data?.gitflow}
                sparse={data?.sparse}
                repoPath={repoPath}
                stashes={data?.stashes}
                recovery={data?.recovery}
                refreshKey={data}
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
                onSelectRecovery={act.selectRecovery}
                onSelectReflog={act.selectReflog}
                compact={compactLeft}
                onExpand={() => {
                  if (sidebarCollapsed) setSidebarCollapsed(false);
                  else setSidebarOpen(true);
                }}
                onCollapse={() => setSidebarCollapsed(true)}
              />
              <main className="center">
                {!compactLeft && (
                  <Splitter
                    className="split-left"
                    hostRef={appRef}
                    name="--left-w"
                    width={leftW}
                    min={180}
                    max={() => Math.min(560, appRef.current.clientWidth - (detailsHidden ? 0 : rightW) - MIN_CENTER)}
                    onResize={(w) => setPanelWidths((p) => ({ ...p, left: w ?? undefined }))}
                  />
                )}
                {!detailsHidden && (
                  <Splitter
                    className="split-right"
                    hostRef={appRef}
                    name="--right-w"
                    width={rightW}
                    min={300}
                    max={() => Math.min(960, appRef.current.clientWidth - (compactLeft ? RAIL : leftW) - MIN_CENTER)}
                    dir={-1}
                    onResize={(w) => setPanelWidths((p) => ({ ...p, right: w ?? undefined }))}
                  />
                )}
                {creatingPr && hosting?.remotes.length > 0 && (
                  <ErrorBoundary label="the new pull request" onClose={() => setCreatingPr(null)}>
                    <Suspense fallback={<CreatePullRequestSkeleton />}>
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
                    </Suspense>
                  </ErrorBoundary>
                )}
                {bisecting && !diff && (
                  <BisectBar
                    state={bisect}
                    act={act}
                    subjectOf={(sha) => data?.graphLog.find((c) => c.sha === sha)?.subject ?? ''}
                  />
                )}
                {searchOpen && !diff && (
                  <SearchBar
                    search={searchState}
                    keys={() => keysRef.current}
                    fileKey={fileKey}
                    panelDiff={panelDiff}
                    resumeRef={searchResumeRef}
                    onClose={() => {
                      setSearchOpen(false);
                      setSearch('');
                    }}
                  />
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
                    search={searchOpen && (searchBy === 'message' || searchHits) ? search : ''}
                    columns={columns}
                    onColumnsMenu={menus.columns}
                    stats={commitStats}
                    onNeedStats={needStats}
                    highlightRows={graphHover.highlightRows}
                    fadedRefs={graphHover.fadedRefs}
                    wipCounts={wipCounts}
                    wipMessage={wipMessage}
                    onWipMessage={setWipMessage}
                    onSelect={(clicked, e) => selectFromGraph(clicked, e, data.log)}
                    onCopySha={(sha) => act.copy(sha)}
                    onCommitMenu={menus.commit}
                    onStashMenu={menus.stash}
                    onWipMenu={menus.wip}
                    wipAgent={agentTasks[repoPath]}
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
                  <GraphSkeleton columns={columns} />
                )}
              </main>
              <DetailsPanel
                selection={selection}
                setSelection={setSelection}
                data={data}
                repo={repo}
                repoPath={repoPath}
                act={act}
                menus={menus}
                files={{ activeDiff: diff, onOpenDiff: setDiff, fileView, setFileView }}
                nav={{ navRef: fileNavRef, cursor: fileKey }}
                wip={wip}
                pushAfterCommit={pushAfterCommit}
                setPushAfterCommit={setPushAfterCommit}
                prefsEpoch={prefsEpoch}
                editRequest={editRequest}
                editConflict={editConflict}
                rewordable={rewordable}
                regroupable={regroupable}
                commitOf={commitOf}
                selectedCommits={selectedCommits}
                hostingRepo={hostingRepo}
                onSelectSha={selectSha}
              />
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
        <StatusBar
          busy={busy}
          note={note}
          onCancel={networkRuns ? () => api.cancelGit().catch(() => {}) : null}
          zoom={zoom}
          setZoom={setZoom}
          version={version}
          repo={repo}
          onOpenFolder={(dir) => act.openAncestor(dir)}
          onCopy={(text) => act.copy(text)}
          onMenu={openMenu}
          updating={refreshing || hostingLoading}
          onActivityLog={() => keysRef.current.activityLog()}
          onShortcuts={() => keysRef.current.shortcutsSheet()}
          update={updates.update}
          onUpdate={() => updates.act()}
        />
        {prefs && (
          <ErrorBoundary label="Preferences" onClose={() => setPrefs(null)}>
            <Suspense fallback={<PreferencesSkeleton section={prefs} repo={repo} />}>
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
            </Suspense>
          </ErrorBoundary>
        )}
        {palette && <CommandPalette root={palette} onClose={() => setPalette(null)} />}
        {overlays}
      </div>
    </AvatarContext.Provider>
  );
}
