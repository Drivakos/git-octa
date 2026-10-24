import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Row, box } from './shared.jsx';

// Preferences: the Editor page.

// Installed font families, each marked monospace. fontconfig answers on
// Linux; elsewhere Chromium lists the fonts and a quick measurement tells
// fixed-width ones apart.
async function loadFonts() {
  const listed = await api.systemFonts().catch(() => null);
  if (listed) return listed;
  try {
    const all = [...new Set((await window.queryLocalFonts()).map((f) => f.family))];
    const ctx = document.createElement('canvas').getContext('2d');
    const width = (family, text) => {
      ctx.font = `20px "${family}", serif`;
      return ctx.measureText(text).width;
    };
    return {
      fonts: all.sort().map((family) => ({ family, mono: width(family, 'iiiiii') === width(family, 'WWWWWW') })),
      monospace: null,
    };
  } catch {
    return { fonts: [], monospace: null };
  }
}

export function Editor({ ui }) {
  const set = (patch) => ui.setEditor((e) => ({ ...e, ...patch }));
  const [fonts, setFonts] = useState(null);
  const [monoOnly, setMonoOnly] = useState(true);
  useEffect(() => {
    loadFonts().then(setFonts);
  }, []);
  const current = ui.editor.fontFamily ?? '';
  const shown = (fonts?.fonts ?? []).filter((f) => !monoOnly || f.mono || f.family === current);
  return (
    <>
      <Row label="Font">
        <select
          value={current}
          onChange={(e) => set({ fontFamily: e.target.value })}
          data-test="editor-font"
          style={{ fontFamily: current ? `"${current}", var(--mono)` : 'var(--mono)' }}
        >
          <option value="">{fonts?.monospace ?? 'Monospace'} (Default)</option>
          {current && !shown.some((f) => f.family === current) && <option value={current}>{current}</option>}
          {shown.map((f) => (
            <option key={f.family} value={f.family} style={{ fontFamily: `"${f.family}"` }}>
              {f.family}
            </option>
          ))}
        </select>
        <label className="check small">
          <input
            type="checkbox"
            checked={monoOnly}
            onChange={(e) => setMonoOnly(e.target.checked)}
            data-test="mono-only"
          />{' '}
          Monospace fonts only
        </label>
      </Row>
      <Row label="Font Size">
        <input
          type="number"
          min="9"
          max="24"
          value={ui.editor.fontSize}
          onChange={(e) => set({ fontSize: Math.max(9, Math.min(24, Number(e.target.value) || 12)) })}
          data-test="editor-font-size"
        />
      </Row>
      <Row label="Tab Size">
        <input
          type="number"
          min="1"
          max="8"
          value={ui.editor.tabSize}
          onChange={(e) => set({ tabSize: Math.max(1, Math.min(8, Number(e.target.value) || 4)) })}
        />
      </Row>
      <Row
        label="Line Endings"
        help="Used when saving a file from the conflict editor. Auto keeps the file's own line endings."
      >
        <select value={ui.editor.eol ?? 'auto'} onChange={(e) => set({ eol: e.target.value })} data-test="editor-eol">
          <option value="auto">Auto</option>
          <option value="lf">LF</option>
          <option value="crlf">CRLF</option>
        </select>
      </Row>
      <Row label="Syntax Highlighting" help="Colour code in diffs, File View and Blame by the file's language.">
        {box(ui.editor.syntaxHighlighting !== false, (v) => set({ syntaxHighlighting: v }), 'syntax-highlighting')}
      </Row>
      <Row label="Show Line Numbers">
        {box(ui.editor.lineNumbers !== false, (v) => set({ lineNumbers: v }), 'line-numbers')}
      </Row>
      <Row label="Word Wrap">{box(ui.diffWrap, ui.setDiffWrap, 'word-wrap')}</Row>
      <Row label="Default Diff View">
        <select value={ui.diffView} onChange={(e) => ui.setDiffView(e.target.value)}>
          <option value="hunk">Hunk view</option>
          <option value="inline">Inline view (whole file)</option>
          <option value="split">Split view</option>
        </select>
      </Row>
    </>
  );
}
