import { useEffect, useState } from 'react';
import * as api from '../api.js';

const repoName = (url) => url.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop() || '';

export default function CloneDialog({ close }) {
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [shallow, setShallow] = useState(false);
  const [depth, setDepth] = useState('1');
  const [submodules, setSubmodules] = useState(true);
  const [sparse, setSparse] = useState(false);
  const [paths, setPaths] = useState('');
  const [blobless, setBlobless] = useState(true);
  const [patterns, setPatterns] = useState(false);

  useEffect(() => {
    api.homeDir().then((h) => setParent((p) => p || h)).catch(() => {});
  }, []);

  const browse = async () => {
    const dir = await api.pickDir('Clone into…');
    if (dir) setParent(dir);
  };

  const onUrl = (value) => {
    setUrl(value);
    if (!nameEdited) setName(repoName(value));
  };

  const submit = (e) => {
    e.preventDefault();
    if (!url.trim() || !parent || !name.trim()) return;
    close({
      url: url.trim(),
      dest: `${parent.replace(/\/+$/, '')}/${name.trim()}`,
      opts: {
        depth: shallow ? Math.max(1, Number(depth) || 1) : undefined,
        submodules,
        sparse: sparse ? paths.split('\n').map((p) => p.trim()).filter(Boolean) : undefined,
        sparseCone: !patterns,
        blobless: sparse && blobless,
      },
    });
  };

  return (
    <form onSubmit={submit}>
      <h3>Clone a repository</h3>
      <p className="dialog-msg">
        Works with public and private repositories. For private ones you'll be asked for a username and
        token (HTTPS) or your SSH key passphrase, unless your credential helper or ssh-agent already has them.
      </p>
      <label className="field">
        <span>Repository URL</span>
        <input autoFocus spellCheck={false} value={url} onChange={(e) => onUrl(e.target.value)}
          placeholder="https://github.com/you/private-repo.git or git@github.com:you/repo.git" />
      </label>
      <label className="field">
        <span>Clone into</span>
        <div className="input-row">
          <input spellCheck={false} value={parent} onChange={(e) => setParent(e.target.value)} />
          <button type="button" onClick={browse}>Browse…</button>
        </div>
      </label>
      <label className="field">
        <span>Folder name</span>
        <input spellCheck={false} value={name} onChange={(e) => { setName(e.target.value); setNameEdited(true); }} />
      </label>
      {parent && name && <p className="muted small">Full path: {parent.replace(/\/+$/, '')}/{name}</p>}
      <label className="check">
        <input type="checkbox" checked={submodules} onChange={(e) => setSubmodules(e.target.checked)} />
        Also clone submodules
      </label>
      <div className="check shallow-row">
        <label className="check">
          <input type="checkbox" checked={shallow} onChange={(e) => setShallow(e.target.checked)} />
          Shallow clone: only the latest
        </label>
        <input type="number" min="1" className="depth-input" value={depth} disabled={!shallow} onChange={(e) => setDepth(e.target.value)} />
        <span>commit{depth === '1' ? '' : 's'}</span>
      </div>
      <label className="check">
        <input type="checkbox" checked={sparse} onChange={(e) => setSparse(e.target.checked)} />
        Sparse Checkout
      </label>
      {sparse && (
        <div className="sparse-form">
          <label className="field">
            <span>Folders to include</span>
            <textarea rows={4} spellCheck={false} value={paths} onChange={(e) => setPaths(e.target.value)} placeholder={'e.g.\nsrc/\ndocs/'} />
            <span className="muted small">One folder per line. Only these folders and the files at the top of the repository are checked out. If no folders are given, only the top-level files are.</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={patterns} onChange={(e) => setPatterns(e.target.checked)} />
            Use patterns instead of folders (files and globs, .gitignore syntax)
          </label>
          <label className="check" title="Fetches trees and commits without file contents initially, reducing clone size. Contents are fetched on demand when needed.">
            <input type="checkbox" checked={blobless} onChange={(e) => setBlobless(e.target.checked)} />
            Blobless clone (download file contents only when needed)
          </label>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={() => close(null)}>Cancel</button>
        <button type="submit" className="primary" disabled={!url.trim() || !parent || !name.trim()}>Clone</button>
      </div>
    </form>
  );
}
