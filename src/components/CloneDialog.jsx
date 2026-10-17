import { useEffect, useState } from 'react';
import * as api from '../api.js';

// Why a "since" date can't be used, or ''.
function dateError(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3])
    return "Enter a valid date in 'YYYY-MM-DD' format";
  return d.getTime() > Date.now() ? 'Date cannot be in the future' : '';
}

const repoName = (url) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .pop() || '';

export default function CloneDialog({ close }) {
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [shallow, setShallow] = useState(false);
  const [depth, setDepth] = useState('1');
  // Shallow clone: limit history by 'depth' or 'since' (a date), one branch,
  // and any other `git clone` flags.
  const [limitBy, setLimitBy] = useState('depth');
  const [since, setSince] = useState('');
  const [branch, setBranch] = useState('');
  const [flags, setFlags] = useState('');
  const [submodules, setSubmodules] = useState(true);
  const [sparse, setSparse] = useState(false);
  const [paths, setPaths] = useState('');
  const [blobless, setBlobless] = useState(true);
  const [patterns, setPatterns] = useState(false);

  useEffect(() => {
    api
      .homeDir()
      .then((h) => setParent((p) => p || h))
      .catch(() => {});
  }, []);

  const browse = async () => {
    const dir = await api.pickDir('Clone into…');
    if (dir) setParent(dir);
  };

  const onUrl = (value) => {
    setUrl(value);
    if (!nameEdited) setName(repoName(value));
  };

  const sinceError = shallow && limitBy === 'since' ? dateError(since) : '';
  const submit = (e) => {
    e.preventDefault();
    if (!url.trim() || !parent || !name.trim() || sinceError) return;
    close({
      url: url.trim(),
      dest: `${parent.replace(/\/+$/, '')}/${name.trim()}`,
      opts: {
        depth: shallow && limitBy === 'depth' ? Math.max(1, Number(depth) || 1) : undefined,
        since: shallow && limitBy === 'since' ? since.trim() : undefined,
        branch: shallow && branch.trim() ? branch.trim() : undefined,
        flags: shallow && flags.trim() ? flags.trim() : undefined,
        submodules,
        sparse: sparse
          ? paths
              .split('\n')
              .map((p) => p.trim())
              .filter(Boolean)
          : undefined,
        sparseCone: !patterns,
        blobless: sparse && blobless,
      },
    });
  };

  return (
    <form onSubmit={submit}>
      <h3>Clone a repository</h3>
      <p className="dialog-msg">
        Works with public and private repositories. For private ones you'll be asked for a username and token (HTTPS) or
        your SSH key passphrase, unless your credential helper or ssh-agent already has them.
      </p>
      <label className="field">
        <span>Repository URL</span>
        <input
          autoFocus
          spellCheck={false}
          value={url}
          onChange={(e) => onUrl(e.target.value)}
          placeholder="https://github.com/you/private-repo.git or git@github.com:you/repo.git"
        />
      </label>
      <label className="field">
        <span>Clone into</span>
        <div className="input-row">
          <input spellCheck={false} value={parent} onChange={(e) => setParent(e.target.value)} />
          <button type="button" onClick={browse}>
            Browse…
          </button>
        </div>
      </label>
      <label className="field">
        <span>Folder name</span>
        <input
          spellCheck={false}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameEdited(true);
          }}
        />
      </label>
      {parent && name && (
        <p className="muted small">
          Full path: {parent.replace(/\/+$/, '')}/{name}
        </p>
      )}
      <label className="check">
        <input type="checkbox" checked={submodules} onChange={(e) => setSubmodules(e.target.checked)} />
        Also clone submodules
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={shallow}
          onChange={(e) => setShallow(e.target.checked)}
          data-test="clone-shallow"
        />
        Shallow Clone
      </label>
      {shallow && (
        <div className="sparse-form">
          <label className="field">
            <span>Branch to clone</span>
            <input
              spellCheck={false}
              value={branch}
              placeholder="default branch"
              onChange={(e) => setBranch(e.target.value)}
              data-test="clone-branch"
            />
            <span className="muted small">
              The default branch is usually <code>main</code> or <code>master</code>, but you can specify a different
              one.
            </span>
          </label>
          <div className="field">
            <span>Limit history by</span>
            <div className="seg">
              <button type="button" className={limitBy === 'depth' ? 'on' : ''} onClick={() => setLimitBy('depth')}>
                Commit depth
              </button>
              <button
                type="button"
                className={limitBy === 'since' ? 'on' : ''}
                onClick={() => setLimitBy('since')}
                data-test="clone-by-since"
              >
                Since date
              </button>
            </div>
          </div>
          {limitBy === 'depth' ? (
            <label className="field">
              <span>Depth</span>
              <input
                type="number"
                min="1"
                className="depth-input"
                value={depth}
                onChange={(e) => setDepth(e.target.value)}
              />
              <span className="muted small">How many commits to clone from the branch.</span>
            </label>
          ) : (
            <label className="field">
              <span>Since date</span>
              <input
                spellCheck={false}
                placeholder="YYYY-MM-DD"
                value={since}
                onChange={(e) => setSince(e.target.value)}
                data-test="clone-since"
              />
              {sinceError ? (
                <span className="warn-text small">{sinceError}</span>
              ) : (
                <span className="muted small">Commits older than this date will not be cloned.</span>
              )}
            </label>
          )}
          <label className="field">
            <span>Custom flags</span>
            <input
              spellCheck={false}
              value={flags}
              onChange={(e) => setFlags(e.target.value)}
              data-test="clone-flags"
            />
            <span className="muted small">
              Any other flags for <code>git clone</code>, entered exactly as on the command line.
            </span>
          </label>
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={sparse} onChange={(e) => setSparse(e.target.checked)} />
        Sparse Checkout
      </label>
      {sparse && (
        <div className="sparse-form">
          <label className="field">
            <span>Folders to include</span>
            <textarea
              rows={4}
              spellCheck={false}
              value={paths}
              onChange={(e) => setPaths(e.target.value)}
              placeholder={'e.g.\nsrc/\ndocs/'}
            />
            <span className="muted small">
              One folder per line. Only these folders and the files at the top of the repository are checked out. If no
              folders are given, only the top-level files are.
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={patterns} onChange={(e) => setPatterns(e.target.checked)} />
            Use patterns instead of folders (files and globs, .gitignore syntax)
          </label>
          <label
            className="check"
            title="Fetches trees and commits without file contents initially, reducing clone size. Contents are fetched on demand when needed."
          >
            <input type="checkbox" checked={blobless} onChange={(e) => setBlobless(e.target.checked)} />
            Blobless clone (download file contents only when needed)
          </label>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={() => close(null)}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!url.trim() || !parent || !name.trim() || !!sinceError}>
          Clone
        </button>
      </div>
    </form>
  );
}
