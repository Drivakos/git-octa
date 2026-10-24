import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Bar, Shape, Spinner } from '../Loading.jsx';
import { Check, Row, SavedInput } from './shared.jsx';

// Preferences: the AI page.

// One-click custom instructions, offered under each AI feature.
const SNIPPETS = {
  global: [
    ['Answer in <language>', 'Write every answer in <language>.'],
    ['Be brief', 'Keep it short; skip filler.'],
    ['Technical tone', 'Use a technical, professional tone suitable for a development team.'],
  ],
  commitMessage: [
    [
      'Conventional Commits style',
      'Use the Conventional Commits format: type(scope): description, with types feat, fix, docs, style, refactor, perf, test, build, ci, chore.',
    ],
    ['50 character limit', 'Keep the summary under 50 characters.'],
    ['No body', 'Write only the summary line, with no body.'],
    [
      'Mention the issue',
      'Include the issue number when the branch name has one, e.g. "fix: handle empty input (#123)".',
    ],
    ['Imperative mood', 'Write the summary in the imperative mood ("Add", "Fix", "Update").'],
  ],
  regroup: [
    ['Separate tests', 'Put test changes in their own commit.'],
    ['Fewer commits', 'Prefer fewer, larger commits; split only clearly unrelated changes.'],
    ['Conventional Commits style', 'Use the Conventional Commits format: type(scope): description.'],
  ],
  stashMessage: [
    ['Lead with the branch', 'Start with the branch name in brackets: "[branch] description".'],
    ['Action verbs', 'Start with a verb such as "Adding", "Fixing" or "Refactoring".'],
  ],
};

function Instructions({ label, help, feature, ai, save }) {
  const value = ai.instructions[feature] ?? '';
  const add = (text) => save({ instructions: { [feature]: value.trim() ? `${value.trim()}\n${text}` : text } });
  return (
    <Row label={label} help={help} wide>
      <SavedInput
        multiline
        rows={3}
        value={value}
        placeholder="Custom instructions (optional)"
        onSave={(v) => save({ instructions: { [feature]: v } })}
      />
      <div className="snippets">
        {SNIPPETS[feature].map(([name, text]) => (
          <button key={name} className="snippet" title={text} onClick={() => add(text)}>
            + {name}
          </button>
        ))}
      </div>
    </Row>
  );
}

// The AI page while the settings load: the same rows, with the values to come.
const field = <Bar w={300} h={34} style={{ borderRadius: 'var(--radius)' }} />;

const AiSettingsSkeleton = () => (
  <Shape label="Loading the AI settings">
    <div className="pref-intro">
      <div className="sk-flow">
        <Bar w="92%" h={10} />
      </div>
      <div className="sk-flow">
        <Bar w="40%" h={10} />
      </div>
    </div>
    <Row label="AI features">
      <div className="check sk-flow" style={{ minHeight: 34 }}>
        <Bar w={13} h={13} style={{ borderRadius: 3 }} />
        <Bar w={70} h={10} />
      </div>
      <div className="pref-help sk-flow">
        <Bar w={320} h={9} />
      </div>
    </Row>
    <Row label="Provider">{field}</Row>
    <Row label="URL">{field}</Row>
    <Row label="API Key">
      <div className="input-row">
        {field}
        <Bar w={48} h={34} />
      </div>
    </Row>
    <Row label="Model">{field}</Row>
  </Shape>
);

export function AiSettings({ toast }) {
  const [info, setInfo] = useState(null);
  const [keyInput, setKeyInput] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const [models, setModels] = useState([]);
  const [modelsState, setModelsState] = useState(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    api
      .settingsGet()
      .then(setInfo)
      .catch((e) => toast(e.message, 'error'));
  }, [toast]);

  // The model list comes from the provider itself, so it is fetched on
  // opening this page and again whenever the provider, its URL or its key
  // changes. Azure reads the one deployment out of the URL.
  const current = info?.ai.provider;
  const def = current ? info.providers[current] : null;
  const url = current ? info.ai.providers[current]?.baseUrl || def.baseUrl || '' : '';
  const keyed = current ? !!info.keys[current] : false;
  const canList = !!info?.ai.enabled && !!url && (keyed || def.optionalKey || current === 'azure');
  useEffect(() => {
    if (!canList) {
      setModels([]);
      setModelsState(null);
      return undefined;
    }
    let live = true;
    setModelsState('loading');
    api
      .aiModels(current)
      .then((list) => live && (setModels(list), setModelsState(list.length ? null : 'empty')))
      .catch((e) => live && (setModels([]), setModelsState(e.message)));
    return () => {
      live = false;
    };
  }, [canList, current, url, keyed, reload]);

  if (!info) return <AiSettingsSkeleton />;
  const { ai, providers, keys, keyStorage } = info;
  const id = ai.provider;
  const p = providers[id];
  const saved = ai.providers[id] ?? {};
  const save = async (patch) => {
    try {
      const next = await api.settingsUpdate({ ai: patch });
      // Only saving or removing a key changes which keys exist; a reply that
      // arrives after a key was saved must not undo it.
      setInfo((i) => ({ ...next, keys: i.keys }));
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const saveProvider = (patch) => save({ providers: { [id]: patch } });
  const saveKey = async (value) => {
    try {
      const k = await api.aiSetKey(id, value);
      setInfo((i) => ({ ...i, keys: k }));
      setKeyInput('');
      setResult(null);
      toast(value ? `${p.label} API key saved` : `${p.label} API key removed`, 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const r = await api.aiTest(id);
      setResult({ ok: true, text: r.message });
      if (r.models?.length) setModels(r.models);
    } catch (e) {
      setResult({ ok: false, text: e.message });
    } finally {
      setTesting(false);
    }
  };
  const modelHelp =
    modelsState === 'loading'
      ? `Loading the models ${p.label} offers…`
      : modelsState === 'empty'
        ? `${p.label} reported no models. Type the model ID instead.`
        : modelsState
          ? `Couldn't load the models: ${modelsState}`
          : canList
            ? `${models.length} model${models.length === 1 ? '' : 's'} from ${p.label}. Pick one or type its ID.`
            : `Add ${p.optionalKey ? 'the URL' : 'an API key'} above to see the models ${p.label} offers, or type the model ID.`;
  const hasKey = !!keys[id];
  return (
    <>
      <p className="pref-intro">
        Git Octa uses your own API key and sends requests straight to the provider you choose; nothing goes through a
        Git Octa server.
      </p>
      <Row label="AI features">
        <Check checked={ai.enabled} onChange={(v) => save({ enabled: v })}>
          Enable AI
        </Check>
        <div className="pref-help">
          {ai.enabled
            ? 'Commit message and stash message generation are available.'
            : 'AI features are turned off. You can turn them back on any time.'}
        </div>
      </Row>
      <Row label="Provider">
        <select
          value={id}
          onChange={(e) => {
            setResult(null);
            setModels([]);
            save({ provider: e.target.value });
          }}
          disabled={!ai.enabled}
        >
          {Object.entries(providers).map(([key, v]) => (
            <option key={key} value={key}>
              {v.label}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label={`${p.label} URL${p.baseUrl ? ' (optional)' : ''}`}
        help={p.urlHelp ?? 'Only change this for an alternative domain, e.g. EU data residency or a proxy.'}
      >
        <SavedInput
          value={saved.baseUrl ?? ''}
          placeholder={p.baseUrl || 'https://…'}
          spellCheck={false}
          disabled={!ai.enabled}
          onSave={(v) => saveProvider({ baseUrl: v.trim() })}
        />
      </Row>
      <Row
        label={p.optionalKey ? 'API Key (optional)' : 'API Key'}
        help={p.optionalKey ? 'Only needed if the server is behind an authenticating proxy.' : null}
        warn={
          !keyStorage.encrypted
            ? 'No system keyring was found, so keys are stored only obfuscated, not encrypted. Install gnome-keyring or KWallet for encrypted storage.'
            : null
        }
      >
        <div className="input-row">
          <input
            type="password"
            value={keyInput}
            // The saved key never reaches this page, so a saved one shows as dots.
            placeholder={hasKey ? '••••••••••••••••••••' : 'Paste your API key'}
            title={hasKey ? 'Saved. Enter a new key to replace it' : undefined}
            aria-label={hasKey ? 'API key (saved)' : 'API key'}
            data-test="ai-key"
            spellCheck={false}
            disabled={!ai.enabled}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && keyInput.trim() && saveKey(keyInput)}
          />
          <button className="btn-outline green" disabled={!keyInput.trim()} onClick={() => saveKey(keyInput)}>
            Save
          </button>
          {hasKey && (
            <button className="btn-outline red" onClick={() => saveKey('')}>
              Remove
            </button>
          )}
        </div>
        {p.keyUrl && (
          <div className="pref-help">
            <a href={p.keyUrl} target="_blank" rel="noreferrer">
              Generate an API key for {p.label} here.
            </a>
          </div>
        )}
      </Row>
      <Row label="Model" help={modelHelp}>
        <div className="input-row">
          <SavedInput
            value={saved.model ?? ''}
            placeholder={p.model || 'model id'}
            list="octa-ai-models"
            spellCheck={false}
            disabled={!ai.enabled}
            onSave={(v) => saveProvider({ model: v.trim() })}
          />
          {modelsState === 'loading' ? (
            <Spinner />
          ) : (
            <button
              className="btn-outline"
              disabled={!canList}
              title="Fetch the model list from the provider again"
              onClick={() => setReload((n) => n + 1)}
            >
              Refresh
            </button>
          )}
        </div>
        <datalist id="octa-ai-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Row>
      <Row label="">
        <button className="btn-outline green" disabled={!ai.enabled || testing} onClick={test}>
          {testing ? <Spinner /> : null} Test Connection
        </button>
        {result && <div className={result.ok ? 'ok-text pref-result' : 'error-text pref-result'}>{result.text}</div>}
      </Row>
      <Row
        label="Sending code"
        help={`Generating a message sends the diff, the branch name and recent commit messages to ${p.label}.`}
      >
        <Check checked={ai.consent} onChange={(v) => save({ consent: v })}>
          Allow sending code to the AI provider
        </Check>
      </Row>
      <h3 className="pref-sub">Custom instructions</h3>
      <Instructions
        label="All AI features"
        help="Apply to every AI feature, before the instructions below."
        feature="global"
        ai={ai}
        save={save}
      />
      <Instructions
        label="Commit messages"
        help="Help the AI write commit messages the way you like them."
        feature="commitMessage"
        ai={ai}
        save={save}
      />
      <Instructions label="Stash messages" feature="stashMessage" ai={ai} save={save} />
      <Instructions
        label="Regroup commits"
        help="How the AI should split changes into commits."
        feature="regroup"
        ai={ai}
        save={save}
      />
    </>
  );
}
