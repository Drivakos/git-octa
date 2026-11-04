import * as api from './api.js';
import ActivityLog from './components/ActivityLog.jsx';
import { openReport } from './components/ReportDialog.jsx';
import { REDO_KEYS, keyLabel } from './keys.js';
import { PULL_MODES } from './actions/remotes.js';
import { short } from './util.js';

// The keyboard shortcuts, as Ctrl+/ lists them.
const SHORTCUTS = [
  ['Ctrl+Shift+P', 'Command palette'],
  ['Ctrl+Shift+O', 'Open a repository'],
  ['Ctrl+P', 'Find a file'],
  ['Ctrl+Shift+H', 'File history'],
  ['Ctrl+T / Ctrl+W', 'New tab / close tab'],
  ['Ctrl+Shift+T', 'Reopen closed tab'],
  ['Ctrl+,', 'Preferences'],
  ['Ctrl+F', 'Search commits'],
  ['Ctrl+L', 'Fetch'],
  ['Ctrl+D', 'Open the file in the external diff tool'],
  ['Ctrl+B', 'Create branch'],
  ['Ctrl+Shift+S', 'Stage all changes'],
  ['Ctrl+Shift+U', 'Unstage everything'],
  ['Ctrl+Shift+M', 'Focus the commit message'],
  ['Ctrl+Enter', 'Commit (in the message box)'],
  ['Ctrl+Shift+Enter', 'Stage all changes and commit (in the message box)'],
  ['S / U', 'Stage / unstage the open file'],
  [`Ctrl+Z / ${REDO_KEYS}`, 'Undo / redo'],
  ['Ctrl+J', 'Toggle the left panel'],
  ['Ctrl+Alt+F', 'Filter the left panel'],
  ['Ctrl+K', 'Toggle the commit details panel'],
  ['↑ ↓ / K J', 'Previous / next commit in the graph, or file in its changed files'],
  ['→ / ←', "Into the selected commit's changed files / back to the commit in the graph"],
  ['→ (in the changed files)', "Open or close the file's diff"],
  ['Shift+↑ ↓ / Shift+K J', 'Child / parent of the selected commit'],
  ['Ctrl+Home / Ctrl+End', 'First / last commit in the graph, or file in its changed files'],
  ['Ctrl+Shift+A', 'Tabs list'],
  ['Ctrl+Alt+1 … 9', 'Open favorite repository 1 to 9'],
  ['Ctrl+S', 'Save (merge editor, file editor)'],
  ['P R S F D', 'Pick, reword, squash, fixup, drop (interactive rebase)'],
  ['Ctrl+= / Ctrl+- / Ctrl+0', 'Zoom in / out / reset'],
  ['Ctrl+/', 'This list'],
  ['Shift+F10', 'Open the menu of the focused row (or the menu key)'],
  ['Esc', 'Close the open view'],
];

// The command palette, graph keyboard navigation, and the handlers for keyboard shortcuts and the application menu.
export default function appCommands(ctx) {
  const {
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
  } = ctx;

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

  // Help > Check for Updates: the latest release on GitHub. Formats that can
  // update themselves download it in the background (the status bar shows
  // the progress, then Restart); the others open the release page.
  const checkUpdates = async () => {
    try {
      const r = await api.checkUpdates();
      if (!r.available) return toast(`Git Octa ${r.current} is the latest version`, 'success');
      if (updates.update.status === 'ready') {
        const restart = await dialogs.confirm({
          title: 'Update ready',
          message: `Git Octa ${r.latest} is downloaded. Restart to install it.`,
          confirmLabel: 'Restart',
        });
        if (restart) updates.install();
        return;
      }
      if (updates.update.status === 'downloading') return toast(`Downloading Git Octa ${r.latest}…`);
      const ok = await dialogs.confirm({
        title: 'Update available',
        message: `Git Octa ${r.latest} is available. You have ${r.current}.`,
        confirmLabel: r.installable ? 'Download and Install' : 'Download',
      });
      if (!ok) return;
      if (r.installable) updates.download();
      else window.open(r.url);
    } catch (e) {
      toast(`Couldn't check for updates: ${e.message}`, 'error');
    }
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
                    <kbd>{keyLabel(k)}</kbd>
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

  const activityLog = () =>
    dialogs.custom(({ close }) => <ActivityLog repo={repoPath} toast={toast} onClose={() => close(null)} />, {
      wide: true,
    });

  // Help > Report a Problem: a report the user writes, sent or copied.
  const reportProblem = () => openReport({ dialogs, toast, id: null });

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

  // Find File (Ctrl+P): every file in the repository, new ones included,
  // then what to do with the one picked. Changed files lead with their changes.
  const findFile = async () => {
    const tracked = await api.git('trackedFiles');
    const changes = new Map();
    for (const f of status?.staged ?? []) changes.set(f.path, { ...f, mode: 'staged' });
    for (const f of status?.unstaged ?? []) changes.set(f.path, { ...f, mode: 'unstaged' });
    for (const f of status?.untracked ?? []) changes.set(f.path, { ...f, mode: 'untracked' });
    const isTracked = new Set(tracked);
    const paths = [...new Set([...tracked, ...(status?.untracked ?? []).map((f) => f.path)])];
    const actions = (path) => {
      const change = changes.get(path);
      const C = (label, run) => ({ id: label, label, run });
      return {
        prefix: path.split('/').pop(),
        placeholder: `What to do with ${path}?`,
        items: [
          change &&
            C('Show Changes', () => {
              setSelection({ type: 'wip' });
              setDiff({ kind: 'wip', path, status: change.status, mode: change.mode });
            }),
          isTracked.has(path) && status?.oid && C('History', () => openFileMode(path, 'history')),
          isTracked.has(path) && status?.oid && C('Blame', () => openFileMode(path, 'blame')),
          change?.status !== 'D' && C('Edit File', () => act.editFile(path)),
          change?.status !== 'D' && C('Open File', () => act.openFile(path)),
          C('Show in File Manager', () => act.showInFolder(path)),
        ].filter(Boolean),
      };
    };
    return {
      prefix: 'Find File',
      placeholder: 'Which file?',
      items: paths.map((f) => ({
        id: f,
        label: f.split('/').pop(),
        detail: [f.includes('/') && f.slice(0, f.lastIndexOf('/')), changes.has(f) && 'changed']
          .filter(Boolean)
          .join(' · '),
        keywords: f,
        list: async () => actions(f),
      })),
    };
  };

  // The tabs list (Ctrl+Shift+A): open tabs, then recently closed.
  const tabsList = () => ({
    prefix: 'Tabs',
    placeholder: 'Search Tabs',
    items: [
      ...tabs.map((t) => ({
        id: t.id,
        label: t.path ? aliasOf(t.path) : 'New tab',
        detail: ['Open Tabs', groups.find((g) => g.id === t.group)?.title, t.id === activeTab.id && 'current']
          .filter(Boolean)
          .join(' · '),
        keywords: `${t.path ?? 'new tab'} ${groups.find((g) => g.id === t.group)?.title ?? ''}`,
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
      prefix: 'Open Repository',
      placeholder: 'Which repository?',
      items: [
        ...recent.map((p) => ({ id: p, label: p.split('/').pop(), detail: p, keywords: p, run: () => openPath(p) })),
        C('Browse for a repository…', repoActions.open),
      ],
    };
    const themes = {
      prefix: 'Theme',
      placeholder: 'Pick a theme',
      items: [
        ['dark', 'Dark'],
        ['light', 'Light'],
        ['system', 'Follow system'],
      ].map(([v, label]) => ({ label: `${theme === v ? '✓ ' : ''}${label}`, keywords: label, run: () => setTheme(v) })),
    };
    const items = [
      C('Open Repository', null, { list: async () => repoOpen, keys: 'Ctrl+Shift+O' }),
      C('Clone Repository', repoActions.clone),
      C('Create Repository', repoActions.init),
      C('New Tab', addTab, { keys: 'Ctrl+T' }),
      C('Tabs List', () => setPalette(tabsList()), { keys: 'Ctrl+Shift+A', keywords: 'search tabs' }),
      C('Close Tab', () => closeTab(activeTab.id), { keys: 'Ctrl+W' }),
      ...(closedTabs.current.length ? [C('Reopen Closed Tab', reopenTab, { keys: 'Ctrl+Shift+T' })] : []),
      C('Preferences', () => setPrefs('general'), { keys: 'Ctrl+,', keywords: 'settings options' }),
      C('AI Preferences', () => setPrefs('ai'), { keywords: 'api key openai anthropic claude gemini ollama' }),
      C('Set Up Coding Agents', () => setPrefs('agents'), {
        keywords: 'mcp claude code codex agent ai recovery points allow repository',
      }),
      C('Switch Theme', null, { list: async () => themes, keywords: 'dark light' }),
      C(
        'Syntax Highlighting On/Off',
        () => setEditor((e) => ({ ...e, syntaxHighlighting: e.syntaxHighlighting === false })),
        { keywords: 'colors code language' },
      ),
      C('Keyboard Shortcuts', shortcutsSheet, { keys: 'Ctrl+/' }),
      C('Activity Log', activityLog, { keywords: 'commands history git output requests debug' }),
      C('Report a Problem', reportProblem, { keywords: 'bug error feedback support help send report' }),
      C('Privacy Preferences', () => setPrefs('privacy'), { keywords: 'error reports reporting logs' }),
      C('Check for Updates', checkUpdates, { keywords: 'version release new' }),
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
      const localBranches = (title, prefix, run) => ({
        prefix,
        placeholder: title,
        items: refs.local
          .filter((b) => !b.current)
          .map((b) => ({ id: `l:${b.name}`, label: b.name, run: () => run(b.name) })),
      });
      // The commit selected in the graph, else the one checked out.
      const sel = selection.type === 'commit' ? commitOf(selection.sha) : null;
      const target = sel ?? (status?.oid ? commitOf(status.oid) : null);
      const branch = status?.branch;
      items.push(
        C('Fetch', act.fetch, { keys: 'Ctrl+L' }),
        C('Pull', () => act.pull()),
        ...Object.entries(PULL_MODES).map(([mode, label]) => C(label, () => act.pull(mode), { keywords: 'pull' })),
        C('Push', act.push),
        ...(branch
          ? [
              C('Rebase current branch onto', null, {
                list: async () => branches('Search for a branch to rebase onto', 'Rebase', (n) => act.rebase(n)),
              }),
              C(`Rename ${branch}`, () => act.renameBranch(branch), { keywords: 'rename branch' }),
              C('Set Upstream', () => act.setUpstream(branch), { keywords: 'track remote branch' }),
              ...(hosting?.remotes.length
                ? [C('Start a Pull Request', () => act.createPullRequest(branch), { keywords: 'pr merge request' })]
                : []),
            ]
          : []),
        C('Delete Branch', null, {
          list: async () => localBranches('Which branch to delete?', 'Delete Branch', (n) => act.deleteBranch(n)),
          keywords: 'remove branch',
        }),
        C('Amend Last Commit', () => wipEvent('octa:amend'), { keywords: 'edit change previous commit' }),
        ...(status?.oid && rewordable.has(status.oid)
          ? [C('Edit Last Commit Message', () => act.editMessage(status.oid), { keywords: 'reword' })]
          : []),
        ...(target
          ? [
              C(`Copy Commit SHA (${short(target.sha)})`, () => act.copy(target.sha), { keywords: 'hash id' }),
              C(`Reset ${branch ?? 'HEAD'} to ${short(target.sha)}`, null, {
                list: async () => ({
                  prefix: 'Reset',
                  placeholder: 'Keep the changes?',
                  items: [
                    C('Soft: changes stay staged', () => act.reset(target.sha, 'soft')),
                    C('Mixed: changes stay, unstaged', () => act.reset(target.sha, 'mixed')),
                    C('Hard: changes are thrown away', () => act.reset(target.sha, 'hard')),
                  ],
                }),
                keywords: 'reset',
              }),
              C(`Revert ${short(target.sha)}`, () => act.revert(target), { detail: target.subject }),
            ]
          : []),
        ...(sel && !onHead(sel.sha)
          ? [C(`Cherry Pick ${short(sel.sha)}`, () => act.cherryPick(sel), { detail: sel.subject })]
          : []),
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
        ...(data.recovery?.length
          ? [C('Clean Up Recovery Points', act.recoveryCleanUp, { keywords: 'delete coding agents disk space' })]
          : []),
        C('Stage All Changes', () => act.stageAll(), { keys: 'Ctrl+Shift+S' }),
        C('Unstage Everything', () => act.unstageAll(), { keys: 'Ctrl+Shift+U' }),
        C('Discard All Changes', act.discardAll),
        C('Show Uncommitted Changes', showWip, { keywords: 'wip' }),
        C('Copy Context for AI Chat', act.copyContext, {
          keywords: 'llm chatgpt claude prompt clipboard diff branch',
        }),
        C('Focus Commit Message', () => wipEvent('octa:focus-commit'), { keys: 'Ctrl+Shift+M' }),
        C('Generate Commit Message with AI', () => wipEvent('octa:ai-commit'), {
          keywords: 'chatgpt openai claude anthropic ai',
        }),
        C(
          'Search Commits',
          () => {
            setSearchBy('message');
            setSearchOpen(true);
            setTimeout(() => searchRef.current?.focus(), 0);
          },
          { keys: 'Ctrl+F' },
        ),
        C(
          'Search Commits by Changes',
          () => {
            setSearchBy('change');
            setSearchOpen(true);
            setTimeout(() => searchRef.current?.focus(), 0);
          },
          { keywords: 'pickaxe code text added removed find' },
        ),
        C(
          'Search Commits by Path',
          () => {
            setSearchBy('path');
            setSearchOpen(true);
            setTimeout(() => searchRef.current?.focus(), 0);
          },
          { keywords: 'file folder name find' },
        ),
        C('Undo', act.undo, { keys: 'Ctrl+Z' }),
        C('Redo', act.redo, { keys: REDO_KEYS }),
        C('Find File', null, { list: findFile, keys: 'Ctrl+P', keywords: 'search open go to' }),
        C('Apply Patch', act.applyPatchFile, { keywords: 'diff am import mailbox' }),
        C('History', null, {
          list: () => fileList('History', 'Whose history? Pick a file', (f) => openFileMode(f, 'history')),
          keys: 'Ctrl+Shift+H',
          keywords: 'file log',
        }),
        C('Blame', null, {
          list: () => fileList('Blame', 'Pick a file to see who changed each line', (f) => openFileMode(f, 'blame')),
        }),
        C('Open File', null, {
          list: () => fileList('Open File', 'Which file to open?', (f) => act.openFile(f)),
        }),
        C('Edit File', null, {
          list: () => fileList('Edit File', 'Which file to edit?', (f) => act.editFile(f)),
        }),
        C('Create File', () => act.createFile(), { keywords: 'create new file' }),
        C('Delete File', null, {
          list: () => fileList('Delete File', 'Which file to delete?', (f) => act.deleteFile(f)),
        }),
        C('Create Tag', () => act.createTag()),
        C('New Annotated Tag', () => act.createTag(undefined, true)),
        C('Add Submodule', act.addSubmodule),
        C('Add Worktree', () => act.createWorktree()),
        C('New Agent Task', act.newAgentTask, { keywords: 'coding agent claude codex worktree' }),
        ...(status?.bisecting
          ? [
              C('Bisect: Mark Good', () => act.bisectMark('good'), { keywords: 'bisect works' }),
              C('Bisect: Mark Bad', () => act.bisectMark('bad'), { keywords: 'bisect broken bug' }),
              C('Bisect: Skip', () => act.bisectMark('skip'), { keywords: 'bisect untestable' }),
              C('Stop Bisecting', act.bisectStop, { keywords: 'bisect reset end' }),
            ]
          : [C('Start Bisect…', act.bisectStart, { keywords: 'bisect bug regression find which commit broke' })]),
        C('Open in File Manager', () => act.showInFolder(), { keywords: 'folder explorer finder' }),
        C(refView.hideTags ? 'Show All Tags' : 'Hide All Tags', act.toggleHideTags),
        C(refView.hideStashes ? 'Show All Stashes' : 'Hide All Stashes', act.toggleHideStashes),
        C('Show or Hide Commit Details', () => setDetailsHidden((v) => !v), { keys: 'Ctrl+K' }),
        C('Open in Terminal', act.terminal),
        C('Add Remote', act.addRemote),
        C('Set Up Commit Signing', act.signing, { keywords: 'gpg ssh' }),
        C(data.gitflow?.initialized ? 'Gitflow Settings' : 'Initialize Gitflow', act.gitflowInit),
      );
    }
    const root = { placeholder: 'Type a command or action', items };
    if (start === 'repo') return { ...repoOpen, items: repoOpen.items };
    return root;
  };

  const openPalette = async (start) => {
    if (start === 'history' || start === 'file') {
      if (!repoPath || !data) return;
      try {
        setPalette(
          start === 'file'
            ? await findFile()
            : await fileList('History', 'Whose history? Pick a file', (f) => openFileMode(f, 'history')),
        );
      } catch (e) {
        toast(e.message, 'error');
      }
      return;
    }
    setPalette(paletteRoot(start));
  };

  // The selected commit's or the WIP's changed files, as its panel shows them
  // (see CommitPanel and WipPanel), when the details panel is showing them.
  const panelFiles = () => {
    const nav = fileNavRef.current;
    const of = selection.type === 'wip' ? 'wip' : selection.sha;
    return nav && !detailsHidden && nav.of === of ? nav : null;
  };

  // Up/Down in the changed files: with a diff open, the next file's diff opens.
  const stepFile = (delta) => {
    const nav = panelFiles();
    if (!nav || fileKey == null) return false;
    const files = nav.files();
    const at = files.findIndex((f) => nav.key(f) === fileKey);
    const next = at === -1 ? files[0] : files[Math.max(0, Math.min(files.length - 1, at + delta))];
    if (!next) return true;
    setFileCursor({ selection, key: nav.key(next) });
    if (panelDiff && nav.key(next) !== fileKey) nav.open(next);
    return true;
  };

  // Right: from the graph into the commit's (or the WIP's) files, the first
  // one; in the files, open or close the file's diff. Left: back to the graph.
  const fileRight = (e) => {
    const nav = panelFiles();
    if (!nav) return;
    e.preventDefault();
    // Holding the key would open and close the diff over and over.
    if (e.repeat) return;
    if (panelDiff) {
      setFileCursor({ selection, key: fileKey });
      setDiff(null);
      return;
    }
    const files = nav.files();
    const f = files.find((x) => nav.key(x) === fileKey);
    if (f) nav.open(f);
    else if (files[0]) setFileCursor({ selection, key: nav.key(files[0]) });
  };
  const fileLeft = (e) => {
    if (fileKey == null || !panelFiles()) return;
    e.preventDefault();
    setFileCursor(null);
    setDiff(null);
    setFocus({ sha: selection.sha, n: Date.now() });
  };

  // Up/Down (or J/K) in the graph.
  const stepGraph = (delta) => {
    if (stepFile(delta)) return;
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
    if (stepFile(dir * Infinity)) return;
    if (!data || diff) return;
    if (dir < 0 && wipCounts) {
      showWip();
      return;
    }
    const c = dir < 0 ? data.log[0] : data.log[data.log.length - 1];
    if (c) selectSha(c.sha);
  };

  const keys = {
    escape: () => {
      if (searchOpen) {
        setSearchOpen(false);
        setSearch('');
      } else if (diff) setDiff(null);
      else setFileCursor(null);
    },
    newTab: addTab,
    openSearch: () => {
      setSearchOpen(true);
      setTimeout(() => searchRef.current?.focus(), 0);
    },
    // Functional updates, so a held key steps from the latest zoom.
    zoomIn: () => setZoomState((z) => Math.min(2, Math.round((z + 0.1) * 10) / 10)),
    zoomOut: () => setZoomState((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10)),
    zoomReset: () => setZoomState(1),
    stepGraph,
    stepTopo,
    edgeGraph,
    fileRight,
    fileLeft,
    reopenTab,
    shortcutsSheet,
    activityLog,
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
      else toast(keyLabel('Open a changed file first, then press Ctrl+D to see it in the external diff tool'));
    },
  };

  // The application menu (File, Edit, View, Help) sends commands here.
  const appMenu = {
    newTab: addTab,
    closeTab: keys.closeTab,
    reopenTab,
    tabsList: keys.tabsList,
    clone: repoActions.clone,
    init: repoActions.init,
    open: repoActions.open,
    repoList: () => paletteRef.current('repo'),
    findFile: () => paletteRef.current('file'),
    applyPatch: act.applyPatchFile,
    editor: act.openRepoInEditor,
    terminal: act.terminal,
    fileManager: () => act.showInFolder(),
    preferences: keys.prefs,
    palette: () => paletteRef.current(),
    shortcuts: shortcutsSheet,
    activityLog,
    reportProblem,
    checkUpdates,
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
    // Tabs hidden in a collapsed group are skipped.
    nextTab: () => activate(visibleTabs[(visibleTabs.indexOf(activeTab) + 1) % visibleTabs.length].id),
    previousTab: () =>
      activate(visibleTabs[(visibleTabs.indexOf(activeTab) - 1 + visibleTabs.length) % visibleTabs.length].id),
    toggleLeft: keys.toggleLeft,
    toggleDetails: keys.toggleDetails,
    tab: (i) => {
      if (visibleTabs[i]) activate(visibleTabs[i].id);
    },
    favorite: keys.openFavorite,
  };

  return { keys, appMenu, openPalette, reopenTab, tabsList };
}
