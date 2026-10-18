import { useEffect, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';

// Where a repository can be created besides this computer. `byProject`:
// who can see it follows its project, so there is no access or description.
const HOSTS = [
  { id: 'github', label: 'GitHub', name: 'GitHub', owner: 'Account', icon: 'github' },
  { id: 'github-es', label: 'GitHub ES', name: 'GitHub Enterprise Server', owner: 'Account', icon: 'github' },
  { id: 'gitlab', label: 'GitLab', name: 'GitLab', owner: 'Namespace', icon: 'gitlab' },
  { id: 'gitlab-sm', label: 'GitLab SM', name: 'GitLab Self-Managed', owner: 'Namespace', icon: 'gitlab' },
  { id: 'bitbucket', label: 'Bitbucket', name: 'Bitbucket', owner: 'Workspace', icon: 'bitbucket' },
  {
    id: 'bitbucket-dc',
    label: 'Bitbucket DC',
    name: 'Bitbucket Data Center',
    owner: 'Project',
    icon: 'bitbucket',
    byProject: true,
  },
  { id: 'azure', label: 'Azure', name: 'Azure DevOps', owner: 'Project', icon: 'azure', byProject: true },
];

// Initialize a repository: here only, or on GitHub, GitLab, Bitbucket or
// Azure DevOps too (created there, then cloned here with the first
// commit pushed). The .gitignore and license templates come from GitHub;
// README.md is always added, and everything is committed as "Initial commit".
export default function InitDialog({ close }) {
  const [where, setWhere] = useState('local');
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const [branch, setBranch] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [gitignore, setGitignore] = useState('');
  const [license, setLicense] = useState('');
  const [templates, setTemplates] = useState(null);
  const [templatesError, setTemplatesError] = useState('');
  // Per host: { login, owners: [{ id, name }] }.
  const [accounts, setAccounts] = useState({});
  const [owner, setOwner] = useState('');
  // Bitbucket Cloud: the workspace's projects ('' lets Bitbucket pick).
  const [projects, setProjects] = useState(null);
  const [project, setProject] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [cloneAfter, setCloneAfter] = useState(true);

  useEffect(() => {
    api
      .homeDir()
      .then((h) => setParent((p) => p || h))
      .catch(() => {});
    api
      .gitConfigGet()
      .then((c) => {
        if (c['init.defaultBranch']) setDefaultBranch(c['init.defaultBranch']);
      })
      .catch(() => {});
    api.initTemplates().then(setTemplates, (e) => setTemplatesError(e.message));
  }, []);
  const host = HOSTS.find((h) => h.id === where) ?? null;
  const account = host ? accounts[host.id] : null;
  useEffect(() => {
    if (!host || accounts[host.id]) return;
    api.initAccounts(host.id).then(
      (a) => setAccounts((all) => ({ ...all, [host.id]: a })),
      (e) => setAccounts((all) => ({ ...all, [host.id]: { login: null, owners: [], error: e.message } })),
    );
  }, [host, accounts]);
  // The first owner when switching hosts.
  useEffect(() => {
    setOwner(account?.owners[0]?.id ?? '');
  }, [account]);
  useEffect(() => {
    setProject('');
    setProjects(null);
    if (where !== 'bitbucket' || !owner) return;
    let live = true;
    api.initProjects(where, owner).then(
      (list) => live && setProjects(list),
      () => live && setProjects([]),
    );
    return () => {
      live = false;
    };
  }, [where, owner]);

  const local = !host || cloneAfter;
  const validName =
    /^[^\\/\0]+$/.test(name.trim()) && !['.', '..'].includes(name.trim()) && (!host || /^[\w.-]+$/.test(name.trim()));
  // A quick check; git has the last word (check-ref-format).
  const b = branch.trim();
  const validBranch = !b || (/^[^-\s~^:?*[\\]+$/.test(b) && !/\.\.|@\{|\/\/|^\/|\/$|\.$|\.lock$/.test(b));
  const canSubmit = validName && (!local || (parent && validBranch)) && (!host || (account?.login && owner));
  const browse = async () => {
    const dir = await api.pickDir('Initialize in…');
    if (dir) setParent(dir);
  };

  const submit = (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    close({
      name: name.trim(),
      parent,
      // An empty field means the name shown in it (the configured default, or main).
      branch: branch.trim() || defaultBranch,
      gitignore: gitignore || undefined,
      license: license || undefined,
      hosted: host
        ? {
            provider: host.id,
            owner,
            project: project || undefined,
            description: description.trim(),
            private: isPrivate,
            clone: cloneAfter,
          }
        : undefined,
      hostName: host?.name,
    });
  };

  return (
    <form onSubmit={submit} className="init-dialog">
      <h3>Initialize a repository</h3>
      <div className="seg init-where">
        <button type="button" className={!host ? 'on' : ''} onClick={() => setWhere('local')}>
          Local Only
        </button>
        {HOSTS.map((h) => (
          <button
            key={h.id}
            type="button"
            className={where === h.id ? 'on' : ''}
            title={h.name}
            onClick={() => setWhere(h.id)}
            data-test={`init-${h.id}`}
          >
            <Icon name={h.icon} size={12} /> {h.label}
          </button>
        ))}
      </div>
      {host && account && !account.login && (
        <p className="dialog-msg warn-text">
          {account.error ?? `Connect ${host.name} in Preferences > Integrations to create repositories there.`}
        </p>
      )}
      {host && (
        <label className="field">
          <span>{host.owner}</span>
          <select
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            disabled={!account?.login}
            data-test="init-owner"
          >
            {account?.owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {where === 'bitbucket' && account?.login && (
        <label className="field">
          <span>Project</span>
          <select
            value={project}
            onChange={(e) => setProject(e.target.value)}
            disabled={!projects?.length}
            data-test="init-project"
          >
            <option value="">{projects ? 'Default (the oldest project)' : 'Loading…'}</option>
            {projects?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>Name</span>
        <input
          autoFocus
          spellCheck={false}
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-test="init-name"
        />
      </label>
      {host && !host.byProject && (
        <>
          <label className="field">
            <span>Description (optional)</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="field">
            <span>Access</span>
            <div className="seg">
              <button type="button" className={!isPrivate ? 'on' : ''} onClick={() => setIsPrivate(false)}>
                Public
              </button>
              <button type="button" className={isPrivate ? 'on' : ''} onClick={() => setIsPrivate(true)}>
                Private
              </button>
            </div>
          </div>
        </>
      )}
      {host?.byProject && (
        <p className="muted small">Who can see the repository follows the project&apos;s permissions.</p>
      )}
      {host && (
        <label className="check">
          <input type="checkbox" checked={cloneAfter} onChange={(e) => setCloneAfter(e.target.checked)} />
          Clone after init
        </label>
      )}
      {local && (
        <>
          <label className="field">
            <span>{host ? 'Clone into' : 'Initialize in'}</span>
            <div className="input-row">
              <input spellCheck={false} value={parent} onChange={(e) => setParent(e.target.value)} />
              <button type="button" onClick={browse}>
                Browse…
              </button>
            </div>
          </label>
          {parent && name.trim() && (
            <p className="muted small">
              Full path: {parent.replace(/\/+$/, '')}/{name.trim()}
            </p>
          )}
          <label className="field">
            <span>Default branch name</span>
            <input
              spellCheck={false}
              value={branch}
              placeholder={defaultBranch}
              onChange={(e) => setBranch(e.target.value)}
              data-test="init-branch"
            />
            {!validBranch && <span className="warn-text small">Not a valid branch name.</span>}
          </label>
          <label className="field">
            <span>.gitignore template (optional)</span>
            <select
              value={gitignore}
              onChange={(e) => setGitignore(e.target.value)}
              disabled={!templates}
              data-test="init-gitignore"
            >
              <option value="">None</option>
              {templates?.gitignore.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>License (optional)</span>
            <select
              value={license}
              onChange={(e) => setLicense(e.target.value)}
              disabled={!templates}
              data-test="init-license"
            >
              <option value="">None</option>
              {templates?.licenses.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          {templatesError && (
            <p className="muted small">Couldn&apos;t load the templates from GitHub ({templatesError}).</p>
          )}
          <p className="muted small">
            A README.md is added, and the files are committed as &quot;Initial commit&quot;.
          </p>
        </>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={() => close(null)}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!canSubmit} data-test="init-create">
          {host && cloneAfter ? 'Create and Clone' : 'Create Repository'}
        </button>
      </div>
    </form>
  );
}
