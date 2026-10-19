const { app, Menu, dialog, shell } = require('electron');

// The application menu (File, Edit, View, Help) on Windows and Linux.
//
// Most clicks are sent to the page as a command name. Where the page
// already handles the shortcut itself (Ctrl+T, Ctrl+Z, Ctrl+J…) the menu
// only shows it (`shown`), so the key isn't handled twice and text boxes
// keep their own undo; the rest are real menu accelerators.

const HOME = 'https://github.com/Drivakos/git-octa';

// What the page last reported: whether a repository is open, the panels'
// visibility, whether a tab can be reopened and the favorite repositories.
let state = { repo: false, left: true, details: true, reopen: false, favorites: [] };
let win = null;

const send = (cmd, ...args) => win?.webContents.send('menu:command', cmd, ...args);
const item = (label, cmd, accelerator, extra = {}) => ({ label, accelerator, click: () => send(cmd), ...extra });
// A shortcut the page handles: show it, don't register it.
const shown = (label, cmd, accelerator, extra = {}) =>
  item(label, cmd, accelerator, { registerAccelerator: false, ...extra });
const sep = { type: 'separator' };

function about() {
  dialog.showMessageBox(win, {
    type: 'info',
    title: `About ${app.name}`,
    message: `${app.name} ${app.getVersion()}`,
    detail: `A small local Git GUI with the basics: commit graph, staging, branches, remotes, stashes.\n\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}\n\n${HOME}`,
    buttons: ['OK'],
  });
}

function template() {
  const mac = process.platform === 'darwin';
  const repo = { enabled: state.repo };
  const favorites = state.favorites
    .slice(0, 9)
    .map((f, i) =>
      item(f.name, `favorite:${i}`, `CmdOrCtrl+Alt+${i + 1}`, { registerAccelerator: false, toolTip: f.path }),
    );
  return [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { label: `About ${app.name}`, click: about },
              sep,
              shown('Preferences…', 'preferences', 'Cmd+,'),
              sep,
              { role: 'services' },
              sep,
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              sep,
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: '&File',
      submenu: [
        shown('New &Tab', 'newTab', 'CmdOrCtrl+T'),
        shown('Close Tab', 'closeTab', 'CmdOrCtrl+W'),
        shown('Reopen Closed &Tab', 'reopenTab', 'CmdOrCtrl+Shift+T', { enabled: state.reopen }),
        sep,
        item('Clo&ne Repo…', 'clone', 'CmdOrCtrl+N'),
        item('&Init Repo…', 'init', 'CmdOrCtrl+I'),
        item('&Open Repo…', 'open', 'CmdOrCtrl+O'),
        shown('Open Repo Management', 'repoList', 'CmdOrCtrl+Shift+O'),
        item('Open Repo in External &Editor', 'editor', 'CmdOrCtrl+Shift+E', repo),
        sep,
        item('Open External &Terminal', 'terminal', 'Alt+T', repo),
        item('Open in File Manager', 'fileManager', 'Alt+O', repo),
        ...(mac
          ? []
          : [
              sep,
              shown('&Preferences…', 'preferences', 'Ctrl+,'),
              sep,
              { label: 'E&xit', accelerator: 'Ctrl+Q', click: () => app.quit() },
            ]),
      ],
    },
    {
      label: '&Edit',
      submenu: [
        shown('&Undo', 'undo', 'CmdOrCtrl+Z'),
        shown('&Redo', 'redo', mac ? 'Cmd+Shift+Z' : 'Ctrl+Y'),
        sep,
        { role: 'cut', label: '&Cut', registerAccelerator: false },
        { role: 'copy', label: 'C&opy', registerAccelerator: false },
        { role: 'paste', label: '&Paste', registerAccelerator: false },
        { role: 'selectAll', label: 'Select &All', registerAccelerator: false },
      ],
    },
    {
      label: '&View',
      submenu: [
        {
          label: `&Relaunch ${app.name}`,
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            app.relaunch();
            app.exit(0);
          },
        },
        {
          label: 'Toggle &Full Screen',
          accelerator: mac ? 'Ctrl+Cmd+F' : 'F11',
          click: () => win?.setFullScreen(!win.isFullScreen()),
        },
        sep,
        shown('&Increase Zoom', 'zoomIn', 'CmdOrCtrl+='),
        shown('Decrease Z&oom', 'zoomOut', 'CmdOrCtrl+-'),
        shown('&Reset Zoom', 'zoomReset', 'CmdOrCtrl+0'),
        ...(app.isPackaged
          ? []
          : [
              {
                label: 'Developer',
                submenu: [
                  {
                    label: 'Toggle Developer &Tools',
                    accelerator: 'CmdOrCtrl+Shift+I',
                    click: () => win?.webContents.toggleDevTools(),
                  },
                ],
              },
            ]),
        {
          label: 'Tabs',
          submenu: [
            item('Select Next Tab', 'nextTab', 'Ctrl+Tab'),
            item('Select Previous Tab', 'previousTab', 'Ctrl+Shift+Tab'),
            shown('Open Tabs List', 'tabsList', 'CmdOrCtrl+Shift+A'),
            sep,
            ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => item(`Select Tab ${n}`, `tab:${n - 1}`, `CmdOrCtrl+${n}`)),
          ],
        },
        {
          label: 'Favorites',
          submenu: favorites.length ? favorites : [{ label: 'No favorite repositories', enabled: false }],
        },
        sep,
        shown('Show Left Panel', 'toggleLeft', 'CmdOrCtrl+J', {
          type: 'checkbox',
          checked: state.left,
          enabled: state.repo,
        }),
        shown('Show Commit Details Panel', 'toggleDetails', 'CmdOrCtrl+K', {
          type: 'checkbox',
          checked: state.details,
          enabled: state.repo,
        }),
      ],
    },
    ...(mac ? [{ role: 'windowMenu' }] : []),
    {
      label: '&Help',
      role: mac ? 'help' : undefined,
      submenu: [
        shown('Open Command Palette', 'palette', 'CmdOrCtrl+Shift+P'),
        shown('Keyboard Shortcuts', 'shortcuts', 'CmdOrCtrl+/'),
        item('Activity Log', 'activityLog'),
        sep,
        ...(mac ? [] : [{ label: `About ${app.name}`, click: about }]),
        { label: `Version ${app.getVersion()} (${process.arch})`, enabled: false },
        item('Check for Updates…', 'checkUpdates'),
        { label: 'View Release Notes', click: () => shell.openExternal(`${HOME}/releases`) },
        { label: 'View Support Documentation', click: () => shell.openExternal(`${HOME}#readme`) },
        sep,
        { label: 'Browse or Submit Feature Requests', click: () => shell.openExternal(`${HOME}/issues`) },
      ],
    },
  ];
}

function build() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(template()));
}

module.exports = {
  init(window) {
    win = window;
    build();
  },
  // The page reports what the menu should show; rebuild only on a change.
  update(next) {
    const merged = { ...state, ...next };
    if (JSON.stringify(merged) === JSON.stringify(state)) return;
    state = merged;
    build();
  },
};
