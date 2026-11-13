// The IPC contract between the renderer and the main process: each channel
// and the arguments it carries. The handlers in electron/handlers/, the
// preload bridge and src/api.js are checked against it with `npm run typecheck`.
import type { Ops } from './git/ops';
import type { clone } from './git/repo';

type Repo = string;
type Dir = string;

/** The Init dialog. With `hosted`, the repository is created on that host
 * first (in `owner`: a GitHub account, a Bitbucket workspace or a Data Center
 * project; `project` is a Bitbucket Cloud project key).
 * handlers/repos.js checks every field, so all are optional here. */
export interface CreateOptions {
  name?: string;
  parent?: Dir;
  branch?: string;
  gitignore?: string;
  license?: string;
  hosted?: {
    provider: HostingProvider;
    owner: string;
    project?: string;
    description?: string;
    private?: boolean;
    clone?: boolean;
  };
}

export type HostingProvider = 'github' | 'github-es' | 'bitbucket' | 'bitbucket-dc' | 'gitlab' | 'gitlab-sm' | 'azure';
/** Preferences > Integrations: a GitHub or gitlab.com token, a Bitbucket Cloud
 * API token with its account's email, a Data Center, GitLab Self-Managed or
 * GitHub Enterprise Server, or an Azure DevOps organization; '' disconnects. */
export type HostingCredentials =
  | string
  | { email: string; token: string }
  | { url: string; username: string; token: string }
  | { url: string; token: string }
  | { org: string; token: string };

/** ipcRenderer.invoke → handle() in electron/handlers/. */
export interface Invoke {
  git: [op: keyof Ops, repo: Repo, ...args: unknown[]];
  'git:cancel': [];
  'activity:list': [];
  'agents:log': [];
  'repo:pickDir': [title: string];
  'repo:open': [dir: Dir];
  /** Repositories asked for on the command line or by a git-octa:// link. */
  'app:takeOpens': [];
  'repo:create': [opts?: CreateOptions];
  'init:templates': [];
  'init:accounts': [provider?: HostingProvider];
  'init:projects': [provider: HostingProvider, owner: string];
  'repo:clone': [url: string, dest: Dir, opts?: Parameters<typeof clone>[2]];
  'repo:close': [repo: Repo];
  'app:terminal': [repo: Repo];
  'app:version': [];
  /** Quits and starts the app again (Background transparency takes a relaunch). */
  'app:relaunch': [];
  'app:checkUpdates': [];
  'app:updateState': [];
  'app:downloadUpdate': [];
  'app:installUpdate': [];
  /** Resolves a ReleaseNote the first time after an update, else null. */
  'app:releaseNote': [];
  'app:openFile': [repo: Repo, file: string];
  'app:savePatch': [text: string, name: string];
  'app:pickPatch': [];
  'app:showInFolder': [repo: Repo, file: string];
  'app:openAncestor': [repo: Repo, dir: string];
  'app:openRepoInEditor': [repo: Repo];
  'app:home': [];
  'app:copy': [text: string];
  'agents:status': [];
  'agents:add': [id: string];
  'agents:repos': [];
  'agents:tasks': [];
  'agents:startTask': [dir: string, agent: string, task: string, branch?: string | null];
  'agents:forgetTask': [dir: string];
  'recent:list': [];
  'recent:remove': [dir: Dir];
  'avatar:github': [repo: Repo, email: string];
  'hosting:list': [repo: Repo];
  'hosting:call': [repo: Repo, action: string, remote: string, ...args: unknown[]];
  'hosting:templates': [repo: Repo];
  'hosting:status': [provider: HostingProvider];
  'hosting:setToken': [provider: HostingProvider, value: HostingCredentials];
  'hosting:connectStart': [provider: HostingProvider];
  'hosting:connectWait': [provider: HostingProvider];
  'hosting:connectCancel': [provider: HostingProvider];
  'hosting:repos': [provider: HostingProvider];
  'dash:favorites': [];
  'dash:toggleFavorite': [dir: Dir];
  'dash:summary': [dir: Dir];
  'dash:fetch': [dir: Dir];
  'dash:pull': [dir: Dir];
  'dash:openFolder': [dir: Dir];
  'dash:terminal': [dir: Dir];
  'dash:editor': [dir: Dir];
  'settings:get': [];
  'settings:update': [patch: object];
  /** The interface's preferences (settings.json `ui`), by key. */
  'ui:get': [];
  /** Replaces the given keys' values; null removes a key. */
  'ui:set': [patch: Record<string, unknown>];
  'settings:repo': [repo: Repo];
  'settings:setRepo': [repo: Repo, value: object];
  'gitexe:get': [];
  'gitexe:set': [path: string];
  'gitexe:browse': [];
  'tools:detect': [];
  'fonts:list': [];
  'gitconfig:get': [];
  'gitconfig:set': [key: string, value: string];
  'gitconfig:trust': [dir: string];
  'ssh:generate': [];
  'ssh:browse': [kind: string];
  'ssh:publicKey': [];
  'ssh:addToHost': [provider: HostingProvider];
  'profiles:get': [];
  'profiles:save': [profiles: object];
  'dialog:folder': [title: string, defaultPath?: string];
  'signing:get': [];
  'signing:set': [values: object];
  'signing:keys': [format: string];
  'signing:generate': [passphrase?: string];
  'signing:publicKey': [];
  'signing:browse': [kind: string];
  'ai:setKey': [provider: string, key: string];
  'ai:test': [provider: string];
  'ai:models': [provider: string];
  'ai:commitMessage': [repo: Repo, amend?: boolean | string];
  'ai:stashMessage': [repo: Repo];
  'ai:regroup': [repo: Repo, newest: string, oldest?: string];
  /** Error reports (electron/reporting.js). `id`: an error's report ID, or
   * null to start one the user writes (Help > Report a Problem). */
  'report:preview': [id: string | null];
  /** The exact data a report would send, with the optional `keys` ticked. */
  'report:event': [id: string, keys?: string[], extra?: ReportExtra];
  'report:send': [id: string, keys?: string[], extra?: ReportExtra];
  /** Errors waiting to be offered as reports (see 'report:pending'). */
  'report:pending': [];
  'report:openLogs': [];
}

/** What the user typed into a report. */
export interface ReportExtra {
  comment?: string;
  email?: string;
}

/** An error the user may report: `ask` to show it first, else send it as it is. */
export interface ReportOffer {
  id: string;
  ask: boolean;
}

/** ipcRenderer.send → listen() in electron/handlers/ (no reply). */
export interface Send {
  'menu:state': [state: object];
  /** `useConnected`: send the connected account's answer the user agreed to. */
  'askpass:reply': [id: number, value: string | null, useConnected?: boolean];
  'window:focus': [];
  'window:reload': [];
  'window:theme': [theme: 'dark' | 'light' | 'system'];
  'window:icon': [variant: string];
  /** A bug in the page (main.jsx, ErrorBoundary), for reporting.js. */
  'report:capture': [error: { message: string; stack?: string }];
}

/** webContents.send in the main process → the renderer. */
export interface Events {
  'menu:command': [cmd: string];
  /** 'status': only the index changed, so only the status needs reading. */
  'repo:changed': [scope: 'status' | 'full'];
  /** `connected`: a connected account could answer; `command` is the local git command asking. */
  'askpass:prompt': [id: number, prompt: string, connected: { command: string } | null];
  'git:network': [count: number];
  'activity:changed': [];
  /** A coding agent added to agent-activity.jsonl (agents:log). */
  'agents:logChanged': [];
  'updates:state': [state: UpdateState];
  /** Repositories are waiting in app:takeOpens. */
  'app:open': [];
  /** Errors are waiting in report:pending. */
  'report:pending': [];
}

/** electron/updates.js: an update offered in the status bar. */
export interface UpdateState {
  status: 'idle' | 'available' | 'downloading' | 'ready' | 'error';
  version?: string;
  percent?: number;
  /** false: this format can't update itself; `url` is the release page. */
  installable?: boolean;
  url?: string;
  /** Why the last check failed (status 'error'). */
  error?: string;
}

/** electron/updates.js: the version this start is announcing, once after an
 * update, with its entry on the website's changelog. */
export interface ReleaseNote {
  version: string;
  url: string;
}

/** What every handle() resolves with, so error messages survive IPC. */
export type Result = { ok: true; data: any } | { ok: false; error: string; report?: ReportOffer };
