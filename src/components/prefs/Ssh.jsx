import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Shape } from '../Loading.jsx';
import { Row, SkBox, SkButton, SkLine } from './shared.jsx';

// Preferences: the SSH page.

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

const GENERATE_HELP = 'This will create new keys and configure Git Octa to use them.';

const SshSkeleton = () => (
  <Shape label="Loading the SSH settings">
    <Row label="Use the system SSH agent" help={<SkLine w={330} />}>
      <SkBox />
    </Row>
    {['SSH Private Key', 'SSH Public Key'].map((label) => (
      <Row key={label} label={label}>
        <div className="input-row">
          <SkButton w={63} />
        </div>
      </Row>
    ))}
    <Row label="Create an SSH key pair" help={GENERATE_HELP}>
      <div className="input-row">
        <SkButton w={74} />
      </div>
    </Row>
  </Shape>
);

// The SSH page: the local SSH agent (and ssh's usual keys), or one
// key pair chosen or generated here.
export function Ssh({ toast }) {
  const [ssh, setSsh] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .settingsGet()
      .then((s) => setSsh(s.ssh))
      .catch(() => setSsh({ useAgent: true }));
  }, []);
  if (!ssh) return <SshSkeleton />;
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
      <Row label="Create an SSH key pair" help={GENERATE_HELP}>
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
