import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import Icon from '../../icons.jsx';
import { Bar, Shape } from '../Loading.jsx';
import { Row, SkButton, SkLine, initials, matchesQuery } from './shared.jsx';

// Preferences: the Integrations page.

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
  if (!ssh)
    return (
      <Shape label="Loading the SSH key">
        <Row label="SSH key" help={<SkLine w={420} />}>
          <div className="input-row">
            <SkButton w={120} />
          </div>
        </Row>
      </Shape>
    );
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

export function Integrations({ toast, sub, setSub, words, setSection }) {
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
