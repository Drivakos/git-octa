import { useState } from 'react';
import { Bar, Shape } from '../Loading.jsx';
import { SkButton, SkField, SkLine } from './shared.jsx';

// Preferences: the LFS page.

const PatternsIntro = () => (
  <p className="pref-intro">
    Files matching these patterns are stored with LFS (the filter=lfs lines in .gitattributes).
  </p>
);

const LfsSkeleton = () => (
  <Shape label="Loading LFS">
    <h3 className="pref-sub sk-flow">
      <Bar w={130} h={16} />
    </h3>
    <p className="pref-intro">
      <SkLine w={260} h={10} />
    </p>
    <h3 className="pref-sub">Tracked Patterns</h3>
    <PatternsIntro />
    <div className="lfs-patterns">
      <SkLine w={90} h={10} />
    </div>
    <div className="input-row lfs-add">
      <SkField h={32} grow />
      <SkButton w={52} h={32} />
    </div>
  </Shape>
);

// The LFS page.
export function Lfs({ lfs, act, repo }) {
  const [pattern, setPattern] = useState('');
  if (!lfs) return <LfsSkeleton />;
  const track = () => {
    if (pattern.trim()) {
      act.lfsTrack(pattern.trim());
      setPattern('');
    }
  };
  return (
    <>
      <h3 className="pref-sub">{lfs.initialized ? 'Git LFS' : 'Initialize LFS'}</h3>
      {!lfs.installed ? (
        <p className="pref-intro">
          git-lfs is not installed, so LFS files stay as small pointer files. Install it from{' '}
          <a href="https://git-lfs.com" target="_blank" rel="noreferrer">
            git-lfs.com
          </a>{' '}
          to use LFS here.
        </p>
      ) : lfs.initialized ? (
        <p className="pref-intro">
          LFS is initialized on {repo.name} ({lfs.version.split(' ')[0]}).
        </p>
      ) : (
        <>
          <p className="pref-intro">LFS has not been initialized on {repo.name}</p>
          <button className="btn-outline green" onClick={act.lfsInit} data-test="lfs-init">
            Set up LFS here
          </button>
        </>
      )}
      <h3 className="pref-sub">Tracked Patterns</h3>
      <PatternsIntro />
      <div className="lfs-patterns" data-test="lfs-patterns">
        {lfs.patterns.length ? (
          lfs.patterns.map((p) => (
            <div key={p} className="lfs-pattern">
              <span className="mono">{p}</span>
              <button className="btn-outline red" onClick={() => act.lfsUntrack(p)}>
                Untrack
              </button>
            </div>
          ))
        ) : (
          <span className="muted">No patterns yet.</span>
        )}
      </div>
      <div className="input-row lfs-add">
        <input
          value={pattern}
          placeholder="e.g. *.psd"
          spellCheck={false}
          onChange={(e) => setPattern(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && track()}
          data-test="lfs-pattern"
        />
        <button className="btn-outline" disabled={!pattern.trim()} onClick={track} data-test="lfs-track">
          Track
        </button>
        {lfs.installed && lfs.patterns.length > 0 && (
          <button className="btn-outline" onClick={act.lfsPull}>
            Pull LFS files
          </button>
        )}
      </div>
    </>
  );
}
