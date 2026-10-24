import { useEffect, useState } from 'react';

// Preferences: the Sparse page.

// The Sparse checkout page.
export function Sparse({ sparse, act }) {
  const [paths, setPaths] = useState('');
  const [patterns, setPatterns] = useState(false);
  useEffect(() => {
    setPaths((sparse?.paths ?? []).join('\n'));
    setPatterns(sparse?.enabled ? !sparse.cone : false);
  }, [sparse?.enabled, sparse?.cone, (sparse?.paths ?? []).join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sparse) return null;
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
        <div className="pref-help">
          One path per line. Your working files hold just these paths; leave the list empty to get the top-level files
          only.
        </div>
        <label className="check small">
          <input type="checkbox" checked={patterns} onChange={(e) => setPatterns(e.target.checked)} /> Use patterns
          instead of folders (files and globs like /*.md, .gitignore syntax)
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
