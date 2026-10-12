import { useEffect, useState } from 'react';
import * as api from '../api.js';

const repoName = (url) => url.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop() || '';

export default function CloneDialog({ close }) {
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);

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
    close({ url: url.trim(), dest: `${parent.replace(/\/+$/, '')}/${name.trim()}` });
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
      <div className="dialog-actions">
        <button type="button" onClick={() => close(null)}>Cancel</button>
        <button type="submit" className="primary" disabled={!url.trim() || !parent || !name.trim()}>Clone</button>
      </div>
    </form>
  );
}
