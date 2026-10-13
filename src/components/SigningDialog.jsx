import { useEffect, useState } from 'react';
import * as api from '../api.js';

// Preferences > Commit Signing, written to git config.
export default function SigningDialog({ initial, close, onCopy }) {
  const [v, setV] = useState({ ...initial });
  const [global, setGlobal] = useState(true);
  const [keys, setKeys] = useState([]);
  const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
  const ssh = v.format === 'ssh';

  useEffect(() => {
    let live = true;
    setKeys([]);
    api.git('signingKeys', v.format).then((k) => live && setKeys(k)).catch(() => {});
    return () => { live = false; };
  }, [v.format]);

  const missingKey = ssh && !v.key.trim() ? 'A key is required for SSH signing.' : null;
  const submit = (e) => {
    e.preventDefault();
    if (!missingKey) close({ values: v, global });
  };

  return (
    <form onSubmit={submit} className="signing-dialog">
      <h3>Commit Signing</h3>
      <div className="field">
        <span>Format</span>
        <span className="seg">
          <button type="button" className={!ssh ? 'on' : ''} onClick={() => set({ format: 'openpgp', key: initial.format === 'ssh' ? '' : initial.key })}>OpenPGP</button>
          <button type="button" className={ssh ? 'on' : ''} onClick={() => set({ format: 'ssh', key: initial.format === 'ssh' ? initial.key : '' })}>SSH</button>
        </span>
      </div>
      <label className="field">
        <span>Signing key</span>
        <input list="octa-signing-keys" spellCheck={false} value={v.key} onChange={(e) => set({ key: e.target.value })}
          placeholder={ssh ? 'Path to signing key, e.g. ~/.ssh/id_ed25519.pub' : 'Key ID (empty: the key for your commit email)'} />
        <datalist id="octa-signing-keys">{keys.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</datalist>
      </label>
      {keys.length > 0 && <p className="muted small">{ssh ? 'Keys in ~/.ssh' : 'Your GPG keys'}: {keys.map((k) => k.label).join(', ')}</p>}
      {!ssh && keys.length === 0 && <p className="muted small">No GPG secret keys found. Create one with gpg --full-generate-key, or enter a key ID.</p>}
      <label className="field">
        <span>{ssh ? 'GPG SSH program (optional)' : 'GPG program (optional)'}</span>
        <input spellCheck={false} value={ssh ? v.sshProgram : v.program} placeholder={ssh ? 'ssh-keygen' : 'gpg'}
          onChange={(e) => set(ssh ? { sshProgram: e.target.value } : { program: e.target.value })} />
      </label>
      <label className="check">
        <input type="checkbox" checked={v.signCommits} onChange={(e) => set({ signCommits: e.target.checked })} /> Sign Commits by Default
      </label>
      <label className="check">
        <input type="checkbox" checked={v.signTags} onChange={(e) => set({ signTags: e.target.checked })} /> Sign Tags by Default
      </label>
      <div className="field">
        <span>Save for</span>
        <span className="seg">
          <button type="button" className={global ? 'on' : ''} onClick={() => setGlobal(true)}>All repositories</button>
          <button type="button" className={!global ? 'on' : ''} onClick={() => setGlobal(false)}>This repository</button>
        </span>
      </div>
      <div className="dialog-actions">
        {missingKey && <span className="warn-text">{missingKey}</span>}
        <button type="button" onClick={onCopy} disabled={ssh && !initial.key}>Copy Public Key</button>
        <button type="button" onClick={() => close(null)}>Cancel</button>
        <button type="submit" className="primary" disabled={!!missingKey}>Save</button>
      </div>
    </form>
  );
}
