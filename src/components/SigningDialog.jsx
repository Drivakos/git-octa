import { useEffect, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';

// Preferences > Commit Signing, written to git config.
export default function SigningDialog({ initial, close, onCopy }) {
  const [v, setV] = useState({ ...initial });
  const [global, setGlobal] = useState(true);
  const [keys, setKeys] = useState([]);
  const [passphrase, setPassphrase] = useState('');
  const [gen, setGen] = useState(null); // null | 'busy' | { error } | { done }
  const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
  const ssh = v.format === 'ssh';

  useEffect(() => {
    let live = true;
    setKeys([]);
    api
      .git('signingKeys', v.format)
      .then((k) => live && setKeys(k))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [v.format, gen]);

  // "Generate new GPG Key": it becomes the signing key here.
  const generate = async () => {
    setGen('busy');
    try {
      const key = await api.git('gpgGenerateKey', passphrase);
      set({ key: key.id });
      setPassphrase('');
      setGen({ done: `Created ${key.label}. Save to sign with it.` });
    } catch (e) {
      setGen({ error: e.message });
    }
  };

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
          <button
            type="button"
            className={!ssh ? 'on' : ''}
            onClick={() => set({ format: 'openpgp', key: initial.format === 'ssh' ? '' : initial.key })}
          >
            OpenPGP
          </button>
          <button
            type="button"
            className={ssh ? 'on' : ''}
            onClick={() => set({ format: 'ssh', key: initial.format === 'ssh' ? initial.key : '' })}
          >
            SSH
          </button>
        </span>
      </div>
      <label className="field">
        <span>Signing key</span>
        <input
          list="octa-signing-keys"
          spellCheck={false}
          value={v.key}
          onChange={(e) => set({ key: e.target.value })}
          placeholder={
            ssh ? 'Path to signing key, e.g. ~/.ssh/id_ed25519.pub' : 'Key ID (empty: the key for your commit email)'
          }
        />
        <datalist id="octa-signing-keys">
          {keys.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </datalist>
      </label>
      {keys.length > 0 && (
        <div className="key-choices" data-test="signing-key-choices">
          <span className="muted small">{ssh ? 'Keys in ~/.ssh' : 'Your GPG keys'}</span>
          {keys.map((k) => (
            <button
              key={k.id}
              type="button"
              className={`key-choice ${v.key === k.id ? 'on' : ''}`}
              title={k.id}
              onClick={() => set({ key: k.id })}
            >
              {v.key === k.id && <Icon name="check" size={13} />}
              {k.label}
            </button>
          ))}
        </div>
      )}
      {!ssh && keys.length === 0 && (
        <p className="muted small">No GPG secret keys found. Generate one below, or enter a key ID.</p>
      )}
      {!ssh && (
        <div className="gpg-generate">
          <input
            type="password"
            placeholder="Passphrase (optional)"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            disabled={gen === 'busy'}
          />
          <button type="button" onClick={generate} disabled={gen === 'busy'}>
            {gen === 'busy' ? 'Generating…' : 'Generate new GPG Key'}
          </button>
        </div>
      )}
      {!ssh && (
        <p className="muted small">
          This will create a 4096 bit key with the name and email of your commits that expires in 2 years.
        </p>
      )}
      {gen?.done && <p className="small ok-text">{gen.done}</p>}
      {gen?.error && <pre className="error-text small">{gen.error}</pre>}
      <label className="field">
        <span>{ssh ? 'GPG SSH program (optional)' : 'GPG program (optional)'}</span>
        <input
          spellCheck={false}
          value={ssh ? v.sshProgram : v.program}
          placeholder={ssh ? 'ssh-keygen' : 'gpg'}
          onChange={(e) => set(ssh ? { sshProgram: e.target.value } : { program: e.target.value })}
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={v.signCommits} onChange={(e) => set({ signCommits: e.target.checked })} /> Sign
        Commits by Default
      </label>
      <label className="check">
        <input type="checkbox" checked={v.signTags} onChange={(e) => set({ signTags: e.target.checked })} /> Sign Tags
        by Default
      </label>
      <div className="field">
        <span>Save for</span>
        <span className="seg">
          <button type="button" className={global ? 'on' : ''} onClick={() => setGlobal(true)}>
            All repositories
          </button>
          <button type="button" className={!global ? 'on' : ''} onClick={() => setGlobal(false)}>
            This repository
          </button>
        </span>
      </div>
      <div className="dialog-actions">
        {missingKey && <span className="warn-text">{missingKey}</span>}
        <button type="button" onClick={onCopy} disabled={ssh && !initial.key}>
          Copy Public Key
        </button>
        <button type="button" onClick={() => close(null)}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!!missingKey}>
          Save
        </button>
      </div>
    </form>
  );
}
