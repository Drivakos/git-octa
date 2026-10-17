import { useEffect, useState } from 'react';
import * as api from '../api.js';

// Initialize a repository: here only, or on GitHub too (created there, then
// cloned here with the first commit pushed). The .gitignore and license
// templates come from GitHub; README.md is always added, and everything is
// committed as "Initial commit".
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
  const [accounts, setAccounts] = useState(null);
  const [owner, setOwner] = useState('');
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
  useEffect(() => {
    if (where !== 'github' || accounts) return;
    api.initAccounts().then(
      (a) => {
        setAccounts(a);
        setOwner((o) => o || a.login || '');
      },
      () => setAccounts({ login: null, orgs: [] }),
    );
  }, [where, accounts]);

  const github = where === 'github';
  const local = !github || cloneAfter;
  const validName =
    /^[^\\/\0]+$/.test(name.trim()) && !['.', '..'].includes(name.trim()) && (!github || /^[\w.-]+$/.test(name.trim()));
  // A quick check; git has the last word (check-ref-format).
  const b = branch.trim();
  const validBranch = !b || (/^[^-\s~^:?*[\\]+$/.test(b) && !/\.\.|@\{|\/\/|^\/|\/$|\.$|\.lock$/.test(b));
  const canSubmit = validName && (!local || (parent && validBranch)) && (!github || accounts?.login);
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
      github: github ? { owner, description: description.trim(), private: isPrivate, clone: cloneAfter } : undefined,
    });
  };

  return (
    <form onSubmit={submit} className="init-dialog">
      <h3>Initialize a repository</h3>
      <div className="seg init-where">
        <button type="button" className={!github ? 'on' : ''} onClick={() => setWhere('local')}>
          Local Only
        </button>
        <button type="button" className={github ? 'on' : ''} onClick={() => setWhere('github')} data-test="init-github">
          GitHub
        </button>
      </div>
      {github && accounts && !accounts.login && (
        <p className="dialog-msg warn-text">
          Connect GitHub in Preferences &gt; Integrations to create repositories there.
        </p>
      )}
      {github && (
        <label className="field">
          <span>Account</span>
          <select
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            disabled={!accounts?.login}
            data-test="init-owner"
          >
            {accounts?.login && <option value={accounts.login}>{accounts.login}</option>}
            {accounts?.orgs.map((o) => (
              <option key={o} value={o}>
                {o}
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
      {github && (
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
          <label className="check">
            <input type="checkbox" checked={cloneAfter} onChange={(e) => setCloneAfter(e.target.checked)} />
            Clone after init
          </label>
        </>
      )}
      {local && (
        <>
          <label className="field">
            <span>{github ? 'Clone into' : 'Initialize in'}</span>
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
            {!validBranch && <span className="warn-text small">Invalid branch name.</span>}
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
          {github && cloneAfter ? 'Create Repository and Clone' : 'Create Repository'}
        </button>
      </div>
    </form>
  );
}
