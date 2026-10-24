import { useEffect, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import ContextMenu from './ContextMenu.jsx';
import { load, save } from '../storage.js';
import { Bar, Shape } from './Loading.jsx';

// Why a "since" date can't be used, or ''.
function dateError(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3])
    return "Enter a valid date in 'YYYY-MM-DD' format";
  return d.getTime() > Date.now() ? 'Pick a date that is not in the future' : '';
}

// Hosts whose connected account's repositories the dialog lists.
const HOSTS = [
  { id: 'github', label: 'GitHub', name: 'GitHub', icon: 'github' },
  { id: 'github-es', label: 'GitHub ES', name: 'GitHub Enterprise Server', icon: 'github' },
  { id: 'gitlab', label: 'GitLab', name: 'GitLab', icon: 'gitlab' },
  { id: 'gitlab-sm', label: 'GitLab SM', name: 'GitLab Self-Managed', icon: 'gitlab' },
  { id: 'bitbucket', label: 'Bitbucket', name: 'Bitbucket', icon: 'bitbucket' },
  { id: 'bitbucket-dc', label: 'Bitbucket DC', name: 'Bitbucket Data Center', icon: 'bitbucket' },
  { id: 'azure', label: 'Azure', name: 'Azure DevOps', icon: 'azure' },
];

// The search box and the list while a host's repositories load.
const HostedReposSkeleton = ({ host }) => (
  <Shape className="hosted-repos" label={`Loading your ${host.name} repositories`}>
    <div className="input-row">
      <Bar w="100%" h={30} style={{ flex: 1, borderRadius: 'var(--radius)' }} />
      <Bar w={96} h={22} style={{ alignSelf: 'center', borderRadius: 'var(--radius)' }} />
    </div>
    <div className="hosted-repo-list">
      {[46, 62, 38, 55, 70].map((w, i) => (
        <div className="hosted-repo" key={i} style={{ alignItems: 'center' }}>
          <span className="hosted-repo-name sk-flow" style={{ flex: 1 }}>
            <Bar w={`${w}%`} h={10} />
          </span>
          {i % 3 === 1 && <Bar w={40} h={9} />}
        </div>
      ))}
    </div>
  </Shape>
);

// One host's repositories, with a search box; picking one fills in the URL.
function HostedRepos({ host, list, protocol, setProtocol, picked, pick }) {
  const [query, setQuery] = useState('');
  if (!list) return <HostedReposSkeleton host={host} />;
  if (list.error) return <p className="dialog-msg warn-text">{list.error}</p>;
  const q = query.trim().toLowerCase();
  const shown = q
    ? list.repos.filter((r) => r.slug.toLowerCase().includes(q) || r.description.toLowerCase().includes(q))
    : list.repos;
  return (
    <div className="hosted-repos">
      <div className="input-row">
        <input
          spellCheck={false}
          value={query}
          placeholder={`Search ${list.repos.length} repositories`}
          onChange={(e) => setQuery(e.target.value)}
          data-test="clone-search"
        />
        <div className="seg">
          <button type="button" className={protocol === 'https' ? 'on' : ''} onClick={() => setProtocol('https')}>
            HTTPS
          </button>
          <button type="button" className={protocol === 'ssh' ? 'on' : ''} onClick={() => setProtocol('ssh')}>
            SSH
          </button>
        </div>
      </div>
      <div className="hosted-repo-list" data-test="clone-repos">
        {shown.map((r) => (
          <button
            type="button"
            key={r.slug}
            className={`hosted-repo ${picked === r.slug ? 'on' : ''}`}
            onClick={() => pick(r)}
            title={r.description || r.slug}
          >
            <span className="hosted-repo-name">{r.slug}</span>
            {r.private && <span className="muted small">private</span>}
          </button>
        ))}
        {!shown.length && (
          <p className="muted small">{list.repos.length ? 'No repositories match.' : 'No repositories yet.'}</p>
        )}
      </div>
    </div>
  );
}

const repoName = (url) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .pop() || '';

// "Clone into" folders used before, most recent first.
const RECENT_PARENTS = 'cloneParents';
const MAX_PARENTS = 10;
const loadParents = () => load(RECENT_PARENTS, []).filter((d) => typeof d === 'string' && d);
const dirOf = (parent) => parent.trim().replace(/(.)\/+$/, '$1');

export default function CloneDialog({ close }) {
  const [url, setUrl] = useState('');
  const [recentParents, setRecentParents] = useState(loadParents);
  const [parent, setParent] = useState(() => recentParents[0] ?? '');
  const [parentMenu, setParentMenu] = useState(null);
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
  // 'url', or the host whose repositories are listed.
  const [source, setSource] = useState('url');
  // Per host: { repos } or { error }.
  const [lists, setLists] = useState({});
  const [protocol, setProtocol] = useState('https');
  const [picked, setPicked] = useState(null);
  const host = HOSTS.find((h) => h.id === source) ?? null;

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

  const showHost = (id) => {
    setSource(id);
    if (id === 'url' || lists[id]) return;
    api.hostingRepos(id).then(
      (repos) => setLists((all) => ({ ...all, [id]: { repos } })),
      (e) => setLists((all) => ({ ...all, [id]: { error: e.message } })),
    );
  };
  const urlOf = (r, p) => (p === 'ssh' && r.ssh) || r.https;
  const pick = (r) => {
    setPicked(r.slug);
    onUrl(urlOf(r, protocol));
  };
  const switchProtocol = (p) => {
    setProtocol(p);
    const r = lists[source]?.repos?.find((x) => x.slug === picked);
    if (r) onUrl(urlOf(r, p));
  };

  const sinceError = shallow && limitBy === 'since' ? dateError(since) : '';
  const submit = (e) => {
    e.preventDefault();
    const dir = dirOf(parent);
    if (!url.trim() || !dir || !name.trim() || sinceError) return;
    save(RECENT_PARENTS, [dir, ...recentParents.filter((d) => d !== dir)].slice(0, MAX_PARENTS));
    close({
      url: url.trim(),
      dest: `${dir.replace(/\/+$/, '')}/${name.trim()}`,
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
      <div className="seg clone-source">
        <button type="button" className={!host ? 'on' : ''} onClick={() => showHost('url')}>
          URL
        </button>
        {HOSTS.map((h) => (
          <button
            key={h.id}
            type="button"
            className={source === h.id ? 'on' : ''}
            title={h.name}
            onClick={() => showHost(h.id)}
            data-test={`clone-from-${h.id}`}
          >
            <Icon name={h.icon} size={12} /> {h.label}
          </button>
        ))}
      </div>
      {host && (
        <HostedRepos
          key={host.id}
          host={host}
          list={lists[host.id]}
          protocol={protocol}
          setProtocol={switchProtocol}
          picked={picked}
          pick={pick}
        />
      )}
      <label className="field">
        <span>Repository URL</span>
        <input
          autoFocus
          spellCheck={false}
          value={url}
          onChange={(e) => {
            setPicked(null);
            onUrl(e.target.value);
          }}
          placeholder="https://github.com/you/private-repo.git or git@github.com:you/repo.git"
        />
      </label>
      <label className="field">
        <span>Clone into</span>
        <div className="input-row">
          <input spellCheck={false} value={parent} onChange={(e) => setParent(e.target.value)} />
          <button
            type="button"
            title="Recent folders"
            aria-label="Recent folders"
            disabled={!recentParents.length}
            onClick={(e) => {
              const r = e.currentTarget.parentElement.getBoundingClientRect();
              setParentMenu({ x: r.left, y: r.bottom + 4 });
            }}
            data-test="clone-recent-parents"
          >
            <Icon name="caret" size={13} />
          </button>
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
                <span className="muted small">Leaves out commits made before this date.</span>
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
      {parentMenu && (
        <ContextMenu
          {...parentMenu}
          items={[
            ...recentParents.map((d) => ({ label: d, onClick: () => setParent(d) })),
            '-',
            {
              label: 'Clear recent folders',
              onClick: () => {
                save(RECENT_PARENTS, []);
                setRecentParents([]);
              },
            },
          ]}
          onClose={() => setParentMenu(null)}
        />
      )}
    </form>
  );
}
