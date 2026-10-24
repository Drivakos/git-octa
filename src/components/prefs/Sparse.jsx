import { useEffect, useState } from 'react';
import { Shape } from '../Loading.jsx';
import { SkButton, SkCheck, SkField, textareaHeight } from './shared.jsx';

// Preferences: the Sparse page.

const PathsHelp = () => (
  <div className="pref-help">
    One path per line. Your working files hold just these paths; leave the list empty to get the top-level files only.
  </div>
);
const PATTERNS_LABEL = 'Use patterns instead of folders (files and globs like /*.md, .gitignore syntax)';

const SparseSkeleton = () => (
  <Shape className="pref-block" label="Loading the sparse checkout">
    <div className="pref-block-label">Paths to include</div>
    <SkField w="100%" h={textareaHeight(10)} />
    <PathsHelp />
    <SkCheck small>{PATTERNS_LABEL}</SkCheck>
    <div className="input-row">
      <SkButton w={157} />
      <SkButton w={160} />
      <SkButton w={164} />
    </div>
  </Shape>
);

// The Sparse checkout page.
export function Sparse({ sparse, act }) {
  const [paths, setPaths] = useState('');
  const [patterns, setPatterns] = useState(false);
  useEffect(() => {
    setPaths((sparse?.paths ?? []).join('\n'));
    setPatterns(sparse?.enabled ? !sparse.cone : false);
  }, [sparse?.enabled, sparse?.cone, (sparse?.paths ?? []).join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sparse) return <SparseSkeleton />;
  const list = () =>
    paths
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean);
  return (
    <>
      <div className="pref-block">
        <div className="pref-block-label">Paths to include</div>
        <textarea
          rows={10}
          value={paths}
          placeholder={'e.g.\nsrc/\ndocs/\nREADME.md'}
          spellCheck={false}
          onChange={(e) => setPaths(e.target.value)}
          data-test="sparse-paths"
        />
        <PathsHelp />
        <label className="check small">
          <input type="checkbox" checked={patterns} onChange={(e) => setPatterns(e.target.checked)} /> {PATTERNS_LABEL}
        </label>
        <div className="input-row">
          <button className="btn-outline" onClick={() => act.sparseSet(list(), !patterns)} data-test="sparse-enable">
            {sparse.enabled ? 'Update sparse checkout' : 'Enable sparse checkout'}
          </button>
          <button
            className="btn-outline"
            disabled={!sparse.enabled}
            onClick={act.sparseDisable}
            data-test="sparse-disable"
          >
            Disable sparse checkout
          </button>
          <button className="btn-outline" disabled={!sparse.enabled} onClick={act.sparseReapply}>
            Reapply sparse checkout
          </button>
        </div>
      </div>
    </>
  );
}
