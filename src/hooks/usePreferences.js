import { useEffect } from 'react';
import { DEFAULT_COLUMNS } from '../components/Graph.jsx';
import { setDateConfig } from '../datefmt.js';
import { setEol } from '../eol.js';
import { usePersistedState } from '../storage.js';
import useTheme from './useTheme.js';

// Background transparency stops here, so the interface stays readable.
export const MAX_TRANSPARENCY = 70;
const clampTransparency = (t) => Math.round(Math.min(MAX_TRANSPARENCY, Math.max(0, Number(t) || 0)));

// The interface's preferences, saved in settings.json (storage.js), and what
// applies them to the page: code font and size, line endings, spellcheck,
// zoom, date formats and the theme. Preferences > UI Customization, Editor,
// General and Notifications change them; the graph, diffs and panels read them.
export default function usePreferences() {
  const [columns, setColumns] = usePersistedState('columns', DEFAULT_COLUMNS);
  // "Auto-Focus Branches": the graph focuses on the checked-out branch, its
  // upstream and its base, following HEAD. Changing which branches are shown
  // by hand turns it off.
  const [autoFocusBranches, setAutoFocusBranches] = usePersistedState('autoFocusBranches', false);
  // Hovering a label dims the rows of other branches; hovering or selecting
  // a commit without labels shows its branch's label, faded.
  const [graphHover, setGraphHover] = usePersistedState('graphHover', {
    highlightRows: true,
    fadedRefs: true,
  });
  const [fileView, setFileView] = usePersistedState('fileView', 'path');
  const [diffView, setDiffView] = usePersistedState('diffView', 'hunk');
  const [diffWrap, setDiffWrap] = usePersistedState('diffWrap', true);
  // "Ignore Whitespace at Line Ends" in diffs.
  const [ignoreWs, setIgnoreWs] = usePersistedState('diffIgnoreWs', false);
  // Repository aliases (Rename tab), by path.
  const [aliases, setAliases] = usePersistedState('repoAliases', {});
  // Ctrl+K hides the commit details panel on the right.
  const [detailsHidden, setDetailsHidden] = usePersistedState('detailsHidden', false);
  // Widths (px) the left and right panels were dragged to; unset is the default.
  const [panelWidths, setPanelWidths] = usePersistedState('panelWidths', {});
  // Editor preferences: code font size and tab width, applied as CSS variables.
  const [editor, setEditor] = usePersistedState('editor', {
    fontSize: 12,
    tabSize: 4,
    fontFamily: '',
    lineNumbers: true,
    eol: 'auto',
  });
  const [rememberTabs, setRememberTabs] = usePersistedState('rememberTabs', true);
  const [pullMode, setPullMode] = usePersistedState('pullMode', 'ff');
  const [pushAfterCommit, setPushAfterCommit] = usePersistedState('pushAfterCommit', false);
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
  const [zoom, setZoomState] = usePersistedState('zoom', 1);
  // Background transparency, a percentage. The window can only show it when
  // it was created see-through, which takes a relaunch (electron/window.js).
  const [transparency, setTransparency] = usePersistedState('transparency', 0);
  const { theme, setTheme, logo, setLogo, logoVariant } = useTheme();

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--code-size', `${editor.fontSize}px`);
    root.style.setProperty('--tab-size', String(editor.tabSize));
    if (editor.fontFamily)
      root.style.setProperty('--code-font', `"${editor.fontFamily.replace(/"/g, '')}", var(--mono)`);
    else root.style.removeProperty('--code-font');
    root.classList.toggle('no-line-numbers', editor.lineNumbers === false);
    setEol(editor.eol);
  }, [editor]);
  // `spellcheck` is inherited, so this covers every box that doesn't set its own.
  useEffect(() => {
    document.documentElement.spellcheck = spellcheck;
  }, [spellcheck]);
  useEffect(() => {
    window.octa.setZoom(zoom);
    // What doesn't zoom with the page, like the macOS window buttons, divides by it.
    document.documentElement.style.setProperty('--zoom', String(zoom));
  }, [zoom]);
  useEffect(() => {
    const root = document.documentElement;
    const on = !!window.octa.transparentWindow;
    root.classList.toggle('see-through', on);
    root.classList.toggle('traffic-lights', !!window.octa.trafficLights);
    if (on) root.style.setProperty('--surface-alpha', `${100 - clampTransparency(transparency)}%`);
  }, [transparency]);
  const setZoom = (z) => setZoomState(Math.round(Math.min(2, Math.max(0.5, z)) * 10) / 10);

  return {
    columns,
    setColumns,
    autoFocusBranches,
    setAutoFocusBranches,
    graphHover,
    // Preferences changes one switch at a time.
    setGraphHover: (patch) => setGraphHover((g) => ({ ...g, ...patch })),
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
    setRememberTabs,
    pullMode,
    setPullMode,
    pushAfterCommit,
    setPushAfterCommit,
    sidebarCollapsed,
    setSidebarCollapsed,
    gravatar,
    setGravatar,
    githubAvatars,
    setGithubAvatars,
    initialsOnly,
    setInitialsOnly,
    toastPosition,
    setToastPosition,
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
    commitLoading,
    setCommitLoading,
    zoom,
    setZoom,
    transparency,
    setTransparency: (t) => setTransparency(clampTransparency(t)),
    setZoomState,
    theme,
    setTheme,
    logo,
    setLogo,
    logoVariant,
  };
}
