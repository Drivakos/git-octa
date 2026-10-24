import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { ENCODINGS } from '../../encodings.js';
import { Shape } from '../Loading.jsx';
import { Row, SkField } from './shared.jsx';

// Preferences: the Encoding page.

const HELP =
  'Default encoding when reading files in this repo: diffs, blame and file views. It can also be changed from the diff header.';

// The Encoding page.
export function Encoding({ repo, act }) {
  const [enc, setEnc] = useState(null);
  useEffect(() => {
    api
      .repoSettings(repo.path)
      .then((r) => setEnc(r.encoding || 'utf-8'))
      .catch(() => setEnc('utf-8'));
  }, [repo.path]);
  if (!enc)
    return (
      <Shape label="Loading the encoding">
        <Row label="Default encoding" help={HELP}>
          <SkField />
        </Row>
      </Shape>
    );
  const pick = async (v) => {
    setEnc(v);
    await act.setEncoding(v);
  };
  return (
    <Row label="Default encoding" help={HELP}>
      <select value={enc} onChange={(e) => pick(e.target.value)} data-test="repo-encoding">
        {ENCODINGS.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </Row>
  );
}
