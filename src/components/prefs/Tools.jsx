import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { keyLabel } from '../../keys.js';
import { Shape } from '../Loading.jsx';
import { Row, SavedInput, SkField, SkLine } from './shared.jsx';

// Preferences: the Tools page.

// The page while the installed tools are looked up.
const ToolsSkeleton = () => (
  <Shape label="Looking for installed tools">
    <h3 className="pref-sub">Merge Tool</h3>
    <Row label="External Merge Tool" help={<SkLine w={290} />}>
      <SkField />
    </Row>
    <h3 className="pref-sub">Diff Tool</h3>
    <Row label="External Diff Tool" help={keyLabel("Opens a file's changes from its context menu or with Ctrl+D.")}>
      <SkField />
    </Row>
    <h3 className="pref-sub">Editor</h3>
    <Row label="External Editor" help={<SkLine w={240} />}>
      <SkField />
    </Row>
    <h3 className="pref-sub">Terminal</h3>
    <Row label="External Terminal" help={<SkLine w={240} />}>
      <SkField />
    </Row>
  </Shape>
);

// External Tools: a dropdown per tool, built from what is
// installed (git's own list for merge and diff tools), plus a custom command.
export function Tools({ toast }) {
  const [tools, setTools] = useState(null);
  const [found, setFound] = useState(null);
  useEffect(() => {
    api
      .settingsGet()
      .then((s) => setTools(s.tools))
      .catch(() => setTools({}));
    api
      .detectTools()
      .then(setFound)
      .catch(() => setFound({ mergeTools: [], diffTools: [], editors: [], terminals: [] }));
  }, []);
  if (!tools || !found) return <ToolsSkeleton />;
  const save = (patch) =>
    api
      .settingsUpdate({ tools: patch })
      .then((s) => {
        setTools(s.tools);
        toast('Saved', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  const pickEditor = (id) => {
    const e = found.editors.find((x) => x.id === id);
    if (e) save({ editorId: id, editor: e.file, editorRepo: e.repo });
    else save({ editorId: id, ...(id === '' ? { editor: '', editorRepo: '' } : {}) });
  };
  const pickTerminal = (id) => {
    const t = found.terminals.find((x) => x.id === id);
    save({ terminalId: id, terminal: t ? t.command : id === 'custom' ? tools.terminal : '' });
  };
  // Settings written before the dropdowns existed count as custom commands.
  const editorId = tools.editorId || (tools.editor ? 'custom' : '');
  const terminalId = tools.terminalId || (tools.terminal ? 'custom' : '');
  const preset = found.editors.find((x) => x.id === editorId);
  const toolOptions = (list, current) => [
    ...list.map((t) => (
      <option key={t.id} value={t.id}>
        {t.label}
      </option>
    )),
    ...(current && !['', 'merge'].includes(current) && !list.some((t) => t.id === current)
      ? [
          <option key={current} value={current}>
            {current}
          </option>,
        ]
      : []),
  ];
  return (
    <>
      <h3 className="pref-sub">Merge Tool</h3>
      <Row
        label="External Merge Tool"
        help={
          found.mergeTools.length
            ? 'Opens conflicted files ("Open in external merge tool").'
            : 'git found no graphical merge tool on this machine (e.g. Meld, KDiff3, Beyond Compare).'
        }
      >
        <select
          value={tools.mergeTool ?? ''}
          onChange={(e) => save({ mergeTool: e.target.value })}
          data-test="merge-tool"
        >
          <option value="">From git config</option>
          {toolOptions(found.mergeTools, tools.mergeTool)}
        </select>
      </Row>
      <h3 className="pref-sub">Diff Tool</h3>
      <Row label="External Diff Tool" help={keyLabel("Opens a file's changes from its context menu or with Ctrl+D.")}>
        <select
          value={tools.diffTool ?? 'merge'}
          onChange={(e) => save({ diffTool: e.target.value })}
          data-test="diff-tool"
        >
          <option value="merge">&lt;Use Merge Tool&gt;</option>
          <option value="">From git config</option>
          {toolOptions(found.diffTools, tools.diffTool)}
        </select>
      </Row>
      <h3 className="pref-sub">Editor</h3>
      <Row label="External Editor" help={editorId ? null : 'Files open in the system default application.'}>
        <select value={editorId} onChange={(e) => pickEditor(e.target.value)} data-test="editor">
          <option value="">&lt;None&gt;</option>
          {found.editors.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
          <option value="custom">&lt;Custom&gt;</option>
        </select>
      </Row>
      {editorId === 'custom' && (
        <>
          <Row
            label="Open File Command"
            help={'%f is the file and %d the repository; with no %f the file is added at the end.'}
          >
            <SavedInput
              value={tools.editor}
              placeholder="e.g. code -g %f"
              spellCheck={false}
              onSave={(v) => save({ editor: v })}
              data-test="editor-file"
            />
          </Row>
          <Row label="Open Repo Command" help="%d is the repository folder.">
            <SavedInput
              value={tools.editorRepo}
              placeholder="e.g. code %d"
              spellCheck={false}
              onSave={(v) => save({ editorRepo: v })}
            />
          </Row>
        </>
      )}
      {preset && (
        <Row label="">
          <div className="pref-help mono-help">
            {preset.file}
            {preset.repo ? `  ·  ${preset.repo}` : ''}
          </div>
        </Row>
      )}
      <h3 className="pref-sub">Terminal</h3>
      <Row label="External Terminal" help={terminalId ? null : 'Uses $TERMINAL or the first terminal found.'}>
        <select value={terminalId} onChange={(e) => pickTerminal(e.target.value)} data-test="terminal">
          <option value="">Automatic</option>
          {found.terminals.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
          <option value="custom">&lt;Custom&gt;</option>
        </select>
      </Row>
      {terminalId === 'custom' && (
        <Row label="Terminal Command" help="%d is the repository folder.">
          <SavedInput
            value={tools.terminal}
            placeholder="e.g. kitty --directory %d"
            spellCheck={false}
            onSave={(v) => save({ terminal: v })}
          />
        </Row>
      )}
    </>
  );
}
