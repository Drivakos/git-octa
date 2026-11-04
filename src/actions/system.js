// The OS and the app shell: clipboard, terminal, editor, external tools, toasts.
export default function systemActions(ctx) {
  const { api, toast } = ctx;
  return {
    terminal: () => api.openTerminal().catch((e) => toast(e.message, 'error')),
    notify: (text) => toast(text),
    copy: (text) =>
      api
        .copy(text)
        .then(() => toast('Copied to clipboard'))
        .catch((e) => toast(e.message, 'error')),
    // The branch, recent commits and uncommitted changes as Markdown, to paste into an AI chat.
    copyContext: () =>
      api
        .git('llmContext')
        .then((text) => api.copy(text))
        .then(() => toast('Copied the branch and its changes for an AI chat'))
        .catch((e) => toast(e.message, 'error')),
    showInFolder: (path = '') => api.showInFolder(path).catch((e) => toast(e.message, 'error')),
    openAncestor: (dir) => api.openAncestor(dir).catch((e) => toast(e.message, 'error')),
    // Pull Requests and Issues (left panel).
    openUrl: (url) => window.open(url, '_blank'),
    toast: (message) => toast(message, 'success'),
    toastError: (message) => toast(message, 'error'),
    openFile: (file) => api.openFile(file).catch((e) => toast(e.message, 'error')),
    // "Open in external diff tool": `at` is 'unstaged', 'staged'
    // or a commit. The tool runs on its own; nothing waits for it to close.
    difftool: (path, at) => {
      api.git('difftool', path, at).catch((e) => toast(e.message, 'error'));
    },
    openRepoInEditor: () => api.openRepoInEditor().catch((e) => toast(e.message, 'error')),
  };
}
