import { useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { DEFAULT_COLUMNS } from './Graph.jsx';
import { formatDate, LOCALES, localeName } from '../datefmt.js';
import { ENCODINGS } from '../encodings.js';
import { keyLabel } from '../keys.js';
import { Bar, Loader, Shape, Spinner } from './Loading.jsx';

// Full-window preferences: "Exit Preferences",
// app-wide sections, then a "This Repository" group for the open
// repository. Each page is a column of setting rows (label, control, help).

// The app-wide sections, in order.
const APP_SECTIONS = [
  ['general', 'General', 'gear'],
  ['profile', 'Profiles', 'user'],
  ['ssh', 'SSH', 'shield'],
  ['integrations', 'Integrations', 'cloud'],
  ['ai', 'AI', 'sparkles'],
  ['tools', 'External Tools', 'wrench'],
  ['notifications', 'Notifications', 'bell'],
  ['ui', 'UI Customization', 'palette'],
  ['signing', 'Commit Signing', 'pen'],
  ['editor', 'Editor', 'code'],
  ['experimental', 'Experimental', 'flask'],
];
const REPO_SECTIONS = [
  ['encoding', 'Encoding', 'type'],
  ['gitflow', 'Gitflow', 'gitflow'],
  ['hooks', 'Git Hooks', 'braces'],
  ['commit', 'Commit', 'commit'],
  ['conflicts', 'Conflict Warnings', 'warning'],
  ['lfs', 'LFS', 'file'],
  ['sparse', 'Sparse Checkout', 'layers'],
  ['agents', 'Coding Agents', 'terminal'],
];

// What Preferences search matches, besides each section's title: the
// settings on its page. Keep in step with the pages below.
const KEYWORDS = {
  general:
    'background fetch auto-fetch interval minutes check for updates automatically new version release auto-prune update submodules automatically default pull rebase fast-forward initial branch default branch name load the whole history commits to load at first lazy load older commits scrolling remember tabs saved credentials passwords warn about conflicts target branch',
  profile: 'my profiles profile name author name author email identity user .gitconfig',
  ssh: 'ssh private key public key use the system ssh agent create an ssh key pair generate copy public key add public key to github bitbucket',
  integrations:
    'github gitlab gitlab self-managed bitbucket bitbucket data center azure devops server personal access token api token organization authorize sign in connect disconnect oauth pull requests merge requests issues ssh key',
  ai: 'ai features provider openai anthropic claude gemini azure ollama openai-compatible api key model sending code custom instructions commit messages stash messages regroup commits',
  tools:
    'external merge tool diff tool external editor open file command open repo command external terminal terminal command',
  notifications: 'system notifications desktop',
  ui: 'theme dark light logo where notifications appear toasts date/time locale date format date word format long date format text under toolbar icons labels spell-check spellcheck author initials avatars gravatar branches shown in the graph auto-focus refs column author date message description sha changes graph lines slim graph column dim other branches hovering faded label left panel zoom columns',
  signing:
    'gpg format openpgp ssh gpg program signing key create a gpg key generate sign every commit sign every tag passphrase',
  editor:
    'font monospace font size tab size line endings eol crlf lf syntax highlighting show line numbers word wrap default diff view inline split hunk',
  experimental: 'git executable bundled git system git openssh',
  encoding: 'default encoding charset utf-8 windows-1252 latin',
  gitflow: 'gitflow branches prefixes feature release hotfix support develop master main initialize version tag',
  hooks: 'git hooks folder directory core.hookspath commit without running hooks no-verify pre-commit',
  commit:
    'push right after committing no-verify hooks merge behavior squash commit template start new messages from the template strip comment lines summary description',
  conflicts: 'conflict warnings warn about conflicts target branches current target',
  lfs: 'git lfs large files set up lfs initialize tracked patterns track untrack lfs pull fetch',
  sparse: 'sparse checkout paths to include cone disable sparse checkout reapply',
  agents:
    'coding agents mcp model context protocol server claude code codex ai let agents read change write stage commit allow access',
};

// Every word of the query appears in the text.
const matchesQuery = (text, words) => {
  const t = text.toLowerCase();
  return words.every((w) => t.includes(w));
};

// One-click custom instructions, offered under each AI feature.
const SNIPPETS = {
  global: [
    ['Answer in <language>', 'Write every answer in <language>.'],
    ['Be brief', 'Keep it short; skip filler.'],
    ['Technical tone', 'Use a technical, professional tone suitable for a development team.'],
  ],
  commitMessage: [
    [
      'Conventional Commits style',
      'Use the Conventional Commits format: type(scope): description, with types feat, fix, docs, style, refactor, perf, test, build, ci, chore.',
    ],
    ['50 character limit', 'Keep the summary under 50 characters.'],
    ['No body', 'Write only the summary line, with no body.'],
    [
      'Mention the issue',
      'Include the issue number when the branch name has one, e.g. "fix: handle empty input (#123)".',
    ],
    ['Imperative mood', 'Write the summary in the imperative mood ("Add", "Fix", "Update").'],
  ],
  regroup: [
    ['Separate tests', 'Put test changes in their own commit.'],
    ['Fewer commits', 'Prefer fewer, larger commits; split only clearly unrelated changes.'],
    ['Conventional Commits style', 'Use the Conventional Commits format: type(scope): description.'],
  ],
  stashMessage: [
    ['Lead with the branch', 'Start with the branch name in brackets: "[branch] description".'],
    ['Action verbs', 'Start with a verb such as "Adding", "Fixing" or "Refactoring".'],
  ],
};

function Row({ label, help, warn, children, wide }) {
  return (
    <div className={`pref-row ${wide ? 'wide' : ''}`}>
      {label != null && <div className="pref-label">{label}</div>}
      <div className="pref-control">
        {children}
        {help && <div className="pref-help">{help}</div>}
        {warn && (
          <div className="pref-warn">
            <Icon name="warning" size={13} /> {warn}
          </div>
        )}
      </div>
    </div>
  );
}

const Check = ({ checked, onChange, children }) => (
  <label className="check">
    <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /> {children}
  </label>
);

// A bare checkbox in the control column.
const box = (checked, onChange, test) => (
  <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} data-test={test} />
);

// A text box that saves when it loses focus (or on Enter).
function SavedInput({ value, onSave, multiline, ...rest }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  const commit = () => {
    if ((value ?? '') !== v) onSave(v);
  };
  return multiline ? (
    <textarea {...rest} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} />
  ) : (
    <input
      {...rest}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

function General({ ui, toast }) {
  const [cfg, setCfg] = useState(null);
  const [prefs, setPrefs] = useState(null);
  useEffect(() => {
    api
      .gitConfigGet()
      .then(setCfg)
      .catch(() => setCfg({}));
    api
      .settingsGet()
      .then(setPrefs)
      .catch(() => {});
  }, []);
  const saveConfig = (key, value) =>
    api
      .gitConfigSet(key, value)
      .then((c) => {
        setCfg(c);
        toast('Saved to your global git config', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  const g = prefs?.general;
  const saveGeneral = (patch) =>
    api
      .settingsUpdate({ general: patch })
      .then(setPrefs)
      .catch((e) => toast(e.message, 'error'));
  const commits = ui.commitLoading;
  const [initial, setInitial] = useState(String(commits.initial));
  const helpers = prefs?.credentialHelpers ?? [];
  return (
    <>
      <Row
        label="Background fetch (minutes)"
        help="In minutes, between 0 and 60 (0 disables auto-fetch). Fetches all remotes."
      >
        <input
          type="number"
          min="0"
          max="60"
          className="num"
          value={ui.autoFetch}
          onChange={(e) => ui.setAutoFetch(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
        />
      </Row>
      <Row label="Auto-Prune" help="Remove remote branches that were deleted on the remote whenever you fetch.">
        <input
          type="checkbox"
          checked={g?.autoPrune !== false}
          disabled={!g}
          onChange={(e) => saveGeneral({ autoPrune: e.target.checked })}
          data-test="auto-prune"
        />
      </Row>
      <Row
        label="Check for updates automatically"
        help="Look for a new Git Octa release on GitHub at launch and then every 4 hours. Nothing downloads until you click Update in the status bar."
      >
        <input
          type="checkbox"
          checked={g?.checkUpdates !== false}
          disabled={!g}
          onChange={(e) => saveGeneral({ checkUpdates: e.target.checked })}
          data-test="check-updates"
        />
      </Row>
      <Row label="Update submodules automatically">
        <Check checked={!!g?.updateSubmodules} onChange={(v) => saveGeneral({ updateSubmodules: v })}>
          Run a submodule update after checkout, pull, merge and similar actions
        </Check>
      </Row>
      <Row label="Default Pull" help="What the Pull button does.">
        <select value={ui.pullMode} onChange={(e) => ui.setPullMode(e.target.value)}>
          <option value="ff">Fetch and merge (fast-forward if possible)</option>
          <option value="ff-only">Fast-forward only</option>
          <option value="rebase">Fetch and rebase</option>
        </select>
      </Row>
      <Row
        label="Initial branch for new repositories"
        help="Sets the default branch name when initializing new repositories (init.defaultBranch in your global git config)."
      >
        <SavedInput
          value={cfg?.['init.defaultBranch']}
          placeholder="master"
          spellCheck={false}
          onSave={(v) => saveConfig('init.defaultBranch', v)}
        />
      </Row>
      <Row
        label={'Delete ".orig" files after merging'}
        help="The external merge tool otherwise leaves a .orig backup of each conflicted file."
      >
        <input
          type="checkbox"
          checked={g?.deleteOrig !== false}
          disabled={!g}
          onChange={(e) => saveGeneral({ deleteOrig: e.target.checked })}
        />
      </Row>
      <Row label="Load the whole history" warn="Enabling this option may slow the graph down in large repositories.">
        <input
          type="checkbox"
          checked={commits.showAll}
          onChange={(e) => ui.setCommitLoading({ showAll: e.target.checked })}
          data-test="show-all-commits"
        />
      </Row>
      <Row
        label="Commits to load at first"
        help="Minimum 500. With lazy loading on, more commits load when you reach the oldest one in the graph."
        warn="Increasing this value may slow the graph down."
      >
        <input
          type="number"
          min="500"
          step="500"
          value={initial}
          disabled={commits.showAll}
          data-test="initial-commits"
          onChange={(e) => setInitial(e.target.value)}
          onBlur={() => {
            const n = Math.max(500, Math.round(Number(initial) || 2000));
            setInitial(String(n));
            if (n !== commits.initial) ui.setCommitLoading({ initial: n });
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row label="Load older commits while scrolling">
        <input
          type="checkbox"
          checked={commits.lazy}
          disabled={commits.showAll}
          onChange={(e) => ui.setCommitLoading({ lazy: e.target.checked })}
        />
      </Row>
      <Row
        label="Remember tabs"
        help="Reopen the repositories you had open, and their tab groups, when the app starts."
      >
        <input type="checkbox" checked={ui.rememberTabs} onChange={(e) => ui.setRememberTabs(e.target.checked)} />
      </Row>
      <Row
        label="Saved credentials"
        help={
          helpers.length
            ? `Git Octa never stores credentials. Git's credential helper (${helpers.join(', ')}) keeps them; remove them there, e.g. with your system's keyring app.`
            : 'Git Octa never stores credentials, and git has no credential helper set, so nothing is saved.'
        }
      >
        <span className="muted">{helpers.length ? helpers.join(', ') : 'Nothing stored'}</span>
      </Row>
      <Row
        label="Warn about conflicts with the target branch"
        help="Unchecking this turns conflict detection off for all repositories. You can turn it off for one repository in its Conflict Warnings preferences."
      >
        <input
          type="checkbox"
          checked={ui.conflictDetection}
          onChange={(e) => ui.setConflictDetection(e.target.checked)}
        />
      </Row>
    </>
  );
}

const initials = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

// Profiles: author identities to switch between. The active one
// is written to the global .gitconfig unless that is turned off, in which
// case only Git Octa's own commits use it.
function Profiles({ toast, onChange }) {
  const [p, setP] = useState(null);
  const [editing, setEditing] = useState(null);
  // Each change builds on the one before it, even before that one is saved.
  const latest = useRef(null);
  useEffect(() => {
    api
      .profilesGet()
      .then((v) => {
        latest.current = v;
        setP(v);
      })
      .catch((e) => toast(e.message, 'error'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return null;
  const save = (next, message = 'Saved') => {
    latest.current = next;
    return api
      .profilesSave(next)
      .then((v) => {
        if (latest.current === next) latest.current = v;
        setP(v);
        onChange();
        toast(message, 'success');
        return v;
      })
      .catch((e) => {
        toast(e.message, 'error');
        return null;
      });
  };
  const update = (id, patch) =>
    save({ ...latest.current, list: latest.current.list.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const add = async () => {
    const v = await save(
      { ...p, list: [...p.list, { id: '', name: `Profile ${p.list.length + 1}`, authorName: '', authorEmail: '' }] },
      'Profile added',
    );
    if (v) setEditing(v.list[v.list.length - 1].id);
  };
  const remove = (x) => save({ ...p, list: p.list.filter((y) => y.id !== x.id) }, `Deleted ${x.name}`);
  return (
    <>
      <p className="pref-intro">
        Profiles keep separate author identities, e.g. for work and personal projects. Switch between them here; a
        repository's own config still overrides the profile.
      </p>
      <div className="profiles-box">
        <h3>My Profiles</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={p.syncGitconfig !== false}
            onChange={(e) => save({ ...p, syncGitconfig: e.target.checked })}
            data-test="sync-gitconfig"
          />
          Keep my .gitconfig updated with my Git Octa profile
        </label>
        <div className="pref-help">
          When checked, switching profiles updates your global .gitconfig with the profile's author name and email. When
          unchecked, only Git Octa's commits use them.
        </div>
      </div>
      <div className="profile-table">
        <div className="profile-head">
          <span>Profile Name</span>
          <span>Author Name</span>
          <span>Author Email</span>
          <span />
        </div>
        {p.list.map((x) => (
          <div key={x.id} className={`profile-item ${x.id === p.active ? 'active' : ''}`} data-test="profile-row">
            <div className="profile-row">
              <span className="profile-name">
                {x.id === p.active && (
                  <span className="profile-check" title="Current profile">
                    <Icon name="check" size={10} />
                  </span>
                )}
                <span className="pref-avatar">{initials(x.name)}</span> {x.name}
              </span>
              <span className="muted">{x.authorName || '—'}</span>
              <span className="muted">{x.authorEmail || '—'}</span>
              <span className="profile-actions">
                {x.id !== p.active && (
                  <button className="btn-outline" onClick={() => save({ ...p, active: x.id }, `Switched to ${x.name}`)}>
                    Switch
                  </button>
                )}
                <button className="btn-outline" onClick={() => setEditing(editing === x.id ? null : x.id)}>
                  {editing === x.id ? 'Done' : 'Edit'}
                </button>
                {p.list.length > 1 && (
                  <button className="btn-outline red" onClick={() => remove(x)} title="Delete profile">
                    Delete
                  </button>
                )}
              </span>
            </div>
            {editing === x.id && (
              <div className="profile-edit">
                <Row label="Profile Name">
                  <SavedInput
                    value={x.name}
                    spellCheck={false}
                    onSave={(v) => update(x.id, { name: v })}
                    data-test="profile-name"
                  />
                </Row>
                <Row label="Author Name">
                  <SavedInput
                    value={x.authorName}
                    placeholder="Ada Lovelace"
                    spellCheck={false}
                    onSave={(v) => update(x.id, { authorName: v })}
                    data-test="profile-author"
                  />
                </Row>
                <Row label="Author Email">
                  <SavedInput
                    value={x.authorEmail}
                    placeholder="ada@example.com"
                    spellCheck={false}
                    onSave={(v) => update(x.id, { authorEmail: v })}
                    data-test="profile-email"
                  />
                </Row>
              </div>
            )}
          </div>
        ))}
      </div>
      <button className="btn-outline" onClick={add} data-test="add-profile">
        <Icon name="plus" size={13} /> Add Profile
      </button>
    </>
  );
}

function Instructions({ label, help, feature, ai, save }) {
  const value = ai.instructions[feature] ?? '';
  const add = (text) => save({ instructions: { [feature]: value.trim() ? `${value.trim()}\n${text}` : text } });
  return (
    <Row label={label} help={help} wide>
      <SavedInput
        multiline
        rows={3}
        value={value}
        placeholder="Custom instructions (optional)"
        onSave={(v) => save({ instructions: { [feature]: v } })}
      />
      <div className="snippets">
        {SNIPPETS[feature].map(([name, text]) => (
          <button key={name} className="snippet" title={text} onClick={() => add(text)}>
            + {name}
          </button>
        ))}
      </div>
    </Row>
  );
}

// Preferences > Integrations: a page per Git host, picked from the column
// next to the main navigation. Each connects an account for the left panel's
// Pull Requests and Issues sections and for HTTPS pushes and pulls there.
const INTEGRATIONS = [
  { id: 'github', label: 'GitHub', icon: 'github', keywords: 'github personal access token oauth device code' },
  {
    id: 'github-es',
    label: 'GitHub Enterprise Server',
    icon: 'github',
    keywords: 'github enterprise server ghe ghes self-hosted personal access token',
  },
  {
    id: 'gitlab',
    label: 'GitLab',
    icon: 'gitlab',
    keywords: 'gitlab gitlab.com merge requests personal access token oauth',
  },
  {
    id: 'gitlab-sm',
    label: 'GitLab Self-Managed',
    icon: 'gitlab',
    keywords: 'gitlab self-managed self-hosted server merge requests personal access token',
  },
  { id: 'bitbucket', label: 'Bitbucket', icon: 'bitbucket', keywords: 'bitbucket cloud atlassian api token oauth' },
  {
    id: 'bitbucket-dc',
    label: 'Bitbucket Data Center',
    icon: 'bitbucket',
    keywords: 'bitbucket data center server self-hosted http access token',
  },
  {
    id: 'azure',
    label: 'Azure DevOps',
    icon: 'azure',
    keywords: 'azure devops repos microsoft organization personal access token',
  },
];

// One provider's status and the actions its page shares: save a token
// (value '' disconnects) and, where the build can, sign in through the browser.
function useIntegration(id, toast) {
  const { label } = INTEGRATIONS.find((x) => x.id === id);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // { mode: 'browser' | 'device', uri, userCode? }
  useEffect(() => {
    let live = true;
    api
      .hostingStatus(id)
      .then((s) => live && setStatus(s))
      .catch((e) => live && setStatus({ source: null, error: e.message }));
    return () => {
      live = false;
      api.hostingConnectCancel(id).catch(() => {});
    };
  }, [id]);
  const save = async (value, saved = `${label} saved`) => {
    setBusy(true);
    try {
      setStatus(await api.hostingSetToken(id, value));
      toast(value ? saved : `Disconnected from ${label}`, 'success');
      return true;
    } catch (e) {
      toast(e.message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const connect = async (at = '') => {
    setBusy(true);
    try {
      const p = await api.hostingConnectStart(id);
      setPending(p);
      if (p.mode === 'browser') window.open(p.uri, '_blank');
      const next = await api.hostingConnectWait(id);
      if (next) {
        setStatus(next);
        toast(next.login ? `Connected to ${label} as ${at}${next.login}` : `Connected to ${label}`, 'success');
      }
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setPending(null);
      setBusy(false);
    }
  };
  const cancel = () => api.hostingConnectCancel(id).catch(() => {});
  return { status, busy, pending, save, connect, cancel };
}

// The connected account: picture, name, a "Connected" mark and Disconnect.
// `detail` says how it's connected; `onDisconnect` is left out where there's
// nothing to forget here (a token from the environment).
function AccountCard({ id, status, at = '', detail, busy, onDisconnect }) {
  if (!status) return <AccountCardSkeleton />;
  if (!status.source && !status.login) return null;
  const ok = Boolean(status.login);
  return (
    <div className={`account-card ${ok ? '' : 'bad'}`} data-test={`${id}-status`}>
      {status.avatar ? (
        <img className="account-avatar" src={status.avatar} alt="" />
      ) : (
        <span className="account-avatar">{initials(status.name || status.login || '?')}</span>
      )}
      <div className="account-who">
        {ok ? (
          <>
            <div className="account-name">
              {at}
              {status.login}
              {status.name && status.name !== status.login ? <span className="muted"> ({status.name})</span> : null}
            </div>
            {detail && <div className="account-detail">{detail}</div>}
          </>
        ) : (
          <div className="error-text">{status.error ?? 'The credentials could not be checked.'}</div>
        )}
      </div>
      {ok && (
        <span className="account-ok">
          <Icon name="check2" size={15} /> Connected
        </span>
      )}
      {onDisconnect && (
        <button className="btn-outline red" data-test={`${id}-disconnect`} disabled={busy} onClick={onDisconnect}>
          Disconnect
        </button>
      )}
    </div>
  );
}

// The account card while the account is checked.
const AccountCardSkeleton = () => (
  <Shape className="account-card" label="Checking the account">
    <Bar w={40} h={40} style={{ borderRadius: 6 }} />
    <div className="account-who">
      <div className="account-name sk-flow">
        <Bar w={110} h={12} />
      </div>
      <div className="account-detail sk-flow">
        <Bar w={170} h={10} />
      </div>
    </div>
    <Bar w={92} h={12} />
  </Shape>
);

// "Not connected." and what still works without an account.
const NotConnected = ({ id, children }) => (
  <div className="muted" data-test={`${id}-status`}>
    {children}
  </div>
);

// Waiting for the browser (or a device code) during "Connect to …".
function Authorize({ id, name, pending, cancel }) {
  if (!pending) return null;
  const open = () => {
    if (pending.userCode) api.copy(pending.userCode).catch(() => {});
    window.open(pending.uri, '_blank');
  };
  return (
    <Row label={`Authorize on ${name}`}>
      <div className="gh-device" data-test={`${id}-${pending.mode === 'device' ? 'device' : 'browser'}`}>
        {pending.mode === 'device' ? (
          <>
            <div className="muted">Enter this code on {name} to let Git Octa use your account:</div>
            <code className="gh-device-code" data-test={`${id}-code`}>
              {pending.userCode}
            </code>
          </>
        ) : (
          <div className="muted">
            Authorize Git Octa in your browser. You&apos;ll come back here when it&apos;s done.
          </div>
        )}
        <div className="input-row">
          <button className="btn-outline green" onClick={open}>
            {pending.mode === 'device' ? `Copy code and open ${name}` : `Open ${name} again`}
          </button>
          <button className="btn-outline" onClick={cancel}>
            Cancel
          </button>
        </div>
        <div className="muted">Waiting for {name}…</div>
      </div>
    </Row>
  );
}

// A password box with Save, for tokens.
function TokenInput({ test, value, setValue, placeholder, busy, ready = value.trim(), onSave }) {
  return (
    <div className="input-row">
      <input
        type="password"
        value={value}
        data-test={test}
        spellCheck={false}
        disabled={busy}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && ready && onSave()}
      />
      <button className="btn-outline green" disabled={busy || !ready} onClick={onSave}>
        Save
      </button>
    </div>
  );
}

// A plain text box in the control column.
const Field = ({ test, value, setValue, placeholder, busy, type }) => (
  <div className="input-row">
    <input
      type={type}
      value={value}
      data-test={test}
      spellCheck={false}
      disabled={busy}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
    />
  </div>
);

// Adds Preferences > SSH's public key to the connected account, or says where
// to add it by hand (`manual`: a link, for hosts without an API for it).
function SshKeyRow({ id, name, connected, manual, toast, setSection }) {
  const [ssh, setSsh] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .settingsGet()
      .then((s) => setSsh(s.ssh))
      .catch(() => setSsh({}));
  }, []);
  if (!ssh) return null;
  const copy = () =>
    api
      .sshPublicKey()
      .then((k) => api.copy(k))
      .then(() => toast('Public key copied to clipboard', 'success'))
      .catch((e) => toast(e.message, 'error'));
  const add = async () => {
    setBusy(true);
    try {
      await api.sshAddToHost(id);
      toast(`Public key added to your ${name} account`, 'success');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  if (!ssh.publicKey)
    return (
      <Row
        label="SSH key"
        help="Git Octa uses your SSH agent and its usual keys. Choose or create a key to add it here."
      >
        <div className="input-row">
          <button className="btn-outline" onClick={() => setSection('ssh')}>
            Set up an SSH key
          </button>
        </div>
      </Row>
    );
  return (
    <Row
      label="SSH key"
      help={
        manual ? (
          <>
            {name} has no API for SSH keys. Copy the public key and add it under{' '}
            <a href={manual} target="_blank" rel="noreferrer">
              User settings &gt; SSH public keys
            </a>
            .
          </>
        ) : connected ? (
          `Adds ${ssh.publicKey} to your ${name} account, so SSH remotes there accept it.`
        ) : (
          `Connect ${name} above to add ${ssh.publicKey} to your account.`
        )
      }
    >
      <div className="input-row">
        {!manual && (
          <button className="btn-outline green" disabled={busy || !connected} onClick={add} data-test={`${id}-ssh-add`}>
            Add public key to {name}
          </button>
        )}
        <button className="btn-outline" onClick={copy}>
          Copy Public Key
        </button>
      </div>
    </Row>
  );
}

function Integrations({ toast, sub, setSub, words, setSection }) {
  // While searching, the column keeps the providers that match (all of them
  // when the match was on the page's common settings).
  const hits = INTEGRATIONS.filter((x) => !words.length || matchesQuery(`${x.label} ${x.keywords}`, words));
  const shown = hits.length ? hits : INTEGRATIONS;
  const current = shown.find((x) => x.id === sub) ?? shown[0];
  const pages = {
    github: GitHubIntegration,
    'github-es': GitHubServerIntegration,
    gitlab: GitLabIntegration,
    'gitlab-sm': GitLabServerIntegration,
    bitbucket: BitbucketIntegration,
    'bitbucket-dc': BitbucketServerIntegration,
    azure: AzureIntegration,
  };
  const Page = pages[current.id];
  return (
    <div className="prefs-split">
      <nav className="prefs-subnav" data-test="integrations-nav">
        {shown.map((x) => (
          <button
            key={x.id}
            className={`pref-subnav ${x.id === current.id ? 'on' : ''}`}
            data-integration={x.id}
            onClick={() => setSub(x.id)}
          >
            <Icon name={x.icon} size={17} /> {x.label}
          </button>
        ))}
      </nav>
      <div className="prefs-page">
        <h2>{current.label}</h2>
        <Page key={current.id} toast={toast} setSection={setSection} />
      </div>
    </div>
  );
}

// "Connect to GitHub" signs in through the browser (or with a code to enter
// on GitHub when the build has no client secret); a token can also be
// pasted. Without either, Git Octa uses GITHUB_TOKEN / GH_TOKEN or the
// GitHub CLI's login for the API only.
function GitHubIntegration({ toast, setSection }) {
  const { status, busy, pending, save, connect, cancel } = useIntegration('github', toast);
  const [token, setToken] = useState('');
  const from = {
    saved: 'Signed in through Git Octa',
    env: 'From the GITHUB_TOKEN / GH_TOKEN environment variable',
    gh: 'From your GitHub CLI login',
  };
  const connected = status?.source === 'saved';
  return (
    <>
      <p className="pref-intro">
        Pull requests and issues of github.com repositories show in the left panel, and git pushes and pulls over HTTPS
        without asking for a password. Git Octa talks to GitHub directly; nothing goes through a Git Octa server.
      </p>
      <AccountCard
        id="github"
        status={status}
        at="@"
        detail={from[status?.source]}
        busy={busy}
        onDisconnect={connected ? () => save('') : null}
      />
      {status && !status.source && (
        <NotConnected id="github">
          Not connected. Pull requests and issues of public repositories still show, without the &quot;my&quot; filters.
        </NotConnected>
      )}
      {status && (!connected || status.reconnect) && (
        <Row label="Sign in">
          <div className="input-row">
            <button
              className="btn-outline green"
              data-test="github-connect"
              disabled={busy || status.signIn === false}
              onClick={() => connect('@')}
              title={
                status.signIn === false
                  ? 'Browser sign-in is not set up in this build. Use a personal access token.'
                  : undefined
              }
            >
              <Icon name="github" size={13} /> Connect to GitHub
            </button>
          </div>
        </Row>
      )}
      {connected && (
        <div className="pref-help account-help">
          Disconnecting removes the token from this computer. To revoke it, visit{' '}
          <a href="https://github.com/settings/applications" target="_blank" rel="noreferrer">
            your authorized applications
          </a>{' '}
          on GitHub.
        </div>
      )}
      <Authorize id="github" name="GitHub" pending={pending} cancel={cancel} />
      <Row
        label="Personal access token"
        help="Instead of signing in: a classic token with the repo scope, or a fine-grained token that can read pull requests and issues."
      >
        <TokenInput
          test="github-token"
          value={token}
          setValue={setToken}
          busy={busy}
          placeholder={connected ? 'Connected. Enter a token to replace the login' : 'Paste a GitHub token'}
          onSave={async () => (await save(token, 'GitHub token saved')) && setToken('')}
        />
        <div className="pref-help">
          <a
            href="https://github.com/settings/tokens/new?scopes=repo,read:org,workflow,write:public_key&amp;description=Git%20Octa"
            target="_blank"
            rel="noreferrer"
          >
            Generate a token on GitHub.
          </a>
        </div>
      </Row>
      <SshKeyRow id="github" name="GitHub" connected={connected} toast={toast} setSection={setSection} />
    </>
  );
}

// A GitHub Enterprise Server: its address and a personal access token.
function GitHubServerIntegration({ toast, setSection }) {
  const { status, busy, save } = useIntegration('github-es', toast);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const ready = url.trim() && token.trim();
  const submit = async () => ready && (await save({ url, token }, 'GitHub Enterprise Server saved')) && setToken('');
  let tokenPage = null;
  try {
    const base = url.trim() || status?.url || '';
    if (/^https?:\/\//.test(base))
      tokenPage = `${new URL(base).origin}/settings/tokens/new?scopes=repo,read:org,workflow,write:public_key&description=Git%20Octa`;
  } catch {
    tokenPage = null;
  }
  return (
    <>
      <p className="pref-intro">
        Your company&apos;s own GitHub server. Its pull requests and issues show in the left panel, and git pushes and
        pulls over HTTPS without asking for a password.
      </p>
      <AccountCard
        id="github-es"
        status={status}
        at="@"
        detail={status?.url ? `On ${status.url}` : null}
        busy={busy}
        onDisconnect={status?.source ? () => save('') : null}
      />
      {status && !status.source && <NotConnected id="github-es">Not set up.</NotConnected>}
      <Row label="Server" help="The address you open GitHub at (e.g. https://github.example.com).">
        <Field
          test="github-es-url"
          value={url}
          setValue={setUrl}
          busy={busy}
          placeholder="https://github.example.com"
        />
      </Row>
      <Row
        label="Personal access token"
        help="Create one under your avatar > Settings > Developer settings, with the repo, read:org, workflow and write:public_key scopes."
      >
        <TokenInput
          test="github-es-token"
          value={token}
          setValue={setToken}
          busy={busy}
          ready={ready}
          placeholder={status?.source ? 'Connected. Enter a token to replace it' : 'Paste a personal access token'}
          onSave={submit}
        />
        {tokenPage && (
          <div className="pref-help">
            <a href={tokenPage} target="_blank" rel="noreferrer">
              Create a token on your server.
            </a>
          </div>
        )}
      </Row>
      <SshKeyRow
        id="github-es"
        name="GitHub Enterprise Server"
        connected={Boolean(status?.login)}
        toast={toast}
        setSection={setSection}
      />
    </>
  );
}

// gitlab.com: "Connect to GitLab" signs in through the browser when the
// build has an OAuth application; a personal access token works without one.
function GitLabIntegration({ toast, setSection }) {
  const { status, busy, pending, save, connect, cancel } = useIntegration('gitlab', toast);
  const [token, setToken] = useState('');
  const how = { token: 'With a personal access token', oauth: 'Signed in through GitLab' };
  return (
    <>
      <p className="pref-intro">
        Merge requests and issues of gitlab.com projects show in the left panel, and git pushes and pulls over HTTPS
        without asking for a password. Git Octa talks to GitLab directly.
      </p>
      <AccountCard
        id="gitlab"
        status={status}
        at="@"
        detail={how[status?.source]}
        busy={busy}
        onDisconnect={status?.source ? () => save('') : null}
      />
      {status && !status.source && (
        <NotConnected id="gitlab">
          Not connected. Merge requests and issues of public gitlab.com projects still show, without the &quot;my&quot;
          filters.
        </NotConnected>
      )}
      {status && !status.source && (
        <Row label="Sign in">
          <div className="input-row">
            <button
              className="btn-outline green"
              data-test="gitlab-connect"
              disabled={busy || !status.signIn}
              onClick={() => connect('@')}
              title={
                !status.signIn ? 'Browser sign-in is not set up in this build. Use a personal access token.' : undefined
              }
            >
              <Icon name="gitlab" size={13} /> Connect to GitLab
            </button>
          </div>
        </Row>
      )}
      {status?.source === 'oauth' && (
        <div className="pref-help account-help">
          Disconnecting removes the login from this computer. To revoke it, visit{' '}
          <a href="https://gitlab.com/-/user_settings/applications" target="_blank" rel="noreferrer">
            your authorized applications
          </a>{' '}
          on GitLab.
        </div>
      )}
      <Authorize id="gitlab" name="GitLab" pending={pending} cancel={cancel} />
      <Row
        label="Personal access token"
        help="Instead of signing in: a personal access token with the api scope (it is the one that can write merge requests, issues and SSH keys)."
      >
        <TokenInput
          test="gitlab-token"
          value={token}
          setValue={setToken}
          busy={busy}
          placeholder={status?.source ? 'Connected. Enter a token to replace it' : 'Paste a GitLab token'}
          onSave={async () => (await save(token, 'GitLab token saved')) && setToken('')}
        />
        <div className="pref-help">
          <a
            href="https://gitlab.com/-/user_settings/personal_access_tokens?name=Git%20Octa&amp;scopes=api"
            target="_blank"
            rel="noreferrer"
          >
            Create a token on GitLab.
          </a>
        </div>
      </Row>
      <SshKeyRow id="gitlab" name="GitLab" connected={Boolean(status?.login)} toast={toast} setSection={setSection} />
    </>
  );
}

// A GitLab Self-Managed server: its address and a personal access token.
function GitLabServerIntegration({ toast, setSection }) {
  const { status, busy, save } = useIntegration('gitlab-sm', toast);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const ready = url.trim() && token.trim();
  const submit = async () => ready && (await save({ url, token }, 'GitLab Self-Managed saved')) && setToken('');
  let tokenPage = null;
  try {
    const base = (url.trim() || status?.url || '').replace(/\/+$/, '');
    if (/^https?:\/\//.test(base))
      tokenPage = `${new URL(base).href.replace(/\/+$/, '')}/-/user_settings/personal_access_tokens?name=Git%20Octa&scopes=api`;
  } catch {
    tokenPage = null;
  }
  return (
    <>
      <p className="pref-intro">
        Your company&apos;s own GitLab server. Its merge requests and issues show in the left panel, and git pushes and
        pulls over HTTPS without asking for a password.
      </p>
      <AccountCard
        id="gitlab-sm"
        status={status}
        at="@"
        detail={status?.url ? `On ${status.url}` : null}
        busy={busy}
        onDisconnect={status?.source ? () => save('') : null}
      />
      {status && !status.source && <NotConnected id="gitlab-sm">Not set up.</NotConnected>}
      <Row
        label="Server"
        help="The address you open GitLab at, with its path if it has one (e.g. https://example.com/gitlab)."
      >
        <Field
          test="gitlab-sm-url"
          value={url}
          setValue={setUrl}
          busy={busy}
          placeholder="https://gitlab.example.com"
        />
      </Row>
      <Row
        label="Personal access token"
        help="Create one under your avatar > Edit profile > Access tokens, with the api scope."
      >
        <TokenInput
          test="gitlab-sm-token"
          value={token}
          setValue={setToken}
          busy={busy}
          ready={ready}
          placeholder={status?.source ? 'Connected. Enter a token to replace it' : 'Paste a personal access token'}
          onSave={submit}
        />
        {tokenPage && (
          <div className="pref-help">
            <a href={tokenPage} target="_blank" rel="noreferrer">
              Create a token on your server.
            </a>
          </div>
        )}
      </Row>
      <SshKeyRow
        id="gitlab-sm"
        name="GitLab Self-Managed"
        connected={Boolean(status?.login)}
        toast={toast}
        setSection={setSection}
      />
    </>
  );
}

// Bitbucket Cloud: "Connect to Bitbucket" signs in through the browser when
// the build has an OAuth client; an API token with its account's email
// works without one.
const BITBUCKET_SCOPES =
  'read:user:bitbucket, read:workspace:bitbucket, read:project:bitbucket, read:repository:bitbucket, write:repository:bitbucket, admin:repository:bitbucket, read:pullrequest:bitbucket, write:pullrequest:bitbucket, read:ssh-key:bitbucket, write:ssh-key:bitbucket';
function BitbucketIntegration({ toast, setSection }) {
  const { status, busy, pending, save, connect, cancel } = useIntegration('bitbucket', toast);
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  useEffect(() => {
    if (status?.email) setEmail((e) => e || status.email);
  }, [status?.email]);
  const how = { token: `With an API token for ${status?.email}`, oauth: 'Signed in through Bitbucket' };
  const ready = email.trim() && token.trim();
  return (
    <>
      <p className="pref-intro">
        Pull requests of bitbucket.org repositories show in the left panel, and git pushes and pulls over HTTPS without
        asking for a password. Bitbucket Cloud has no issue tracker, so there is no Issues section.
      </p>
      <AccountCard
        id="bitbucket"
        status={status}
        detail={how[status?.source]}
        busy={busy}
        onDisconnect={status?.source ? () => save('') : null}
      />
      {status && !status.source && (
        <NotConnected id="bitbucket">
          Not connected. Pull requests of public bitbucket.org repositories still show, without the &quot;my&quot;
          filters.
        </NotConnected>
      )}
      {status && !status.source && (
        <Row label="Sign in">
          <div className="input-row">
            <button
              className="btn-outline green"
              data-test="bitbucket-connect"
              disabled={busy || !status.signIn}
              onClick={() => connect()}
              title={!status.signIn ? 'Browser sign-in is not set up in this build. Use an API token.' : undefined}
            >
              <Icon name="bitbucket" size={13} /> Connect to Bitbucket
            </button>
          </div>
        </Row>
      )}
      {status?.source === 'oauth' && (
        <div className="pref-help account-help">
          Disconnecting removes the login from this computer. To revoke it, visit{' '}
          <a href="https://bitbucket.org/account/settings/app-authorizations/" target="_blank" rel="noreferrer">
            your app authorizations
          </a>{' '}
          on Bitbucket.
        </div>
      )}
      <Authorize id="bitbucket" name="Bitbucket" pending={pending} cancel={cancel} />
      <Row
        label="API token"
        help={`Instead of signing in: an Atlassian API token for Bitbucket, with the email address of its account. Give it these scopes: ${BITBUCKET_SCOPES}.`}
      >
        <Field
          test="bitbucket-email"
          type="email"
          value={email}
          setValue={setEmail}
          busy={busy}
          placeholder="Atlassian account email"
        />
        <TokenInput
          test="bitbucket-token"
          value={token}
          setValue={setToken}
          busy={busy}
          ready={ready}
          placeholder={status?.source ? 'Connected. Enter a token to replace it' : 'Paste a Bitbucket API token'}
          onSave={async () => (await save({ email, token }, 'Bitbucket API token saved')) && setToken('')}
        />
        <div className="pref-help">
          <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer">
            Create an API token with scopes on Atlassian.
          </a>
        </div>
      </Row>
      <SshKeyRow
        id="bitbucket"
        name="Bitbucket"
        connected={Boolean(status?.login)}
        toast={toast}
        setSection={setSection}
      />
    </>
  );
}

// Bitbucket Data Center (self-hosted): the server's address, the username and
// an HTTP access token.
function BitbucketServerIntegration({ toast, setSection }) {
  const { status, busy, save } = useIntegration('bitbucket-dc', toast);
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [token, setToken] = useState('');
  const ready = url.trim() && username.trim() && token.trim();
  const submit = async () =>
    ready && (await save({ url, username, token }, 'Bitbucket Data Center saved')) && setToken('');
  return (
    <>
      <p className="pref-intro">
        Your company&apos;s own Bitbucket server. Its pull requests show in the left panel, and git pushes and pulls
        over HTTPS without asking for a password.
      </p>
      <AccountCard
        id="bbdc"
        status={status}
        detail={status?.url ? `On ${status.url}` : null}
        busy={busy}
        onDisconnect={status?.source ? () => save('') : null}
      />
      {status && !status.source && <NotConnected id="bbdc">Not set up.</NotConnected>}
      <Row label="Server" help="The address you open Bitbucket at, with its context path if it has one.">
        <Field test="bbdc-url" value={url} setValue={setUrl} busy={busy} placeholder="https://bitbucket.example.com" />
      </Row>
      <Row label="Username">
        <Field test="bbdc-username" value={username} setValue={setUsername} busy={busy} placeholder="Username" />
      </Row>
      <Row
        label="HTTP access token"
        help="Create one under your Bitbucket profile > Manage account > HTTP access tokens, with Project read and Repository write permissions."
      >
        <TokenInput
          test="bbdc-token"
          value={token}
          setValue={setToken}
          busy={busy}
          ready={ready}
          placeholder={status?.source ? 'Connected. Enter a token to replace it' : 'Paste an HTTP access token'}
          onSave={submit}
        />
      </Row>
      <SshKeyRow
        id="bitbucket-dc"
        name="Bitbucket Data Center"
        connected={Boolean(status?.login)}
        toast={toast}
        setSection={setSection}
      />
    </>
  );
}

// Azure DevOps: an organization and a personal access token.
function AzureIntegration({ toast, setSection }) {
  const { status, busy, save } = useIntegration('azure', toast);
  const [org, setOrg] = useState('');
  const [token, setToken] = useState('');
  useEffect(() => {
    if (status?.org) setOrg((o) => o || status.org);
  }, [status?.org]);
  const ready = org.trim() && token.trim();
  const submit = async () => ready && (await save({ org, token }, 'Azure DevOps saved')) && setToken('');
  const name = /^[\w][\w.-]*$/.test(org.trim()) ? org.trim() : status?.org;
  const settings = (page) => `https://dev.azure.com/${encodeURIComponent(name ?? '')}/_usersSettings/${page}`;
  return (
    <>
      <p className="pref-intro">
        Pull requests of Azure Repos show in the left panel, and git pushes and pulls over HTTPS without asking for a
        password. Work items stay in Azure Boards, so there is no Issues section.
      </p>
      <AccountCard
        id="azure"
        status={status}
        detail={status?.org ? `In the ${status.org} organization` : null}
        busy={busy}
        onDisconnect={status?.source ? () => save('') : null}
      />
      {status && !status.source && <NotConnected id="azure">Not set up.</NotConnected>}
      <Row
        label="Organization"
        help="Its name, as in dev.azure.com/<organization>. The Clone and Init forms list its repositories and projects."
      >
        <Field test="azure-org" value={org} setValue={setOrg} busy={busy} placeholder="contoso" />
      </Row>
      <Row
        label="Personal access token"
        help="Create one under User settings > Personal access tokens, with the scopes Code (Read, write & manage) and Project and Team (Read)."
      >
        <TokenInput
          test="azure-token"
          value={token}
          setValue={setToken}
          busy={busy}
          ready={ready}
          placeholder={status?.source ? 'Connected. Enter a token to replace it' : 'Paste a personal access token'}
          onSave={submit}
        />
        {name && (
          <div className="pref-help">
            <a href={settings('tokens')} target="_blank" rel="noreferrer">
              Create a token in {name}.
            </a>
          </div>
        )}
      </Row>
      <SshKeyRow
        id="azure"
        name="Azure DevOps"
        connected={Boolean(status?.login)}
        manual={settings('keys')}
        toast={toast}
        setSection={setSection}
      />
    </>
  );
}

// The AI page while the settings load: the same rows, with the values to come.
const field = <Bar w={300} h={34} style={{ borderRadius: 'var(--radius)' }} />;
const AiSettingsSkeleton = () => (
  <Shape label="Loading the AI settings">
    <div className="pref-intro">
      <div className="sk-flow">
        <Bar w="92%" h={10} />
      </div>
      <div className="sk-flow">
        <Bar w="40%" h={10} />
      </div>
    </div>
    <Row label="AI features">
      <div className="check sk-flow" style={{ minHeight: 34 }}>
        <Bar w={13} h={13} style={{ borderRadius: 3 }} />
        <Bar w={70} h={10} />
      </div>
      <div className="pref-help sk-flow">
        <Bar w={320} h={9} />
      </div>
    </Row>
    <Row label="Provider">{field}</Row>
    <Row label="URL">{field}</Row>
    <Row label="API Key">
      <div className="input-row">
        {field}
        <Bar w={48} h={34} />
      </div>
    </Row>
    <Row label="Model">{field}</Row>
  </Shape>
);

function AiSettings({ toast }) {
  const [info, setInfo] = useState(null);
  const [keyInput, setKeyInput] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const [models, setModels] = useState([]);
  const [modelsState, setModelsState] = useState(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    api
      .settingsGet()
      .then(setInfo)
      .catch((e) => toast(e.message, 'error'));
  }, [toast]);

  // The model list comes from the provider itself, so it is fetched on
  // opening this page and again whenever the provider, its URL or its key
  // changes. Azure reads the one deployment out of the URL.
  const current = info?.ai.provider;
  const def = current ? info.providers[current] : null;
  const url = current ? info.ai.providers[current]?.baseUrl || def.baseUrl || '' : '';
  const keyed = current ? !!info.keys[current] : false;
  const canList = !!info?.ai.enabled && !!url && (keyed || def.optionalKey || current === 'azure');
  useEffect(() => {
    if (!canList) {
      setModels([]);
      setModelsState(null);
      return undefined;
    }
    let live = true;
    setModelsState('loading');
    api
      .aiModels(current)
      .then((list) => live && (setModels(list), setModelsState(list.length ? null : 'empty')))
      .catch((e) => live && (setModels([]), setModelsState(e.message)));
    return () => {
      live = false;
    };
  }, [canList, current, url, keyed, reload]);

  if (!info) return <AiSettingsSkeleton />;
  const { ai, providers, keys, keyStorage } = info;
  const id = ai.provider;
  const p = providers[id];
  const saved = ai.providers[id] ?? {};
  const save = async (patch) => {
    try {
      const next = await api.settingsUpdate({ ai: patch });
      // Only saving or removing a key changes which keys exist; a reply that
      // arrives after a key was saved must not undo it.
      setInfo((i) => ({ ...next, keys: i.keys }));
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const saveProvider = (patch) => save({ providers: { [id]: patch } });
  const saveKey = async (value) => {
    try {
      const k = await api.aiSetKey(id, value);
      setInfo((i) => ({ ...i, keys: k }));
      setKeyInput('');
      setResult(null);
      toast(value ? `${p.label} API key saved` : `${p.label} API key removed`, 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const r = await api.aiTest(id);
      setResult({ ok: true, text: r.message });
      if (r.models?.length) setModels(r.models);
    } catch (e) {
      setResult({ ok: false, text: e.message });
    } finally {
      setTesting(false);
    }
  };
  const modelHelp =
    modelsState === 'loading'
      ? `Loading the models ${p.label} offers…`
      : modelsState === 'empty'
        ? `${p.label} reported no models. Type the model ID instead.`
        : modelsState
          ? `Couldn't load the models: ${modelsState}`
          : canList
            ? `${models.length} model${models.length === 1 ? '' : 's'} from ${p.label}. Pick one or type its ID.`
            : `Add ${p.optionalKey ? 'the URL' : 'an API key'} above to see the models ${p.label} offers, or type the model ID.`;
  const hasKey = !!keys[id];
  return (
    <>
      <p className="pref-intro">
        Git Octa uses your own API key and sends requests straight to the provider you choose; nothing goes through a
        Git Octa server.
      </p>
      <Row label="AI features">
        <Check checked={ai.enabled} onChange={(v) => save({ enabled: v })}>
          Enable AI
        </Check>
        <div className="pref-help">
          {ai.enabled
            ? 'Commit message and stash message generation are available.'
            : 'AI features are turned off. You can turn them back on any time.'}
        </div>
      </Row>
      <Row label="Provider">
        <select
          value={id}
          onChange={(e) => {
            setResult(null);
            setModels([]);
            save({ provider: e.target.value });
          }}
          disabled={!ai.enabled}
        >
          {Object.entries(providers).map(([key, v]) => (
            <option key={key} value={key}>
              {v.label}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label={`${p.label} URL${p.baseUrl ? ' (optional)' : ''}`}
        help={p.urlHelp ?? 'Only change this for an alternative domain, e.g. EU data residency or a proxy.'}
      >
        <SavedInput
          value={saved.baseUrl ?? ''}
          placeholder={p.baseUrl || 'https://…'}
          spellCheck={false}
          disabled={!ai.enabled}
          onSave={(v) => saveProvider({ baseUrl: v.trim() })}
        />
      </Row>
      <Row
        label={p.optionalKey ? 'API Key (optional)' : 'API Key'}
        help={p.optionalKey ? 'Only needed if the server is behind an authenticating proxy.' : null}
        warn={
          !keyStorage.encrypted
            ? 'No system keyring was found, so keys are stored only obfuscated, not encrypted. Install gnome-keyring or KWallet for encrypted storage.'
            : null
        }
      >
        <div className="input-row">
          <input
            type="password"
            value={keyInput}
            // The saved key never reaches this page, so a saved one shows as dots.
            placeholder={hasKey ? '••••••••••••••••••••' : 'Paste your API key'}
            title={hasKey ? 'Saved. Enter a new key to replace it' : undefined}
            aria-label={hasKey ? 'API key (saved)' : 'API key'}
            data-test="ai-key"
            spellCheck={false}
            disabled={!ai.enabled}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && keyInput.trim() && saveKey(keyInput)}
          />
          <button className="btn-outline green" disabled={!keyInput.trim()} onClick={() => saveKey(keyInput)}>
            Save
          </button>
          {hasKey && (
            <button className="btn-outline red" onClick={() => saveKey('')}>
              Remove
            </button>
          )}
        </div>
        {p.keyUrl && (
          <div className="pref-help">
            <a href={p.keyUrl} target="_blank" rel="noreferrer">
              Generate an API key for {p.label} here.
            </a>
          </div>
        )}
      </Row>
      <Row label="Model" help={modelHelp}>
        <div className="input-row">
          <SavedInput
            value={saved.model ?? ''}
            placeholder={p.model || 'model id'}
            list="octa-ai-models"
            spellCheck={false}
            disabled={!ai.enabled}
            onSave={(v) => saveProvider({ model: v.trim() })}
          />
          {modelsState === 'loading' ? (
            <Spinner />
          ) : (
            <button
              className="btn-outline"
              disabled={!canList}
              title="Fetch the model list from the provider again"
              onClick={() => setReload((n) => n + 1)}
            >
              Refresh
            </button>
          )}
        </div>
        <datalist id="octa-ai-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Row>
      <Row label="">
        <button className="btn-outline green" disabled={!ai.enabled || testing} onClick={test}>
          {testing ? <Spinner /> : null} Test Connection
        </button>
        {result && <div className={result.ok ? 'ok-text pref-result' : 'error-text pref-result'}>{result.text}</div>}
      </Row>
      <Row
        label="Sending code"
        help={`Generating a message sends the diff, the branch name and recent commit messages to ${p.label}.`}
      >
        <Check checked={ai.consent} onChange={(v) => save({ consent: v })}>
          Allow sending code to the AI provider
        </Check>
      </Row>
      <h3 className="pref-sub">Custom instructions</h3>
      <Instructions
        label="All AI features"
        help="Apply to every AI feature, before the instructions below."
        feature="global"
        ai={ai}
        save={save}
      />
      <Instructions
        label="Commit messages"
        help="Help the AI write commit messages the way you like them."
        feature="commitMessage"
        ai={ai}
        save={save}
      />
      <Instructions label="Stash messages" feature="stashMessage" ai={ai} save={save} />
      <Instructions
        label="Regroup commits"
        help="How the AI should split changes into commits."
        feature="regroup"
        ai={ai}
        save={save}
      />
    </>
  );
}

// Where Preferences > SSH can add the public key.
// (Azure DevOps has no API for it: its Integrations page says where to add it.)
const SSH_HOSTS = [
  { id: 'github', label: 'GitHub', name: 'GitHub' },
  { id: 'github-es', label: 'GitHub Enterprise Server', name: 'GitHub Enterprise Server' },
  { id: 'gitlab', label: 'GitLab', name: 'GitLab' },
  { id: 'gitlab-sm', label: 'GitLab Self-Managed', name: 'GitLab Self-Managed' },
  { id: 'bitbucket', label: 'Bitbucket', name: 'Bitbucket' },
  { id: 'bitbucket-dc', label: 'Bitbucket Data Center', name: 'Bitbucket Data Center' },
];

// The SSH page: the local SSH agent (and ssh's usual keys), or one
// key pair chosen or generated here.
function Ssh({ toast }) {
  const [ssh, setSsh] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .settingsGet()
      .then((s) => setSsh(s.ssh))
      .catch(() => setSsh({ useAgent: true }));
  }, []);
  if (!ssh) return null;
  const done = (next, message) => {
    setSsh(next);
    toast(message, 'success');
  };
  const fail = (e) => toast(e.message, 'error');
  const setAgent = (on) =>
    api
      .settingsUpdate({ ssh: { useAgent: on } })
      .then((s) => done(s.ssh, on ? 'Using the local SSH agent' : 'Using the SSH key below'))
      .catch(fail);
  const browse = (kind) =>
    api
      .sshBrowse(kind)
      .then((next) => {
        if (
          next[kind === 'public' ? 'publicKey' : 'privateKey'] !== ssh[kind === 'public' ? 'publicKey' : 'privateKey']
        )
          done(next, 'Saved');
      })
      .catch(fail);
  const generate = async () => {
    setBusy(true);
    try {
      const next = await api.sshGenerate();
      done(next, `Created ${next.privateKey}. Add the public key to your Git host.`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const copy = () =>
    api
      .sshPublicKey()
      .then((k) => api.copy(k))
      .then(() => toast('Public key copied to clipboard', 'success'))
      .catch(fail);
  const addTo = async (host) => {
    setBusy(true);
    try {
      await api.sshAddToHost(host.id);
      toast(`Public key added to your ${host.name} account`, 'success');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const off = ssh.useAgent !== false;
  const file = (label, kind, value) => (
    <Row label={label}>
      <div className="input-row">
        <button className="btn-outline" disabled={off} onClick={() => browse(kind)} data-test={`ssh-${kind}`}>
          Browse
        </button>
        {value && (
          <span className={`mono-help ssh-file ${off ? 'muted' : ''}`} title={value}>
            {value}
          </span>
        )}
      </div>
    </Row>
  );
  return (
    <>
      <Row
        label="Use the system SSH agent"
        help={
          off
            ? 'ssh uses your agent and its usual keys (~/.ssh/id_*, ~/.ssh/config).'
            : 'Connections use only the key below.'
        }
      >
        <input type="checkbox" checked={off} onChange={(e) => setAgent(e.target.checked)} data-test="ssh-agent" />
      </Row>
      {file('SSH Private Key', 'private', ssh.privateKey)}
      {file('SSH Public Key', 'public', ssh.publicKey)}
      <Row label="Create an SSH key pair" help="This will create new keys and configure Git Octa to use them.">
        <div className="input-row">
          <button className="btn-outline green" disabled={busy} onClick={generate} data-test="ssh-generate">
            {busy ? 'Generating…' : 'Generate'}
          </button>
          {ssh.publicKey && (
            <button className="btn-outline" onClick={copy}>
              Copy Public Key
            </button>
          )}
        </div>
      </Row>
      {ssh.publicKey && (
        <Row
          label="Add public key to"
          help="Adds the public key above to the account connected under Integrations, so SSH remotes there accept it."
        >
          <div className="input-row">
            {SSH_HOSTS.map((h) => (
              <button
                key={h.id}
                className="btn-outline"
                disabled={busy}
                onClick={() => addTo(h)}
                data-test={`ssh-add-${h.id}`}
              >
                {h.label}
              </button>
            ))}
          </div>
        </Row>
      )}
    </>
  );
}

// External Tools: a dropdown per tool, built from what is
// installed (git's own list for merge and diff tools), plus a custom command.
function Tools({ toast }) {
  const [tools, setTools] = useState(null);
  const [found, setFound] = useState(null);
  useEffect(() => {
    api
      .settingsGet()
      .then((s) => setTools(s.tools))
      .catch(() => setTools({}));
    api
      .detectTools()
      .then(setFound)
      .catch(() => setFound({ mergeTools: [], diffTools: [], editors: [], terminals: [] }));
  }, []);
  if (!tools || !found) return <Loader>Looking for installed tools…</Loader>;
  const save = (patch) =>
    api
      .settingsUpdate({ tools: patch })
      .then((s) => {
        setTools(s.tools);
        toast('Saved', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  const pickEditor = (id) => {
    const e = found.editors.find((x) => x.id === id);
    if (e) save({ editorId: id, editor: e.file, editorRepo: e.repo });
    else save({ editorId: id, ...(id === '' ? { editor: '', editorRepo: '' } : {}) });
  };
  const pickTerminal = (id) => {
    const t = found.terminals.find((x) => x.id === id);
    save({ terminalId: id, terminal: t ? t.command : id === 'custom' ? tools.terminal : '' });
  };
  // Settings written before the dropdowns existed count as custom commands.
  const editorId = tools.editorId || (tools.editor ? 'custom' : '');
  const terminalId = tools.terminalId || (tools.terminal ? 'custom' : '');
  const preset = found.editors.find((x) => x.id === editorId);
  const toolOptions = (list, current) => [
    ...list.map((t) => (
      <option key={t.id} value={t.id}>
        {t.label}
      </option>
    )),
    ...(current && !['', 'merge'].includes(current) && !list.some((t) => t.id === current)
      ? [
          <option key={current} value={current}>
            {current}
          </option>,
        ]
      : []),
  ];
  return (
    <>
      <h3 className="pref-sub">Merge Tool</h3>
      <Row
        label="External Merge Tool"
        help={
          found.mergeTools.length
            ? 'Opens conflicted files ("Open in external merge tool").'
            : 'git found no graphical merge tool on this machine (e.g. Meld, KDiff3, Beyond Compare).'
        }
      >
        <select
          value={tools.mergeTool ?? ''}
          onChange={(e) => save({ mergeTool: e.target.value })}
          data-test="merge-tool"
        >
          <option value="">From git config</option>
          {toolOptions(found.mergeTools, tools.mergeTool)}
        </select>
      </Row>
      <h3 className="pref-sub">Diff Tool</h3>
      <Row label="External Diff Tool" help={keyLabel("Opens a file's changes from its context menu or with Ctrl+D.")}>
        <select
          value={tools.diffTool ?? 'merge'}
          onChange={(e) => save({ diffTool: e.target.value })}
          data-test="diff-tool"
        >
          <option value="merge">&lt;Use Merge Tool&gt;</option>
          <option value="">From git config</option>
          {toolOptions(found.diffTools, tools.diffTool)}
        </select>
      </Row>
      <h3 className="pref-sub">Editor</h3>
      <Row label="External Editor" help={editorId ? null : 'Files open in the system default application.'}>
        <select value={editorId} onChange={(e) => pickEditor(e.target.value)} data-test="editor">
          <option value="">&lt;None&gt;</option>
          {found.editors.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
          <option value="custom">&lt;Custom&gt;</option>
        </select>
      </Row>
      {editorId === 'custom' && (
        <>
          <Row
            label="Open File Command"
            help={'%f is the file and %d the repository; with no %f the file is added at the end.'}
          >
            <SavedInput
              value={tools.editor}
              placeholder="e.g. code -g %f"
              spellCheck={false}
              onSave={(v) => save({ editor: v })}
              data-test="editor-file"
            />
          </Row>
          <Row label="Open Repo Command" help="%d is the repository folder.">
            <SavedInput
              value={tools.editorRepo}
              placeholder="e.g. code %d"
              spellCheck={false}
              onSave={(v) => save({ editorRepo: v })}
            />
          </Row>
        </>
      )}
      {preset && (
        <Row label="">
          <div className="pref-help mono-help">
            {preset.file}
            {preset.repo ? `  ·  ${preset.repo}` : ''}
          </div>
        </Row>
      )}
      <h3 className="pref-sub">Terminal</h3>
      <Row label="External Terminal" help={terminalId ? null : 'Uses $TERMINAL or the first terminal found.'}>
        <select value={terminalId} onChange={(e) => pickTerminal(e.target.value)} data-test="terminal">
          <option value="">Automatic</option>
          {found.terminals.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
          <option value="custom">&lt;Custom&gt;</option>
        </select>
      </Row>
      {terminalId === 'custom' && (
        <Row label="Terminal Command" help="%d is the repository folder.">
          <SavedInput
            value={tools.terminal}
            placeholder="e.g. kitty --directory %d"
            spellCheck={false}
            onSave={(v) => save({ terminal: v })}
          />
        </Row>
      )}
    </>
  );
}

const DATE_FIELDS = [
  ['date', 'Date Format', 'DD/MM/YYYY'],
  ['word', 'Date word Format', 'D MMMM YYYY'],
  ['dateTime', 'Date/Time Format', 'DD/MM/YYYY @ h:mm A'],
  ['verbose', 'Long date format', 'D MMMM YYYY h:mm A'],
];

function Ui({ ui }) {
  const now = Date.now() / 1000;
  const cols = { ...DEFAULT_COLUMNS, ...ui.columns };
  const setCol = (key, value) => ui.setColumns((c) => ({ ...c, [key]: value }));
  return (
    <>
      <Row label="Theme">
        <select value={ui.theme} onChange={(e) => ui.setTheme(e.target.value)}>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
          <option value="system">Sync with system</option>
        </select>
      </Row>
      <Row label="Logo">
        <select
          value={ui.logo === 'dark' || ui.logo === 'light' ? ui.logo : 'theme'}
          onChange={(e) => ui.setLogo(e.target.value)}
          data-test="logo"
        >
          <option value="theme">Match theme</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </Row>
      <Row label="Where notifications appear">
        <select
          value={ui.toastPosition}
          onChange={(e) => ui.setToastPosition(e.target.value)}
          data-test="toast-position"
        >
          <option value="top-left">Top Left</option>
          <option value="top-right">Top Right</option>
          <option value="bottom-left">Bottom Left</option>
          <option value="bottom-right">Bottom Right</option>
        </select>
      </Row>
      <h3 className="pref-sub ruled">Date/Time</h3>
      <p className="pref-intro">
        Formats use tokens like <code>DD</code> day, <code>MM</code> / <code>MMMM</code> month, <code>YYYY</code> year,{' '}
        <code>h</code> / <code>HH</code> hour, <code>mm</code> minutes and <code>A</code> AM/PM; put other text in
        [brackets]. Leave a format empty for the locale&apos;s own style.
      </p>
      <Row label="Date/Time Locale">
        <select
          value={ui.dateFormats.locale}
          onChange={(e) => ui.setDateFormats({ locale: e.target.value })}
          data-test="date-locale"
        >
          <option value="">System [system]</option>
          {LOCALES.map((l) => {
            let sample = '';
            try {
              sample = new Intl.DateTimeFormat(l, { dateStyle: 'long' }).format(now * 1000);
            } catch {
              /* unsupported */
            }
            return <option key={l} value={l}>{`${localeName(l)} [${l.toLowerCase()}]: ${sample}`}</option>;
          })}
        </select>
      </Row>
      {DATE_FIELDS.map(([key, label, placeholder]) => (
        <Row key={key} label={label}>
          <div className="input-row date-row">
            <SavedInput
              value={ui.dateFormats[key]}
              placeholder={placeholder}
              spellCheck={false}
              data-test={`date-${key}`}
              onSave={(v) => ui.setDateFormats({ [key]: v.trim() })}
            />
            <span className="date-preview" data-test={`date-${key}-preview`}>
              {formatDate(now, key)}
            </span>
          </div>
        </Row>
      ))}
      <hr className="pref-rule" />
      <Row label="Text under toolbar icons">{box(ui.toolbarLabels, ui.setToolbarLabels, 'toolbar-labels')}</Row>
      <Row label="Spell-check commit messages">{box(ui.spellcheck, ui.setSpellcheck)}</Row>
      <Row label="Display author initials instead of avatars">
        {box(ui.initialsOnly, ui.setInitialsOnly, 'initials-only')}
      </Row>
      <Row
        label="Avatars"
        help="GitHub: in repositories with a github.com remote, loads each author's picture from GitHub by email. Gravatar: sends a SHA-256 hash of each author's email to gravatar.com."
      >
        <Check checked={ui.githubAvatars} onChange={ui.setGithubAvatars}>
          Show GitHub profile pictures
        </Check>
        <Check checked={ui.gravatar} onChange={ui.toggleGravatar}>
          Show Gravatar profile pictures
        </Check>
      </Row>
      <Row
        label="Branches shown in the graph"
        help="Smart shows the checked-out branch, its upstream and the branch it is based on (its pull request's target, the branch it was created from, or the default branch), and follows you as you switch branches."
      >
        <select
          value={ui.smartBranches ? 'smart' : 'all'}
          onChange={(e) => ui.setSmartBranches(e.target.value === 'smart')}
          data-test="branch-visibility"
        >
          <option value="all">All</option>
          <option value="smart">Auto-Focus Branches</option>
        </select>
      </Row>
      <Row label="Refs column">{box(cols.refs, (v) => setCol('refs', v), 'col-refs')}</Row>
      <Row label="Author column">{box(cols.author, (v) => setCol('author', v))}</Row>
      <Row label="Date column">{box(cols.date, (v) => setCol('date', v), 'col-date')}</Row>
      <Row label="Message column">{box(cols.message, (v) => setCol('message', v))}</Row>
      <Row label="Description under the message">
        <select value={cols.desc} onChange={(e) => setCol('desc', e.target.value)} data-test="col-desc">
          <option value="always">Always</option>
          <option value="hover">On hover</option>
          <option value="never">Never</option>
        </select>
      </Row>
      <Row label="SHA column">{box(cols.sha, (v) => setCol('sha', v))}</Row>
      <Row label="Changes column" help="Files changed and lines added / deleted by each commit.">
        {box(cols.changes, (v) => setCol('changes', v), 'col-changes')}
      </Row>
      <Row label="Graph lines column">{box(cols.graph, (v) => setCol('graph', v))}</Row>
      <Row label="Slim graph column">
        {box(cols.compactGraph, (v) => setCol('compactGraph', v), 'col-compact-graph')}
      </Row>
      <Row label="Dim other branches while hovering a branch label">
        {box(ui.graphHover.highlightRows, (v) => ui.setGraphHover({ highlightRows: v }), 'highlight-rows')}
      </Row>
      <Row label="Faded label for the branch of a hovered or selected commit">
        {box(ui.graphHover.ghostRefs, (v) => ui.setGraphHover({ ghostRefs: v }), 'ghost-refs')}
      </Row>
      <Row label="Show the left panel">{box(!ui.sidebarCollapsed, (v) => ui.setSidebarCollapsed(!v))}</Row>
      <Row label="Zoom">
        <select value={ui.zoom} onChange={(e) => ui.setZoom(Number(e.target.value))}>
          {[0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5].map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)}%
            </option>
          ))}
        </select>
      </Row>
    </>
  );
}

// Installed font families, each marked monospace. fontconfig answers on
// Linux; elsewhere Chromium lists the fonts and a quick measurement tells
// fixed-width ones apart.
async function loadFonts() {
  const listed = await api.systemFonts().catch(() => null);
  if (listed) return listed;
  try {
    const all = [...new Set((await window.queryLocalFonts()).map((f) => f.family))];
    const ctx = document.createElement('canvas').getContext('2d');
    const width = (family, text) => {
      ctx.font = `20px "${family}", serif`;
      return ctx.measureText(text).width;
    };
    return {
      fonts: all.sort().map((family) => ({ family, mono: width(family, 'iiiiii') === width(family, 'WWWWWW') })),
      monospace: null,
    };
  } catch {
    return { fonts: [], monospace: null };
  }
}

function Editor({ ui }) {
  const set = (patch) => ui.setEditor((e) => ({ ...e, ...patch }));
  const [fonts, setFonts] = useState(null);
  const [monoOnly, setMonoOnly] = useState(true);
  useEffect(() => {
    loadFonts().then(setFonts);
  }, []);
  const current = ui.editor.fontFamily ?? '';
  const shown = (fonts?.fonts ?? []).filter((f) => !monoOnly || f.mono || f.family === current);
  return (
    <>
      <Row label="Font">
        <select
          value={current}
          onChange={(e) => set({ fontFamily: e.target.value })}
          data-test="editor-font"
          style={{ fontFamily: current ? `"${current}", var(--mono)` : 'var(--mono)' }}
        >
          <option value="">{fonts?.monospace ?? 'Monospace'} (Default)</option>
          {current && !shown.some((f) => f.family === current) && <option value={current}>{current}</option>}
          {shown.map((f) => (
            <option key={f.family} value={f.family} style={{ fontFamily: `"${f.family}"` }}>
              {f.family}
            </option>
          ))}
        </select>
        <label className="check small">
          <input
            type="checkbox"
            checked={monoOnly}
            onChange={(e) => setMonoOnly(e.target.checked)}
            data-test="mono-only"
          />{' '}
          Monospace fonts only
        </label>
      </Row>
      <Row label="Font Size">
        <input
          type="number"
          min="9"
          max="24"
          value={ui.editor.fontSize}
          onChange={(e) => set({ fontSize: Math.max(9, Math.min(24, Number(e.target.value) || 12)) })}
          data-test="editor-font-size"
        />
      </Row>
      <Row label="Tab Size">
        <input
          type="number"
          min="1"
          max="8"
          value={ui.editor.tabSize}
          onChange={(e) => set({ tabSize: Math.max(1, Math.min(8, Number(e.target.value) || 4)) })}
        />
      </Row>
      <Row
        label="Line Endings"
        help="Used when saving a file from the conflict editor. Auto keeps the file's own line endings."
      >
        <select value={ui.editor.eol ?? 'auto'} onChange={(e) => set({ eol: e.target.value })} data-test="editor-eol">
          <option value="auto">Auto</option>
          <option value="lf">LF</option>
          <option value="crlf">CRLF</option>
        </select>
      </Row>
      <Row label="Syntax Highlighting" help="Colour code in diffs, File View and Blame by the file's language.">
        {box(ui.editor.syntaxHighlighting !== false, (v) => set({ syntaxHighlighting: v }), 'syntax-highlighting')}
      </Row>
      <Row label="Show Line Numbers">
        {box(ui.editor.lineNumbers !== false, (v) => set({ lineNumbers: v }), 'line-numbers')}
      </Row>
      <Row label="Word Wrap">{box(ui.diffWrap, ui.setDiffWrap, 'word-wrap')}</Row>
      <Row label="Default Diff View">
        <select value={ui.diffView} onChange={(e) => ui.setDiffView(e.target.value)}>
          <option value="hunk">Hunk view</option>
          <option value="inline">Inline view (whole file)</option>
          <option value="split">Split view</option>
        </select>
      </Row>
    </>
  );
}

function Notifications({ ui, toast }) {
  const turn = async (on) => {
    if (on && typeof Notification === 'function' && Notification.permission === 'denied') {
      toast('Desktop notifications are blocked for Git Octa by your system', 'error');
      return;
    }
    if (on && typeof Notification === 'function' && Notification.permission !== 'granted')
      await Notification.requestPermission();
    ui.setDesktopNotifications(on);
  };
  return (
    <>
      <Row
        label="System notifications"
        help="Allow Git Octa to send desktop notifications: when a push, pull, fetch or other action finishes or fails while the window isn't focused."
      >
        <input
          type="checkbox"
          checked={!!ui.desktopNotifications}
          onChange={(e) => turn(e.target.checked)}
          data-test="desktop-notifications"
        />
      </Row>
    </>
  );
}

// The Commit Signing page, saved to the global git config as you
// change it. A repository can still override it (its own dialog).
const FORMATS = [
  ['openpgp', 'OPENPGP'],
  ['ssh', 'SSH'],
  ['x509', 'X509'],
];

function Signing({ repo, act, toast }) {
  const [v, setV] = useState(null);
  const [keys, setKeys] = useState(null);
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    api
      .signingGet()
      .then(setV)
      .catch((e) => {
        toast(e.message, 'error');
        setV({ format: 'openpgp', key: '', program: '', sshProgram: '', signCommits: false, signTags: false });
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const format = v?.format || 'openpgp';
  const ready = !!v;
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    setKeys(null);
    api
      .signingKeys(format)
      .then((k) => live && setKeys(k))
      .catch(() => live && setKeys([]));
    return () => {
      live = false;
    };
  }, [format, reload, ready]);
  if (!v) return null;
  const ssh = format === 'ssh';
  const save = (patch, message = 'Saved') =>
    api
      .signingSet(patch)
      .then((next) => {
        setV(next);
        toast(message, 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  const browse = async (kind) => {
    try {
      const file = await api.signingBrowse(kind);
      if (!file) return;
      if (kind === 'key') save({ key: file });
      else save(ssh ? { sshProgram: file } : { program: file });
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const pickKey = (id) => (id === '__browse' ? browse('key') : save({ key: id }));
  const generate = async () => {
    setBusy(true);
    try {
      const key = await api.signingGenerate(passphrase);
      setPassphrase('');
      await save({ key: key.id }, `Created ${key.label}; it is now your signing key`);
      setReload((n) => n + 1);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const copyKey = async () => {
    try {
      await api.copy(await api.signingPublicKey());
      toast('Public key copied to clipboard', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const listed = keys ?? [];
  return (
    <>
      <Row label="GPG Format">
        <select value={format} onChange={(e) => save({ format: e.target.value, key: '' })} data-test="signing-format">
          {FORMATS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label={ssh ? 'SSH Program' : 'GPG Program'}
        help={
          ssh
            ? 'Usually "ssh-keygen". You can also browse for the path directly.'
            : 'This is usually "gpg" or "gpg2" depending on the version you are using. You can also browse for the path directly.'
        }
      >
        <div className="input-row">
          <SavedInput
            value={(ssh ? v.sshProgram : v.program) ?? ''}
            placeholder={ssh ? 'ssh-keygen' : format === 'x509' ? 'gpgsm' : 'gpg'}
            spellCheck={false}
            onSave={(p) => save(ssh ? { sshProgram: p } : { program: p })}
            data-test="signing-program"
          />
          <button className="btn-outline" onClick={() => browse('program')}>
            Browse
          </button>
        </div>
      </Row>
      <Row
        label="Signing Key"
        help={
          keys && !listed.length
            ? ssh
              ? 'No public keys in ~/.ssh. Generate one under SSH, or browse for one.'
              : 'No secret keys found. Generate one below.'
            : null
        }
      >
        <div className="input-row">
          <select value={v.key ?? ''} onChange={(e) => pickKey(e.target.value)} data-test="signing-key">
            <option value="">&lt;None&gt;</option>
            {v.key && !listed.some((k) => k.id === v.key) && <option value={v.key}>{v.key}</option>}
            {listed.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
            {ssh && <option value="__browse">Browse for a key…</option>}
          </select>
          <button className="btn-outline icon-only" title="Reload keys" onClick={() => setReload((n) => n + 1)}>
            <Icon name="refresh" size={14} />
          </button>
        </div>
      </Row>
      {format === 'openpgp' && (
        <Row
          label="Create a GPG Key"
          help="This will create a 4096 bit key with the name and email in your git profile that expires in 2 years. This will also be set as your active signing key."
        >
          <div className="input-row">
            <input
              type="password"
              placeholder="Passphrase (optional)"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              disabled={busy}
              data-test="gpg-passphrase"
            />
            <button className="btn-outline green" onClick={generate} disabled={busy} data-test="gpg-generate">
              {busy ? 'Generating…' : 'Generate'}
            </button>
          </div>
        </Row>
      )}
      <Row label="Sign every commit">{box(v.signCommits, (c) => save({ signCommits: c }), 'sign-commits')}</Row>
      <Row label="Sign every tag">{box(v.signTags, (c) => save({ signTags: c }), 'sign-tags')}</Row>
      <Row
        label=""
        help={repo ? 'This page sets every repository. A repository can have its own signing settings too.' : null}
      >
        <div className="input-row">
          <button className="btn-outline" onClick={copyKey} disabled={!v.key && ssh}>
            Copy Public Key
          </button>
          {repo && (
            <button className="btn-outline" onClick={act.signing}>
              Settings for {repo.name}…
            </button>
          )}
        </div>
      </Row>
    </>
  );
}

// Repository settings pages share these: settings.json's per-repo entry.
function useRepoSettings(repo, toast) {
  const [s, setS] = useState(null);
  useEffect(() => {
    api
      .repoSettings(repo.path)
      .then(setS)
      .catch(() => setS({}));
  }, [repo.path]);
  const save = (patch) =>
    api
      .setRepoSettings({ ...s, ...patch }, repo.path)
      .then((v) => {
        setS(v);
        toast('Saved', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  return [s, save];
}

// The Commit page.
function Commit({ repo, ui, toast }) {
  const [s, save] = useRepoSettings(repo, toast);
  if (!s) return null;
  const tpl = s.template ?? { summary: '', body: '', apply: false };
  return (
    <>
      <Row
        label="Push right after committing"
        help="Also the toggle under the commit button; it applies to every repository."
      >
        {box(ui.pushAfterCommit, ui.setPushAfterCommit, 'push-after-commit')}
      </Row>
      <Row
        label={
          <>
            Commit without running hooks <span className="nowrap">(--no-verify)</span>
          </>
        }
      >
        {box(s.skipHooks, (v) => save({ skipHooks: v }), 'skip-hooks')}
      </Row>
      <h3 className="pref-sub">Merge Behavior</h3>
      <Row
        label="Squash"
        help="A local merge stages the combined result and stops there, so you review it and write the commit yourself."
      >
        {box(s.squashMerge, (v) => save({ squashMerge: v }), 'squash-merge')}
      </Row>
      <h3 className="pref-sub">Commit Template</h3>
      <p className="pref-intro">
        Text that every new commit message starts from, so summaries and descriptions follow the same shape.
      </p>
      <Row label="Start new messages from the template">
        {box(tpl.apply, (v) => save({ template: { ...tpl, apply: v } }), 'template-apply')}
      </Row>
      <Row
        label="Strip # comment lines from the message"
        help="Lines starting with # are left out of the commit message, so the template can carry notes."
      >
        {box(s.stripComments, (v) => save({ stripComments: v }), 'strip-comments')}
      </Row>
      <Row label="Summary">
        <div className="count-input">
          <SavedInput
            value={tpl.summary}
            spellCheck={false}
            onSave={(v) => save({ template: { ...tpl, summary: v } })}
            data-test="template-summary"
          />
          <span className="count">{72 - (tpl.summary ?? '').length}</span>
        </div>
      </Row>
      <Row label="Description" wide>
        <SavedInput
          multiline
          rows={12}
          value={tpl.body}
          spellCheck={false}
          onSave={(v) => save({ template: { ...tpl, body: v } })}
        />
      </Row>
    </>
  );
}

// The Git Hooks page: where this repository's hooks live.
function Hooks({ repo, toast }) {
  const [s, save] = useRepoSettings(repo, toast);
  const [info, setInfo] = useState(null);
  const load = () =>
    api
      .git('hooksInfo')
      .then(setInfo)
      .catch((e) => toast(e.message, 'error'));
  useEffect(() => {
    load();
  }, [repo.path]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s || !info) return null;
  const setPath = (dir) =>
    api
      .git('setHooksPath', dir)
      .then(load)
      .then(() => toast(dir ? `Hooks now run from ${dir}` : 'Hooks run from the default folder', 'success'))
      .catch((e) => toast(e.message, 'error'));
  const browse = async () => {
    try {
      const dir = await api.chooseFolder('Choose the Git hooks folder', info.dir);
      if (dir) setPath(dir);
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  return (
    <>
      <p className="pref-intro">
        Git hooks are scripts git runs at points such as committing or pushing (pre-commit, commit-msg, pre-push…).
      </p>
      <Row
        label="Hooks folder"
        help={`The directory that Git hooks will use for this repository and its linked worktrees (core.hooksPath). Empty: ${info.dir}`}
      >
        <div className="input-row">
          <SavedInput
            value={info.configured}
            placeholder={info.dir}
            spellCheck={false}
            onSave={setPath}
            data-test="hooks-path"
          />
          <button className="btn-outline" onClick={browse}>
            Browse
          </button>
        </div>
      </Row>
      <Row label="Hooks that will run">
        <div className="pref-value" data-test="hooks-list">
          {info.hooks.length ? (
            info.hooks.join(', ')
          ) : (
            <span className="muted">None (only executable files without .sample count)</span>
          )}
        </div>
      </Row>
      <Row
        label={
          <>
            Commit without running hooks <span className="nowrap">(--no-verify)</span>
          </>
        }
      >
        {box(s.skipHooks, (v) => save({ skipHooks: v }), 'hooks-skip')}
      </Row>
    </>
  );
}

const RULE_EXAMPLES = [
  ['origin/main', 'only main on origin'],
  ['origin/**', 'every branch on origin'],
  ['origin/release/**', 'branches on origin that start with release/'],
  ['!origin/abc', 'leave out abc on origin'],
  ['refs/heads/develop', 'a local branch, by its full name'],
];

function Conflicts({ repo, ui, toast, setSection }) {
  const [s, setS] = useState(null);
  const [found, setFound] = useState(undefined);
  useEffect(() => {
    api
      .repoSettings(repo.path)
      .then(setS)
      .catch(() => setS({}));
  }, [repo.path]);
  const conf = s?.conflict ?? {};
  const rulesKey = (conf.rules ?? []).join('\n');
  // Show which target branch the current rules pick.
  useEffect(() => {
    if (!s) return;
    let live = true;
    setFound(undefined);
    // A check for the previous rules can finish after this one; drop it.
    api
      .git('conflictCheck', rulesKey ? rulesKey.split('\n') : [])
      .then((r) => live && setFound(r))
      .catch((e) => live && setFound({ error: e.message }));
    return () => {
      live = false;
    };
  }, [s, rulesKey]);
  if (!s) return null;
  const save = (patch) =>
    api
      .setRepoSettings({ ...s, conflict: { ...conf, ...patch } }, repo.path)
      .then((v) => {
        setS(v);
        toast('Saved', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  const saveRules = (text) =>
    save({
      rules: text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    });
  return (
    <>
      <p className="pref-intro">
        Git Octa compares your branch with the branch it started from (its target) and warns in the toolbar when merging
        them would conflict, so you can rebase or merge early. The check runs in memory and never touches your files.
      </p>
      <Row
        label="Warn about conflicts"
        warn={!ui.conflictDetection ? 'Turned off for all repositories in General preferences.' : null}
      >
        <Check checked={conf.enabled !== false} onChange={(v) => save({ enabled: v })}>
          Warn about conflicts in {repo.name}
        </Check>
        {!ui.conflictDetection && (
          <button className="link" onClick={() => setSection('general')}>
            Open General preferences
          </button>
        )}
      </Row>
      <Row
        label="Target branches"
        wide
        help="One rule per line. A branch is a possible target if it matches a rule and no rule starting with ! excludes it. Short names are remote branches. Leave empty to consider every remote branch (or every local branch when there are no remotes). A branch with no other target, like main, is compared with its upstream, so you hear about a pull that would conflict."
      >
        <SavedInput
          multiline
          rows={4}
          value={rulesKey}
          placeholder="origin/main"
          spellCheck={false}
          className="mono"
          onSave={saveRules}
        />
        <ul className="rule-examples">
          {RULE_EXAMPLES.map(([pattern, what]) => (
            <li key={pattern}>
              <code>{pattern}</code> {what}
            </li>
          ))}
        </ul>
      </Row>
      <Row label="Current target">
        {found === undefined ? (
          <Spinner />
        ) : found.error ? (
          <span className="error-text">{found.error}</span>
        ) : !found.branch ? (
          <span className="muted">No branch is checked out.</span>
        ) : found.base ? (
          <span>
            <span className="branch-pill">{found.branch}</span> merges into{' '}
            <span className="branch-pill from">{found.base.name}</span>
            {found.conflicts?.length ? (
              <span className="warn-text">
                {' '}
                · {found.conflicts.length} conflicting file{found.conflicts.length === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="ok-text"> · no conflicts</span>
            )}
          </span>
        ) : (
          <span className="muted">No branch matches these rules.</span>
        )}
      </Row>
    </>
  );
}

// The Experimental page. Git Octa always runs the git executable, so
// what's left to choose is which git: the one bundled with Git Octa, one
// found on this machine, or any other binary.
function Experimental({ toast }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .gitExecutables()
      .then(setInfo)
      .catch((e) => toast(e.message, 'error'));
  }, [toast]);
  const apply = async (fn, done) => {
    setBusy(true);
    try {
      const next = await fn();
      if (next) {
        setInfo(next);
        toast(done(next), 'success');
      }
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const label = (v) => `${v.version ?? '?'}: ${v.path}`;
  const onChange = (value) => {
    if (value === '__browse') apply(api.browseGitExecutable, (n) => `Using ${label(n)}`);
    else
      apply(
        () => api.setGitExecutable(value),
        (n) =>
          n.path === 'bundled' ? 'Using the bundled git' : n.path ? `Using ${label(n)}` : 'Using the git on your PATH',
      );
  };
  const listed = info && info.path && info.path !== 'bundled' && !info.found.some((f) => f.path === info.path);
  return (
    <>
      <p className="pref-intro">
        These settings are still being tried out. They may change or go away, and you can switch them back at any time.
      </p>
      <h3 className="pref-sub">Git Executable</h3>
      <p className="pref-intro">
        Git Octa runs every git command through the git executable. By default that's the git bundled with Git Octa;
        pick the first <code>git</code> on your PATH or another install here, e.g. one with extra tools for your hooks.
      </p>
      {!info ? (
        <Loader>Looking for git…</Loader>
      ) : (
        <>
          <Row
            label="Git Executable"
            help="The git executable Git Octa uses to run git commands."
            warn={
              info.path === 'bundled' && !info.bundled
                ? 'This build has no bundled git; Git Octa uses the git on your PATH.'
                : !info.version
                  ? 'This git could not be run; Git Octa falls back to the git on your PATH.'
                  : info.outdated
                    ? `This git is older than Git Octa needs: ${info.version} < ${info.minimum}. Some features (like conflict prevention) may not work.`
                    : null
            }
          >
            <select
              value={info.path}
              disabled={busy}
              onChange={(e) => onChange(e.target.value)}
              data-test="git-executable"
            >
              {(info.bundled || info.path === 'bundled') && (
                <option value="bundled">
                  {info.bundled
                    ? `${info.bundled.version ?? '?'}: bundled with Git Octa`
                    : 'Bundled with Git Octa (not in this build)'}
                </option>
              )}
              <option value="">{`${info.path ? '' : `${info.version ?? '?'}: `}git on your PATH`}</option>
              {info.found.map((f) => (
                <option key={f.path} value={f.path}>
                  {label(f)}
                </option>
              ))}
              {listed && <option value={info.path}>{label(info)}</option>}
              <option value="__browse">Browse for a git executable…</option>
            </select>
          </Row>
          <Row label="OpenSSH" help="Used by git for ssh:// and git@ remotes.">
            <span className={info.ssh ? '' : 'muted'}>
              {info.ssh ?? 'Not found. SSH remotes need an SSH agent or the ssh client installed.'}
            </span>
          </Row>
        </>
      )}
    </>
  );
}

// The Gitflow page: the branch names and prefixes, saved with
// Initialize Gitflow (or Update once it is set up).
function Gitflow({ gitflow, act, repo }) {
  const init = gitflow?.initialized;
  const fresh = () => ({
    master: gitflow?.master || 'main',
    develop: gitflow?.develop || 'develop',
    feature: gitflow?.prefix?.feature ?? 'feature/',
    release: gitflow?.prefix?.release ?? 'release/',
    hotfix: gitflow?.prefix?.hotfix ?? 'hotfix/',
    support: gitflow?.prefix?.support ?? 'support/',
    versionTag: gitflow?.versionTag ?? '',
  });
  const [f, setF] = useState(fresh);
  useEffect(() => setF(fresh()), [repo.path, init, gitflow?.master, gitflow?.develop]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = (key, label) => (
    <Row label={label}>
      <input
        value={f[key]}
        spellCheck={false}
        onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))}
        data-test={`gitflow-${key}`}
      />
    </Row>
  );
  const save = () =>
    act.gitflowSave({
      master: f.master.trim(),
      develop: f.develop.trim(),
      versionTag: f.versionTag.trim(),
      prefix: {
        feature: f.feature.trim(),
        release: f.release.trim(),
        hotfix: f.hotfix.trim(),
        support: f.support.trim(),
      },
    });
  return (
    <>
      <h3 className="pref-sub">Branches</h3>
      {field('master', 'Main/Master')}
      {field('develop', 'Develop')}
      <h3 className="pref-sub">Prefixes</h3>
      {field('feature', 'Feature')}
      {field('release', 'Release')}
      {field('hotfix', 'Hotfix')}
      {field('support', 'Support')}
      {field('versionTag', 'Version Tag')}
      <Row
        label=""
        help={
          init
            ? 'Gitflow only recognises branches named with these prefixes. Branches you already have with other prefixes drop out of it.'
            : null
        }
      >
        <button
          className="btn-outline green"
          disabled={!f.master.trim() || !f.develop.trim()}
          onClick={save}
          data-test="gitflow-save"
        >
          {init ? 'Save Gitflow Settings' : 'Initialize Gitflow'}
        </button>
      </Row>
    </>
  );
}

// The Encoding page.
function Encoding({ repo, act }) {
  const [enc, setEnc] = useState(null);
  useEffect(() => {
    api
      .repoSettings(repo.path)
      .then((r) => setEnc(r.encoding || 'utf-8'))
      .catch(() => setEnc('utf-8'));
  }, [repo.path]);
  if (!enc) return null;
  const pick = async (v) => {
    setEnc(v);
    await act.setEncoding(v);
  };
  return (
    <Row
      label="Default encoding"
      help="Default encoding when reading files in this repo: diffs, blame and file views. It can also be changed from the diff header."
    >
      <select value={enc} onChange={(e) => pick(e.target.value)} data-test="repo-encoding">
        {ENCODINGS.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </Row>
  );
}

// The Coding Agents page: whether agents may read this repository through
// the MCP server (`git-octa mcp`, electron/mcp.js).
const MCP_SETUP = 'claude mcp add git-octa -- git-octa mcp';
function Agents({ repo, toast }) {
  const [s, save] = useRepoSettings(repo, toast);
  if (!s) return null;
  const copy = () =>
    api
      .copy(MCP_SETUP)
      .then(() => toast('Command copied to clipboard', 'success'))
      .catch((e) => toast(e.message, 'error'));
  return (
    <>
      <p className="pref-intro">
        Coding agents such as Claude Code or Codex can work with repositories through Git Octa: read the status,
        history, diffs, blame and conflicts, and, if you let them, stage, commit and branch. They only reach the
        repositories you allow here, and they can never discard changes, rewrite or delete history, or push.
      </p>
      <Row
        label="Let coding agents read this repository"
        help="Also covers its linked worktrees. Works while Git Octa is closed."
      >
        {box(s.agents, (v) => save(v ? { agents: true } : { agents: false, agentsWrite: false }), 'agents-allow')}
      </Row>
      <Row
        label="Let coding agents change this repository"
        help="Stage whole files or single lines, commit, create and switch branches, stash and add worktrees."
      >
        <input
          type="checkbox"
          checked={!!(s.agents && s.agentsWrite)}
          disabled={!s.agents}
          onChange={(e) => save({ agentsWrite: e.target.checked })}
          data-test="agents-write"
        />
      </Row>
      <Row
        label="Set up an agent"
        help="Agents start Git Octa's MCP server with the git-octa command: install it with Install Command Line Tool… in the Git Octa menu (File on Windows and Linux), again if you installed it before this version. Then add the server to the agent; for Claude Code, run this in a terminal."
      >
        <div className="input-row">
          <input readOnly value={MCP_SETUP} spellCheck={false} data-test="agents-setup" />
          <button className="btn-outline" onClick={copy}>
            Copy
          </button>
        </div>
      </Row>
    </>
  );
}

// The LFS page.
function Lfs({ lfs, act, repo }) {
  const [pattern, setPattern] = useState('');
  if (!lfs) return null;
  const track = () => {
    if (pattern.trim()) {
      act.lfsTrack(pattern.trim());
      setPattern('');
    }
  };
  return (
    <>
      <h3 className="pref-sub">{lfs.initialized ? 'Git LFS' : 'Initialize LFS'}</h3>
      {!lfs.installed ? (
        <p className="pref-intro">
          git-lfs is not installed, so LFS files stay as small pointer files. Install it from{' '}
          <a href="https://git-lfs.com" target="_blank" rel="noreferrer">
            git-lfs.com
          </a>{' '}
          to use LFS here.
        </p>
      ) : lfs.initialized ? (
        <p className="pref-intro">
          LFS is initialized on {repo.name} ({lfs.version.split(' ')[0]}).
        </p>
      ) : (
        <>
          <p className="pref-intro">LFS has not been initialized on {repo.name}</p>
          <button className="btn-outline green" onClick={act.lfsInit} data-test="lfs-init">
            Set up LFS here
          </button>
        </>
      )}
      <h3 className="pref-sub">Tracked Patterns</h3>
      <p className="pref-intro">
        Files matching these patterns are stored with LFS (the filter=lfs lines in .gitattributes).
      </p>
      <div className="lfs-patterns" data-test="lfs-patterns">
        {lfs.patterns.length ? (
          lfs.patterns.map((p) => (
            <div key={p} className="lfs-pattern">
              <span className="mono">{p}</span>
              <button className="btn-outline red" onClick={() => act.lfsUntrack(p)}>
                Untrack
              </button>
            </div>
          ))
        ) : (
          <span className="muted">No patterns yet.</span>
        )}
      </div>
      <div className="input-row lfs-add">
        <input
          value={pattern}
          placeholder="e.g. *.psd"
          spellCheck={false}
          onChange={(e) => setPattern(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && track()}
          data-test="lfs-pattern"
        />
        <button className="btn-outline" disabled={!pattern.trim()} onClick={track} data-test="lfs-track">
          Track
        </button>
        {lfs.installed && lfs.patterns.length > 0 && (
          <button className="btn-outline" onClick={act.lfsPull}>
            Pull LFS files
          </button>
        )}
      </div>
    </>
  );
}

// The Sparse checkout page.
function Sparse({ sparse, act }) {
  const [paths, setPaths] = useState('');
  const [patterns, setPatterns] = useState(false);
  useEffect(() => {
    setPaths((sparse?.paths ?? []).join('\n'));
    setPatterns(sparse?.enabled ? !sparse.cone : false);
  }, [sparse?.enabled, sparse?.cone, (sparse?.paths ?? []).join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sparse) return null;
  const list = () =>
    paths
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean);
  return (
    <>
      <div className="pref-block">
        <div className="pref-block-label">Paths to include</div>
        <textarea
          rows={10}
          value={paths}
          placeholder={'e.g.\nsrc/\ndocs/\nREADME.md'}
          spellCheck={false}
          onChange={(e) => setPaths(e.target.value)}
          data-test="sparse-paths"
        />
        <div className="pref-help">
          One path per line. Your working files hold just these paths; leave the list empty to get the top-level files
          only.
        </div>
        <label className="check small">
          <input type="checkbox" checked={patterns} onChange={(e) => setPatterns(e.target.checked)} /> Use patterns
          instead of folders (files and globs like /*.md, .gitignore syntax)
        </label>
        <div className="input-row">
          <button className="btn-outline" onClick={() => act.sparseSet(list(), !patterns)} data-test="sparse-enable">
            {sparse.enabled ? 'Update sparse checkout' : 'Enable sparse checkout'}
          </button>
          <button
            className="btn-outline"
            disabled={!sparse.enabled}
            onClick={act.sparseDisable}
            data-test="sparse-disable"
          >
            Disable sparse checkout
          </button>
          <button className="btn-outline" disabled={!sparse.enabled} onClick={act.sparseReapply}>
            Reapply sparse checkout
          </button>
        </div>
      </div>
    </>
  );
}

export default function Preferences({ section, setSection, onClose, repo, ui, act, toast, gitflow, lfs, sparse }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('.modal') && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const all = [...APP_SECTIONS, ...(repo ? REPO_SECTIONS : [])];
  // 'integrations:gitlab' opens a page of Integrations.
  const [sectionId, sub] = String(section).split(':');
  const current = all.find(([id]) => id === sectionId) ?? APP_SECTIONS[0];
  const [id, title] = current;
  // Search: the nav keeps the matching sections, and the open page marks
  // the matching settings.
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = ([key, label]) => !words.length || matchesQuery(`${label} ${KEYWORDS[key] ?? ''}`, words);
  const appShown = APP_SECTIONS.filter(hit);
  const repoShown = repo ? REPO_SECTIONS.filter(hit) : [];
  const firstHit = [...appShown, ...repoShown][0]?.[0];
  const onPage = words.length > 0 && [...appShown, ...repoShown].some(([key]) => key === id);
  useEffect(() => {
    if (words.length && !onPage && firstHit) setSection(firstHit);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  const pageRef = useRef(null);
  const wordsKey = words.join(' ');
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return undefined;
    let scrolled = false;
    // Pages load their settings asynchronously, so mark again as they render.
    const mark = () => {
      const q = wordsKey ? wordsKey.split(' ') : [];
      let first = null;
      for (const el of page.querySelectorAll('.pref-row, .pref-sub, .check, .pref-block-label')) {
        const text = el.classList.contains('pref-row')
          ? `${el.querySelector(':scope > .pref-label')?.textContent ?? ''} ${el.querySelector(':scope > .pref-control > .pref-help')?.textContent ?? ''}`
          : el.textContent;
        const on = q.length > 0 && matchesQuery(text, q);
        el.classList.toggle('pref-hit', on);
        if (on && !first) first = el;
      }
      if (first && !scrolled) {
        scrolled = true;
        first.scrollIntoView({ block: 'center' });
      }
    };
    mark();
    if (!wordsKey) return undefined;
    const watch = new MutationObserver(mark);
    watch.observe(page, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [wordsKey, id]);
  const nav = ([key, label, icon]) => (
    <button
      key={key}
      className={`pref-nav ${key === id ? 'on' : ''}`}
      data-section={key}
      onClick={() => setSection(key)}
    >
      <Icon name={icon} size={18} /> {label}
    </button>
  );
  // The current profile shows above the sections.
  const [profiles, setProfiles] = useState(null);
  const [profilesEpoch, setProfilesEpoch] = useState(0);
  useEffect(() => {
    api
      .profilesGet()
      .then(setProfiles)
      .catch(() => setProfiles(null));
  }, [profilesEpoch]);
  const activeProfile = profiles?.list.find((x) => x.id === profiles.active);
  const name = activeProfile?.name || 'Default Profile';
  return (
    <div className="prefs">
      <nav className="prefs-side">
        <button className="pref-exit" onClick={onClose}>
          <Icon name="logout" size={18} /> Exit Preferences
        </button>
        <div className="side-filter pref-search">
          <input
            autoFocus
            placeholder="Search settings"
            value={query}
            spellCheck={false}
            data-test="prefs-search"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                // Clears the search; a second Escape leaves Preferences.
                e.stopPropagation();
                setQuery('');
              } else if (e.key === 'Enter' && firstHit) setSection(firstHit);
            }}
          />
          <Icon name="search" size={13} />
        </div>
        <div className="pref-group">Current profile</div>
        <button
          className="pref-profile"
          onClick={() => setSection('profile')}
          title={
            activeProfile
              ? `${activeProfile.authorName || 'No author name'} <${activeProfile.authorEmail || 'no email'}>`
              : undefined
          }
        >
          <span className="pref-avatar">{initials(name)}</span>
          <span className="pref-profile-name">{name}</span>
        </button>
        {appShown.length > 0 && <div className="pref-group">Preferences</div>}
        {appShown.map(nav)}
        {words.length > 0 && !appShown.length && !repoShown.length && (
          <div className="pref-none">No settings match “{query.trim()}”</div>
        )}
        {repoShown.length > 0 && (
          <>
            <div className="pref-group repo">
              <div>This Repository</div>
              <div className="pref-repo">
                <Icon name="folder" size={13} /> Repo: {repo.name}
              </div>
            </div>
            {repoShown.map(nav)}
          </>
        )}
      </nav>
      <main className={`prefs-main ${id === 'integrations' ? 'split' : ''}`}>
        {id === 'integrations' ? (
          <div className="prefs-split-host" ref={pageRef}>
            <Integrations
              toast={toast}
              sub={sub}
              setSub={(x) => setSection(`integrations:${x}`)}
              words={words}
              setSection={setSection}
            />
          </div>
        ) : (
          <div className="prefs-page" ref={pageRef}>
            <h2>{title}</h2>
            {id === 'general' && <General ui={ui} toast={toast} />}
            {id === 'profile' && <Profiles toast={toast} onChange={() => setProfilesEpoch((n) => n + 1)} />}
            {id === 'ssh' && <Ssh toast={toast} />}
            {id === 'ai' && <AiSettings toast={toast} />}
            {id === 'tools' && <Tools toast={toast} />}
            {id === 'ui' && <Ui ui={ui} />}
            {id === 'notifications' && <Notifications ui={ui} toast={toast} />}
            {id === 'editor' && <Editor ui={ui} />}
            {id === 'signing' && <Signing act={act} repo={repo} toast={toast} />}
            {id === 'experimental' && <Experimental toast={toast} />}
            {id === 'commit' && repo && <Commit repo={repo} ui={ui} toast={toast} />}
            {id === 'hooks' && repo && <Hooks repo={repo} toast={toast} />}
            {id === 'conflicts' && repo && <Conflicts repo={repo} ui={ui} toast={toast} setSection={setSection} />}
            {id === 'gitflow' && repo && <Gitflow gitflow={gitflow} act={act} repo={repo} />}
            {id === 'lfs' && repo && <Lfs lfs={lfs} act={act} repo={repo} />}
            {id === 'encoding' && repo && <Encoding repo={repo} act={act} />}
            {id === 'sparse' && repo && <Sparse sparse={sparse} act={act} />}
            {id === 'agents' && repo && <Agents repo={repo} toast={toast} />}
          </div>
        )}
      </main>
    </div>
  );
}
