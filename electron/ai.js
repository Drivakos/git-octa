// "Bring your own key" AI: the main process calls the provider directly (no
// CORS, the key never reaches the page), fills a prompt template with the
// diff and some repository context, and reads the answer from <subject> and
// <details> tags.
const activity = require('./activity');
const settings = require('./settings');

const ANTHROPIC_FALLBACK_MODELS = new Set([
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
]);
const AZURE_API_VERSION = '2025-03-01-preview';

// `limit` is the model's input window in tokens; the diff is cut to fit it.
// `model` is only the default used until the user picks one; the choices
// themselves always come from the provider's own /models list.
const PROVIDERS = {
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    model: 'gpt-5-mini',
    limit: 400000,
  },
  anthropic: {
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    model: 'claude-opus-5-5',
    limit: 1000000,
  },
  google: {
    label: 'Google Gemini',
    // Gemini's OpenAI-compatible endpoint.
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    model: 'gemini-2.5-flash',
    limit: 1048576,
  },
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    model: '',
    limit: 128000,
  },
  mistral: {
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    model: '',
    limit: 128000,
  },
  xai: {
    label: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai',
    model: '',
    limit: 256000,
  },
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    model: '',
    limit: 131072,
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    model: '',
    limit: 200000,
  },
  azure: {
    label: 'Azure OpenAI',
    // The deployment URL, e.g. https://NAME.openai.azure.com/openai/deployments/DEPLOYMENT
    baseUrl: '',
    keyUrl: null,
    model: '',
    limit: 200000,
    urlHelp: 'Your deployment URL, e.g. https://my-resource.openai.azure.com/openai/deployments/my-deployment',
  },
  ollama: {
    label: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    keyUrl: null,
    model: '',
    limit: 200000,
    optionalKey: true,
    urlHelp: "The URL of your Ollama server's OpenAI-compatible API (where /chat/completions is).",
  },
  custom: {
    label: 'Custom (OpenAI-compatible URL)',
    baseUrl: '',
    keyUrl: null,
    model: '',
    limit: 200000,
    optionalKey: true,
    urlHelp:
      'The full URL of an OpenAI-compatible API (where /chat/completions is), e.g. LM Studio, vLLM or Together AI.',
  },
};

// Writing prompts. Each gets the diff and some repository context in
// {{name}} placeholders and asks for the answer between tags.
const TEMPLATES = {
  commitMessage: `Write a git commit message for the change below.

<diff>
{{diff}}
</diff>

<branch>
{{branch}}
</branch>

<recent_repository_messages>
{{repoMessages}}
</recent_repository_messages>

<recent_messages_by_this_author>
{{authorMessages}}
</recent_messages_by_this_author>

How to write it:
- Work out the single main purpose of the change from the diff and branch name. Describe what it achieves, not a file-by-file list. If the purpose isn't clear from the diff, describe the change accurately rather than inventing a reason.
- Follow the conventions in the recent messages (prefixes such as "feat:", capitalisation, tense, length, ticket references). Prefer the repository's conventions, then the author's. With no clear convention, use the imperative mood ("Fix", "Add"), at most 72 characters, no trailing period.
- Add details only when the subject leaves a reader asking why or how. Keep them to a few short lines about reasons and context. Mention an issue number if the branch name or diff shows one.
- Keep trivial changes (typos, version bumps, formatting) to a short subject.
- Only describe what the diff shows. Write for someone reading the history later: name a file or function only when the subject would be vague without it.
{{instructions}}
Answer with only the message, in this form:
<subject>one-line subject</subject>
<details>optional details, or nothing</details>`,

  regroup: `Reorganise the changes below into a clean series of git commits. They currently make up these commits:

<original_messages>
{{originalMessages}}
</original_messages>

<branch>
{{branch}}
</branch>

<recent_repository_messages>
{{repoMessages}}
</recent_repository_messages>

<recent_messages_by_this_author>
{{authorMessages}}
</recent_messages_by_this_author>

Each change has an id:
{{diff}}

How to do it:
- Group the changes by purpose: one commit per logical change (a feature, a fix, a refactor, tests, docs). Keep changes that only make sense together in the same commit. Don't split for the sake of it; one commit is fine when the changes form one change.
- Put every change id in exactly one commit.
- Order the commits so each builds on the ones before it, oldest first.
- Write each message following the conventions in the recent messages (prefixes, ticket references, tense, length); without a clear convention use the imperative mood, at most 72 characters, no trailing period. Add details only when the subject leaves a reader asking why. Keep ticket references from the original messages.
{{instructions}}
Answer with only the commits, oldest first, each in this form:
<commit>
<subject>one-line subject</subject>
<details>optional details, or nothing</details>
<changes>comma-separated change ids</changes>
</commit>`,

  stashMessage: `These uncommitted changes are about to be set aside with git stash. Label them so the author can find them again in a list of stashes.

<diff>
{{diff}}
</diff>

Say what the unfinished work is for, not how it was done, in at most 60 characters. Use the imperative mood ("Add retry to uploads"), no trailing period.
{{instructions}}
Answer with only the label, in this form:
<subject>the label</subject>`,
};

function providerConfig(id = settings.get().ai.provider) {
  const def = PROVIDERS[id];
  if (!def) throw new Error(`Unknown AI provider: ${id}`);
  const saved = settings.get().ai.providers[id] ?? {};
  const baseUrl = (saved.baseUrl || def.baseUrl || '').replace(/\/+$/, '');
  return { id, def, baseUrl, model: saved.model || def.model, key: settings.getKey(id) };
}

const join = (base, p) => `${base.replace(/\/+$/, '')}/${p.replace(/^\/+/, '')}`;

function withApiVersion(url) {
  const u = new URL(url);
  if (!u.searchParams.has('api-version')) u.searchParams.set('api-version', AZURE_API_VERSION);
  return u.toString();
}

function headers(cfg) {
  const h = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (cfg.id === 'anthropic') {
    h['x-api-key'] = cfg.key;
    h['anthropic-version'] = '2023-06-01';
  } else if (cfg.id === 'azure') {
    h['api-key'] = cfg.key;
  } else if (cfg.key) {
    h.Authorization = `Bearer ${cfg.key}`;
  }
  return h;
}

function check(cfg) {
  if (!cfg.baseUrl) throw new Error(`Set the ${cfg.def.label} URL in Preferences > AI first.`);
  if (!cfg.key && !cfg.def.optionalKey)
    throw new Error(`No API key set for ${cfg.def.label}. Add one in Preferences > AI.`);
}

// Providers report errors as JSON ({ error: { message } } or { error: "..." }).
async function request(url, init) {
  let res;
  try {
    res = await activity.request(url, { ...init, signal: AbortSignal.timeout(init.timeout ?? 120000) });
  } catch (e) {
    const reason = e.name === 'TimeoutError' ? 'the request timed out' : e.cause?.code || e.message;
    throw new Error(`Couldn't reach ${new URL(url).host}: ${reason}`, { cause: e });
  }
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const err = Array.isArray(body) ? body[0] : body;
    const message =
      typeof err?.error === 'string'
        ? err.error
        : err?.error?.message || err?.message || text.slice(0, 300) || res.statusText;
    throw new Error(`${res.status} from ${new URL(url).host}: ${message}`);
  }
  if (body === null) throw new Error(`Unexpected response from ${new URL(url).host}`);
  return body;
}

async function complete(cfg, prompt) {
  check(cfg);
  if (!cfg.model) throw new Error(`Choose a ${cfg.def.label} model in Preferences > AI first.`);
  if (cfg.id === 'anthropic') {
    const h = headers(cfg);
    const body = { model: cfg.model, max_tokens: 16000, messages: [{ role: 'user', content: prompt }] };
    // If a current model declines, let the API retry on a suitable fallback model.
    if (ANTHROPIC_FALLBACK_MODELS.has(cfg.model) && cfg.baseUrl === PROVIDERS.anthropic.baseUrl) {
      h['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      body.fallbacks = 'default';
    }
    const r = await request(join(cfg.baseUrl, '/messages'), { method: 'POST', headers: h, body: JSON.stringify(body) });
    if (r.stop_reason === 'refusal')
      throw new Error(
        `The model declined this request${r.stop_details?.category ? ` (${r.stop_details.category})` : ''}.`,
      );
    return (r.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');
  }
  const url = join(cfg.baseUrl, '/chat/completions');
  const r = await request(cfg.id === 'azure' ? withApiVersion(url) : url, {
    method: 'POST',
    headers: headers(cfg),
    body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: prompt }] }),
  });
  const content = r.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('The provider returned no message');
  return content;
}

// Models the provider offers. OpenAI-style APIs list them at /models; Azure
// serves exactly one deployment, named in the URL.
async function listModels(id) {
  const cfg = providerConfig(id);
  if (cfg.id === 'azure') {
    const m = /\/deployments\/([^/?]+)/.exec(cfg.baseUrl);
    return m ? [decodeURIComponent(m[1])] : [];
  }
  check(cfg);
  const r = await request(join(cfg.baseUrl, '/models'), { method: 'GET', headers: headers(cfg), timeout: 20000 });
  const ids = (r.data ?? r.models ?? [])
    .map((m) => String(m.id ?? m.name ?? '').replace(/^models\//, ''))
    .filter(Boolean);
  return [...new Set(ids)].sort();
}

// Test Connection: one cheap authenticated request.
async function test(id) {
  const cfg = providerConfig(id);
  check(cfg);
  if (cfg.id === 'azure') {
    const u = new URL(cfg.baseUrl);
    await request(withApiVersion(`${u.origin}/openai/models`), {
      method: 'GET',
      headers: headers(cfg),
      timeout: 20000,
    });
    return { message: 'Connection works.' };
  }
  const models = await listModels(id);
  return {
    message: cfg.def.optionalKey
      ? `Connected: ${models.length} model${models.length === 1 ? '' : 's'} available.`
      : 'API key is valid.',
    models,
  };
}

function instructions(feature) {
  const { global, [feature]: own } = settings.get().ai.instructions;
  const text = [global, own]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)
    .join('\n');
  return text ? `\nAlso follow these instructions from the user:\n${text}\n` : '';
}

// Fills {{name}} placeholders; the diff is cut so the prompt fits the model,
// at roughly 3 characters per token.
function fill(template, values, limitTokens) {
  const other =
    template.length +
    Object.entries(values)
      .filter(([k]) => k !== 'diff')
      .reduce((n, [, v]) => n + String(v).length, 0);
  const budget = Math.max(4000, Math.floor(limitTokens * 3) - other);
  let { diff } = values;
  let truncated = false;
  if (diff.length > budget) {
    diff = `${diff.slice(0, budget)}\n[… diff truncated: ${diff.length - budget} more characters]`;
    truncated = true;
  }
  const all = { ...values, diff };
  return { prompt: template.replace(/\{\{(\w+)\}\}/g, (_, k) => String(all[k] ?? '')), truncated };
}

const tag = (text, name) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(text);
  return m ? m[1].trim() : null;
};

function parse(text) {
  const summary = tag(text, 'subject');
  const body = tag(text, 'details');
  if (summary !== null || body !== null) return { summary: summary ?? '', body: body ?? '' };
  // No tags: first line is the summary, the rest the body.
  const [first = '', ...rest] = text.trim().split('\n');
  return { summary: first.trim(), body: rest.join('\n').trim() };
}

function requireEnabled() {
  const { ai } = settings.get();
  if (!ai.enabled) throw new Error('AI features are turned off. Turn them on in Preferences > AI.');
  if (!ai.consent) throw new Error('consent-required');
  return providerConfig(ai.provider);
}

async function commitMessage(context) {
  const cfg = requireEnabled();
  if (!context.diff.trim()) throw new Error('There are no staged changes to describe. Stage some changes first.');
  const { prompt, truncated } = fill(
    TEMPLATES.commitMessage,
    {
      diff: context.diff,
      branch: context.branch || '(detached HEAD)',
      repoMessages: context.repoMessages.join('\n---\n'),
      authorMessages: context.authorMessages.join('\n---\n'),
      instructions: instructions('commitMessage'),
    },
    cfg.def.limit,
  );
  return { ...parse(await complete(cfg, prompt)), truncated, provider: cfg.def.label, model: cfg.model };
}

async function stashMessage(context) {
  const cfg = requireEnabled();
  if (!context.diff.trim()) throw new Error('There are no changes to describe.');
  const { prompt, truncated } = fill(
    TEMPLATES.stashMessage,
    { diff: context.diff, instructions: instructions('stashMessage') },
    cfg.def.limit,
  );
  return { message: parse(await complete(cfg, prompt)).summary, truncated };
}

// The AI's grouping of `units` into commits. Every unit ends up in exactly
// one commit: unknown or repeated ids are dropped, and units it left out go
// into the last commit (`leftOver` says how many).
function parseRegroup(text, units) {
  const known = new Set(units.map((u) => u.id));
  const seen = new Set();
  const commits = [];
  for (const m of text.matchAll(/<commit>([\s\S]*?)<\/commit>/gi)) {
    const ids = (tag(m[1], 'changes') ?? '')
      .split(/[^\d]+/)
      .filter(Boolean)
      .map(Number)
      .filter((id) => known.has(id) && !seen.has(id));
    ids.forEach((id) => seen.add(id));
    const summary = tag(m[1], 'subject') ?? '';
    if (ids.length) commits.push({ summary, body: tag(m[1], 'details') ?? '', units: ids });
  }
  if (!commits.length) throw new Error("The AI's answer had no commits in it. Try again.");
  const missing = units.map((u) => u.id).filter((id) => !seen.has(id));
  commits[commits.length - 1].units.push(...missing);
  return { commits, leftOver: missing.length };
}

async function regroup(context) {
  const cfg = requireEnabled();
  const changes = context.units
    .map((u) => `<change id="${u.id}" file="${u.file}">\n${u.text.trimEnd()}\n</change>`)
    .join('\n');
  const { prompt, truncated } = fill(
    TEMPLATES.regroup,
    {
      diff: changes,
      originalMessages: context.messages.join('\n---\n'),
      branch: context.branch || '(detached HEAD)',
      repoMessages: context.repoMessages.join('\n---\n'),
      authorMessages: context.authorMessages.join('\n---\n'),
      instructions: instructions('regroup'),
    },
    cfg.def.limit,
  );
  if (truncated) throw new Error('These commits are too large for the model to regroup. Select fewer commits.');
  return { ...parseRegroup(await complete(cfg, prompt), context.units), provider: cfg.def.label, model: cfg.model };
}

// What the settings page needs: provider metadata, saved values, which keys exist.
function describe() {
  const s = settings.get();
  return {
    ai: s.ai,
    keys: settings.keyStatus(),
    keyStorage: settings.keyStorage(),
    providers: Object.fromEntries(
      Object.entries(PROVIDERS).map(([id, p]) => [
        id,
        {
          label: p.label,
          baseUrl: p.baseUrl,
          keyUrl: p.keyUrl,
          model: p.model,
          optionalKey: !!p.optionalKey,
          urlHelp: p.urlHelp ?? null,
        },
      ]),
    ),
  };
}

module.exports = {
  PROVIDERS,
  describe,
  test,
  listModels,
  commitMessage,
  stashMessage,
  regroup,
  fill,
  parse,
  parseRegroup,
};
