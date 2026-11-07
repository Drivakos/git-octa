import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { short } from './util.js';
import { setDateConfig } from './datefmt.js';
import { usePersistedState } from './storage.js';
import { useDialogs } from './components/Dialogs.jsx';
import Dashboard from './components/Dashboard.jsx';
import TabBar from './components/TabBar.jsx';
import Toolbar from './components/Toolbar.jsx';
import Sidebar from './components/Sidebar.jsx';
import Graph, { DEFAULT_COLUMNS, GraphSkeleton } from './components/Graph.jsx';
import WipPanel from './components/WipPanel.jsx';
import CommitPanel from './components/CommitPanel.jsx';
import DiffView from './components/DiffView.jsx';
import ContextMenu from './components/ContextMenu.jsx';
import Picker from './components/Picker.jsx';
import StatusBar from './components/StatusBar.jsx';
import SubmodulePanel from './components/SubmodulePanel.jsx';
import RecoveryPanel, { RecoveryGone } from './components/RecoveryPanel.jsx';
import MultiCommitPanel from './components/MultiCommitPanel.jsx';
import Toasts from './components/Toasts.jsx';
import Splitter from './components/Splitter.jsx';
import { MIN_CENTER, RAIL, fitPanels } from './layout.js';
import CommandPalette from './components/CommandPalette.jsx';
import { openReport, reportSent } from './components/ReportDialog.jsx';
import ConflictDetection from './components/ConflictDetection.jsx';
import { AvatarContext } from './components/Avatar.jsx';
import { setEol } from './eol.js';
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
import useTheme from './hooks/useTheme.js';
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
import { CreatePullRequestSkeleton, HostingPanelSkeleton, PreferencesSkeleton } from './components/PanelSkeletons.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { Dots } from './components/Loading.jsx';
import BisectBar from './components/BisectBar.jsx';

// Opened on demand, so they load in chunks of their own rather than at start-up.
const CloneDialog = lazy(() => import('./components/CloneDialog.jsx'));
const InitDialog = lazy(() => import('./components/InitDialog.jsx'));
const Preferences = lazy(() => import('./components/Preferences.jsx'));
const hostingPanel = (name) => lazy(() => import('./components/HostingPanels.jsx').then((m) => ({ default: m[name] })));
const CreatePullRequest = hostingPanel('CreatePullRequest');
const IssuePanel = hostingPanel('IssuePanel');
const PullRequestPanel = hostingPanel('PullRequestPanel');

// The commit search's modes (Ctrl+F).
const SEARCH_BY = {
  message: {
    label: 'Message',
    title: 'Messages, authors and SHAs',
    placeholder: 'Search commits by message, author or SHA',
  },
  change: {
    label: 'Changes',
    title: 'Commits that added or removed a line with this text',
    placeholder: 'Search commits whose changes add or remove this text',
  },
  path: {
    label: 'Path',
    title: 'Commits that changed a file whose path has this text',
    placeholder: 'Search commits that changed a file or folder by name',
  },
};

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
  const [selection, setSelection] = useState({ type: 'wip' });
  const [diff, setDiff] = useState(null);
  // → from the graph puts the arrow keys on the selected commit's files:
  // { selection, path }, for as long as that selection lasts.
  const [fileCursor, setFileCursor] = useState(null);
  const fileNavRef = useRef(null);
  const [focus, setFocus] = useState(null);
  const [busy, setBusy] = useState(null);
  // How many network commands the user started are running (they can be cancelled).
  const [networkRuns, setNetworkRuns] = useState(0);
  useEffect(() => window.octa.onGitNetwork(setNetworkRuns), []);
  const [menu, setMenu] = useState(null);
  const [picker, setPicker] = useState(null);
  const [columns, setColumns] = usePersistedState('columns', DEFAULT_COLUMNS);
  // Hovering a label dims the rows of other branches; hovering or selecting
  // a commit without labels shows its branch's label, faded.
  // "Auto-Focus Branches": the graph focuses on the checked-out branch, its
  // upstream and its base, following HEAD. Changing which branches are shown
  // by hand turns it off.
  const [autoFocusBranches, setAutoFocusBranches] = usePersistedState('autoFocusBranches', false);
  const [graphHover, setGraphHover] = usePersistedState('graphHover', {
    highlightRows: true,
    fadedRefs: true,
  });
  // The Changes column's numbers by sha (null: none to show). A sha names the
  // same commit in any repository, so one cache serves every tab.
  const [commitStats, setCommitStats] = useState({});
  const statsPending = useRef(new Set());
  const [fileView, setFileView] = usePersistedState('fileView', 'path');
  const [diffView, setDiffView] = usePersistedState('diffView', 'hunk');
  const [diffWrap, setDiffWrap] = usePersistedState('diffWrap', true);
  // "Ignore Whitespace at Line Ends" in diffs.
  const [ignoreWs, setIgnoreWs] = usePersistedState('diffIgnoreWs', false);
  // Repository aliases (Rename tab), by path.
  const [aliases, setAliases] = usePersistedState('repoAliases', {});
  const [favorites, setFavorites] = useState([]);
  // Ctrl+K hides the commit details panel on the right.
  const [detailsHidden, setDetailsHidden] = usePersistedState('detailsHidden', false);
  // Widths (px) the left and right panels were dragged to; unset is the default.
  const [panelWidths, setPanelWidths] = usePersistedState('panelWidths', {});
  const appRef = useRef(null);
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
  // Preferences > Notifications: results also go to the desktop while the
  // window isn't focused.
  const [desktopNotifications, setDesktopNotifications] = usePersistedState('desktopNotifications', false);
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
  // Background fetch every 10 minutes unless Preferences > General changes it,
  // so ahead / behind counts and conflict warnings stay current.
  const [autoFetch, setAutoFetch] = usePersistedState('autoFetch', 10);
  // Conflict Warnings for all repositories (each can also turn it off).
  const [conflictDetection, setConflictDetection] = usePersistedState('conflictDetection', true);
  // Preferences > General: how many commits the graph loads, and whether it
  // loads more when you scroll to the end.
  const [commitLoading, setCommitLoading] = usePersistedState('commitLoading', {
    showAll: false,
    initial: 2000,
    lazy: true,
  });
  const loadingMoreRef = useRef(false);
  // The "Work in progress" message per repository: typed in the graph's WIP row or the
  // commit summary (they are the same text), and used to name a stash.
  const [wipMessages, setWipMessages] = useState({});
  const [wipBodies, setWipBodies] = useState({});
  const [encoding, setEncoding] = useState('utf-8');
  const [inline, setInline] = useState(null);
  const [editRequest, setEditRequest] = useState(0);
  const [zoom, setZoomState] = usePersistedState('zoom', 1);
  const [version, setVersion] = useState('');
  const [, setHistoryTick] = useState(0);
  const histories = useRef(new Map());
  // Where a Shift+click range in the graph starts.
  const anchorRef = useRef(null);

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
  const [windowW, setWindowW] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWindowW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => {
    window.octa.setZoom(zoom);
  }, [zoom]);
  const { theme, setTheme, logo, setLogo, logoVariant } = useTheme();
  useEffect(() => {
    api
      .version()
      .then(setVersion)
      .catch(() => {});
  }, []);
  const setZoom = (z) => setZoomState(Math.round(Math.min(2, Math.max(0.5, z)) * 10) / 10);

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

  // A repository opening starts on the WIP row with no diff open.
  const resetView = useCallback(() => {
    setSelection({ type: 'wip' });
    setDiff(null);
  }, []);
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

  // Credentials for private repos: git/ssh ask, we show a dialog. A local
  // command (not a fetch, pull, push or clone) asking for a connected
  // account's sign-in is probably a hook or Git LFS: the user decides whether
  // it gets the account's token.
  useEffect(
    () =>
      window.octa.onAskpass(async (id, prompt, connected) => {
        if (connected) {
          const choice = await dialogs.choose({
            title: 'Use your connected account?',
            message: `git ${connected.command || 'a command'} is asking for a sign-in:\n\n${prompt.trim()}\n\nThis command doesn't fetch or push, so the request comes from something this repository runs, such as a hook or a Git LFS download. Use your connected account only if you trust this repository.`,
            choices: [
              { label: 'Use connected account', value: 'use', danger: true },
              { label: 'Type it in', value: 'type' },
            ],
          });
          if (choice !== 'type') return window.octa.askpassReply(id, null, choice === 'use');
        }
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

  const selectSha = (sha) => {
    setSelection({ type: 'commit', sha });
    setFocus({ sha, n: Date.now() });
    setDiff(null);
  };

  // Repositories from the command line (`git-octa <path>`) and git-octa://
  // links. A link may also name a commit or branch, selected once the graph
  // has loaded (`reveal`).
  const [reveal, setReveal] = useState(null);
  // Agent tasks (New Agent Task) by worktree folder, read again after each refresh.
  const [agentTasks, setAgentTasks] = useState({});
  const loadAgentTasks = useCallback(() => {
    api
      .agentTasks()
      .then(setAgentTasks)
      .catch(() => {});
  }, []);
  useEffect(loadAgentTasks, [data, loadAgentTasks]);
  // The running bisect (BisectBar), read again after each refresh; null while it loads.
  const [bisect, setBisect] = useState(null);
  const bisecting = !!status?.bisecting;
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
  // Errors no action was waiting on (a bug, the window crashing), when the
  // user wants to see a report first: each gets a toast with Report….
  const reportRef = useRef(null);
  reportRef.current = (id) => openReport({ dialogs, toast, id });
  useEffect(() => {
    const take = async () => {
      for (const p of await api.reportPending().catch(() => []))
        toast(p.title, 'error', {
          details: p.message,
          life: 0,
          action: { label: 'Report…', run: () => reportRef.current(p.id) },
        });
    };
    take();
    return window.octa.onReportPending(take);
  }, [toast]);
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
  // The file the arrow keys are on in the details panel (the commit's files or
  // the WIP's): the open diff's, or the one → picked. Its key is the path, or
  // for WIP files the mode and the path, as WipPanel's navRef keys them.
  const panelDiff =
    diff?.kind === 'commit'
      ? selection.sha && diff.sha === selection.sha
        ? diff
        : null
      : diff?.kind === 'wip' && selection.type === 'wip'
        ? diff
        : diff?.kind === 'compare' && selection.type === 'recovery' && diff.sha === selection.sha
          ? diff
          : null;
  const fileKey = panelDiff
    ? panelDiff.kind === 'wip'
      ? `${panelDiff.mode}:${panelDiff.path}`
      : panelDiff.path
    : fileCursor?.selection === selection
      ? fileCursor.key
      : null;

  const keysRef = useRef({});
  const menuRef = useRef({});
  const paletteRef = useRef(null);
  useShortcuts({ keysRef, actRef, paletteRef, repoRef });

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
  const ui = {
    theme,
    setTheme,
    columns,
    setColumns,
    autoFocusBranches,
    setAutoFocusBranches,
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

  const {
    search,
    setSearch,
    searchBy,
    setSearchBy,
    searching,
    searchOpen,
    setSearchOpen,
    searchRef,
    searchMatches,
    searchHits,
    matchIndex,
    stepMatch,
  } = useCommitSearch({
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
  const stash = selection.type === 'stash' ? data?.stashes.find((s) => s.ref === selection.ref) : null;
  const recoveryPoint = selection.type === 'recovery' ? data?.recovery?.find((p) => p.ref === selection.ref) : null;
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
                  <div className="search-bar">
                    <input
                      ref={searchRef}
                      placeholder={SEARCH_BY[searchBy].placeholder}
                      value={search}
                      spellCheck={false}
                      onChange={(e) => setSearch(e.target.value)}
                      onFocus={() => (searchResumeRef.current = false)}
                      onKeyDown={(e) => {
                        const keys = keysRef.current;
                        const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
                        const t = e.target;
                        const caretAtEnd = t.selectionStart === t.value.length && t.selectionEnd === t.value.length;
                        if (e.key === 'Enter') stepMatch(e.shiftKey ? -1 : 1);
                        // ← → step in and out of the commit's files as they do
                        // outside the box (→ only with the caret at the end of the
                        // text); in the files, ↑ ↓ move through them.
                        else if (plain && e.key === 'ArrowRight' && (fileKey != null || caretAtEnd)) {
                          if (fileKey != null && !panelDiff) searchResumeRef.current = true;
                          keys.fileRight(e);
                        } else if (plain && e.key === 'ArrowLeft' && fileKey != null) keys.fileLeft(e);
                        else if (plain && fileKey != null && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                          e.preventDefault();
                          keys.stepGraph(e.key === 'ArrowDown' ? 1 : -1);
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                          e.preventDefault();
                          stepMatch(e.key === 'ArrowDown' ? 1 : -1);
                        }
                      }}
                    />
                    <span className="seg" role="group" aria-label="Search by" data-test="search-by">
                      {Object.entries(SEARCH_BY).map(([by, m]) => (
                        <button
                          key={by}
                          className={searchBy === by ? 'on' : ''}
                          aria-pressed={searchBy === by}
                          title={m.title}
                          onClick={() => {
                            setSearchBy(by);
                            searchRef.current?.focus();
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                    </span>
                    <span className="muted small search-count">
                      {searching ? (
                        <Dots />
                      ) : search.trim() ? (
                        `${matchIndex >= 0 ? matchIndex + 1 : 0} of ${searchMatches.length}`
                      ) : (
                        ''
                      )}
                    </span>
                    <button className="icon-btn tiny" title="Previous (↑ or Shift+Enter)" onClick={() => stepMatch(-1)}>
                      ▲
                    </button>
                    <button className="icon-btn tiny" title="Next (↓ or Enter)" onClick={() => stepMatch(1)}>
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
                    onSelect={selectFromGraph}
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
                    navRef={fileNavRef}
                    cursor={fileKey}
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
                    navRef={fileNavRef}
                    cursor={fileKey}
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
                    navRef={fileNavRef}
                    cursor={fileKey}
                  />
                )}
                {selection.type === 'reflog' && (
                  <CommitPanel
                    key={selection.entry.selector + selection.sha}
                    sha={selection.sha}
                    reflog={selection.entry}
                    act={act}
                    activeDiff={diff}
                    onOpenDiff={setDiff}
                    onSelectSha={selectSha}
                    onFileMenu={menus.commitFile}
                    fileView={fileView}
                    setFileView={setFileView}
                    navRef={fileNavRef}
                    cursor={fileKey}
                  />
                )}
                {selection.type === 'recovery' && recoveryPoint && (
                  <RecoveryPanel
                    key={recoveryPoint.ref}
                    point={recoveryPoint}
                    branch={status?.branch}
                    refreshKey={status}
                    act={act}
                    activeDiff={diff}
                    onOpenDiff={setDiff}
                    fileView={fileView}
                    setFileView={setFileView}
                    navRef={fileNavRef}
                    cursor={fileKey}
                  />
                )}
                {selection.type === 'recovery' && data && !recoveryPoint && <RecoveryGone />}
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
                  <ErrorBoundary
                    key={`pr:${selection.remote}#${selection.number}`}
                    label="this pull request"
                    onClose={() => setSelection({ type: 'wip' })}
                  >
                    <Suspense fallback={<HostingPanelSkeleton kind="pr" number={selection.number} />}>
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
                    </Suspense>
                  </ErrorBoundary>
                )}
                {selection.type === 'issue' && hostingRepo && (
                  <ErrorBoundary
                    key={`issue:${selection.remote}#${selection.number}`}
                    label="this issue"
                    onClose={() => setSelection({ type: 'wip' })}
                  >
                    <Suspense fallback={<HostingPanelSkeleton kind="issue" number={selection.number} />}>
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
                    </Suspense>
                  </ErrorBoundary>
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
