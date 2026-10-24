import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import Icon from '../../icons.jsx';
import { Shape } from '../Loading.jsx';
import { Row, SavedInput, SkBox, SkButton, SkField, SkLine, box } from './shared.jsx';

// Preferences: the Signing page.

// The Commit Signing page, saved to the global git config as you
// change it. A repository can still override it (its own dialog).
const FORMATS = [
  ['openpgp', 'OPENPGP'],
  ['ssh', 'SSH'],
  ['x509', 'X509'],
];

const GPG_KEY_HELP =
  'This will create a 4096 bit key with the name and email in your git profile that expires in 2 years. This will also be set as your active signing key.';
const REPO_HELP = 'This page sets every repository. A repository can have its own signing settings too.';

// The page while the git config is read: the OpenPGP rows, the default.
const SigningSkeleton = ({ repo }) => (
  <Shape label="Loading the signing settings">
    <Row label="GPG Format">
      <SkField />
    </Row>
    <Row
      label="GPG Program"
      help={
        <>
          <SkLine w={500} />
          <SkLine w={180} />
        </>
      }
    >
      <div className="input-row">
        <SkField grow />
        <SkButton w={63} h={34} />
      </div>
    </Row>
    <Row label="Signing Key">
      <div className="input-row">
        <SkField grow />
        <SkButton w={36} h={34} />
      </div>
    </Row>
    <Row label="Create a GPG Key" help={GPG_KEY_HELP}>
      <div className="input-row">
        <SkField grow />
        <SkButton w={74} h={34} />
      </div>
    </Row>
    <Row label="Sign every commit">
      <SkBox />
    </Row>
    <Row label="Sign every tag">
      <SkBox />
    </Row>
    <Row label="" help={repo ? REPO_HELP : null}>
      <div className="input-row">
        <SkButton w={113} />
        {repo && <SkButton w={repo.name.length * 6.2 + 95} />}
      </div>
    </Row>
  </Shape>
);

export function Signing({ repo, act, toast }) {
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
  if (!v) return <SigningSkeleton repo={repo} />;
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
        <Row label="Create a GPG Key" help={GPG_KEY_HELP}>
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
      <Row label="" help={repo ? REPO_HELP : null}>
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
