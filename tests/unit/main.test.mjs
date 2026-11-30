// Main-process modules that run without Electron, on the paths the app's own
// flows rarely take: providers' error shapes, a log or watcher that can't be
// written or started.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-octa-main-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const settings = require(APP + '/electron/settings.js');
const activity = require(APP + '/electron/activity.js');
const ai = require(APP + '/electron/ai.js');

describe('AI providers', () => {
  /** @type {{ url: string, init: any }[]} */
  let calls;
  /** @type {(url: string) => any} */
  let reply;
  const realRequest = activity.request;
  const res = (status, body, statusText = '') => ({
    ok: status < 400,
    status,
    statusText,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const use = (provider, saved = {}, key = 'k') => {
    settings.update({ ai: { enabled: true, consent: true, provider, providers: { [provider]: saved } } });
    fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify(key ? { [provider]: { plain: key } } : {}));
  };
  let dir;
  before(() => {
    dir = fs.mkdtempSync(path.join(tmp, 'ai-'));
    settings.useDir(dir);
    activity.request = async (url, init) => {
      calls.push({ url, init });
      return reply(url);
    };
  });
  after(() => (activity.request = realRequest));
  const reset = (fn) => {
    calls = [];
    reply = fn;
  };

  test('Azure: the deployment named in the URL is the only model, and requests carry api-key and api-version', async () => {
    use('azure', { baseUrl: 'https://res.openai.azure.com/openai/deployments/my%20dep', model: 'gpt' });
    reset(() => res(200, { choices: [{ message: { content: 'Keep the draft\n\nAnd its notes.' } }] }));
    assert.deepEqual(await ai.listModels('azure'), ['my dep']);
    assert.deepEqual(await ai.test('azure'), { message: 'Connection works.' });
    assert.equal(calls[0].url, 'https://res.openai.azure.com/openai/models?api-version=2025-03-01-preview');
    assert.equal(calls[0].init.headers['api-key'], 'k');
    assert.equal(calls[0].init.headers.Authorization, undefined);
    const out = await ai.stashMessage({ diff: 'diff --git a/x b/x\n+draft\n' });
    assert.deepEqual(out, { message: 'Keep the draft', truncated: false });
    assert.equal(
      calls[1].url,
      'https://res.openai.azure.com/openai/deployments/my%20dep/chat/completions?api-version=2025-03-01-preview',
    );
    use('azure', { baseUrl: 'https://res.openai.azure.com/openai/models?api-version=1', model: 'gpt' });
    assert.deepEqual(await ai.listModels('azure'), []);
  });

  test('a stash message needs changes to describe', async () => {
    use('azure', { baseUrl: 'https://res.openai.azure.com/openai/deployments/d', model: 'gpt' });
    await assert.rejects(ai.stashMessage({ diff: '  \n' }), /There are no changes to describe/);
  });

  test("Anthropic's current models may fall back to another model, and a refusal says so", async () => {
    use('anthropic', { model: 'claude-opus-5-5' });
    reset(() => res(200, { stop_reason: 'refusal', stop_details: { category: 'cyber' } }));
    await assert.rejects(ai.stashMessage({ diff: '+x' }), /^Error: The model declined this request \(cyber\)\.$/);
    const sent = calls[0];
    assert.equal(sent.init.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
    assert.equal(JSON.parse(sent.init.body).fallbacks, 'default');
    reset(() => res(200, { stop_reason: 'refusal' }));
    await assert.rejects(ai.stashMessage({ diff: '+x' }), /^Error: The model declined this request\.$/);
    // An older model, or another URL, sends neither.
    use('anthropic', { model: 'claude-old', baseUrl: 'https://proxy.example.com/v1' });
    reset(() => res(200, { content: [{ type: 'text', text: '<subject>Old</subject>' }] }));
    assert.equal((await ai.stashMessage({ diff: '+x' })).message, 'Old');
    assert.equal(calls[0].init.headers['anthropic-beta'], undefined);
  });

  test("errors: the provider's message in each shape it sends, or why it couldn't be reached", async () => {
    use('openai', { model: 'gpt' });
    const fails = async (fn, pattern) => {
      reset(fn);
      await assert.rejects(ai.listModels('openai'), pattern);
    };
    await fails(() => res(400, [{ error: { message: 'Bad model' } }]), /^Error: 400 from api\.openai\.com: Bad model$/);
    await fails(() => res(429, { error: 'Slow down' }), /429 from api\.openai\.com: Slow down$/);
    await fails(() => res(403, { message: 'Forbidden here' }), /403 from api\.openai\.com: Forbidden here$/);
    await fails(() => res(502, '<html>Bad gateway</html>'), /502 from api\.openai\.com: <html>Bad gateway<\/html>$/);
    await fails(() => res(503, '', 'Service Unavailable'), /503 from api\.openai\.com: Service Unavailable$/);
    await fails(() => res(200, 'not json'), /Unexpected response from api\.openai\.com/);
    await fails(() => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    }, /Couldn't reach api\.openai\.com: the request timed out/);
    await fails(() => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    }, /Couldn't reach api\.openai\.com: ECONNREFUSED/);
    await fails(() => {
      throw new Error('socket hang up');
    }, /Couldn't reach api\.openai\.com: socket hang up/);
  });
});

test('settings: a saved key that can no longer be decrypted reads as no key', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'keys-'));
  settings.useDir(dir);
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ openai: { enc: 'AAAA' } }));
  assert.equal(settings.getKey('openai'), '');
});

test('activity: a request to something that is not a URL is logged as given and fails in fetch', async () => {
  await assert.rejects(activity.request('not a url'), TypeError);
  assert.ok(activity.list().some((e) => e.kind === 'request' && e.text === 'GET not a url'));
});

describe('agent log', () => {
  const agentLog = require(APP + '/electron/agent-log.js');

  test('a log that cannot be written never fails the call', () => {
    const file = path.join(tmp, 'not-a-folder');
    fs.writeFileSync(file, '');
    agentLog.record(file, {
      time: 1,
      agent: 'a',
      tool: 't',
      title: 'x',
      repo: '/r',
      read: true,
      ms: 1,
      error: null,
      commands: [],
    });
    assert.equal(fs.readFileSync(file, 'utf8'), '');
  });

  test('watch: a change to the log is reported; a folder that cannot be watched is not an error', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'log-'));
    let changed = 0;
    const stop = agentLog.watch(dir, () => changed++);
    try {
      fs.writeFileSync(path.join(dir, agentLog.NAME), '{}\n');
      const deadline = Date.now() + 5000;
      while (!changed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      assert.ok(changed, 'no change reported');
    } finally {
      stop();
    }
    const none = agentLog.watch(path.join(tmp, 'missing'), () => {});
    assert.equal(typeof none, 'function');
    none();
  });
});

test('avatars: GitHub noreply addresses map to the account, with or without its id', async () => {
  const avatars = require(APP + '/electron/avatars.js');
  assert.equal(
    await avatars.lookup(null, '123+Ada@users.noreply.github.com'),
    'https://avatars.githubusercontent.com/u/123?s=80',
  );
  assert.equal(
    await avatars.lookup(null, 'ada@users.noreply.github.com'),
    'https://avatars.githubusercontent.com/ada?s=80',
  );
});

test('watch: a folder that cannot be watched is skipped', () => {
  const watch = require(APP + '/electron/watch.js');
  const stop = watch.watchGitDir(path.join(tmp, 'no-such-repo', '.git'), () => {});
  stop();
});

test('reporting: before the app configures it, nothing is reported or asked about', async () => {
  const reporting = require(APP + '/electron/reporting.js');
  const saved = process.env.GITOCTA_REPORT_DSN;
  process.env.GITOCTA_REPORT_DSN = 'https://key@127.0.0.1:9/1';
  try {
    assert.equal(reporting.capture({ kind: 'main', message: 'Error at /Users/ada/x' }), null);
    const id = reporting.startManual();
    const p = await reporting.preview(id);
    assert.equal(p.manual, true);
    // Only the defaults the app replaces at start: report() queues and notifies no one.
    reporting.configure({ settings: () => ({ enabled: true, choose: true, fields: {} }) });
    reporting.report({ kind: 'main', message: 'TypeError: before configure' });
    assert.equal(reporting.takePending().length, 1);
  } finally {
    if (saved === undefined) delete process.env.GITOCTA_REPORT_DSN;
    else process.env.GITOCTA_REPORT_DSN = saved;
  }
});

// The page's bridge (electron/preload.js): every call goes to its channel with
// its arguments, and every subscription can be undone.
test('preload: each call is sent on its channel, each listener removed again', () => {
  const Module = require('node:module');
  const calls = [];
  const listeners = new Map();
  let exposed = null;
  const fake = {
    contextBridge: { exposeInMainWorld: (name, api) => (exposed = { name, api }) },
    ipcRenderer: {
      invoke: (...a) => (calls.push(['invoke', ...a]), Promise.resolve({ ok: true })),
      send: (...a) => calls.push(['send', ...a]),
      sendSync: (...a) => (calls.push(['sendSync', ...a]), null),
      on: (channel, fn) => listeners.set(channel, fn),
      removeListener: (channel, fn) => listeners.get(channel) === fn && listeners.delete(channel),
    },
    webFrame: {
      setZoomFactor: (z) => calls.push(['zoom', z]),
      getZoomFactor: () => 1,
      setZoomLevel: (z) => calls.push(['zoomLevel', z]),
      getZoomLevel: () => 0,
    },
  };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return request === 'electron' ? fake : load.call(this, request, ...rest);
  };
  try {
    delete require.cache[require.resolve(APP + '/electron/preload.js')];
    require(APP + '/electron/preload.js');
  } finally {
    Module._load = load;
  }
  assert.equal(exposed.name, 'octa');
  for (const [name, fn] of Object.entries(exposed.api)) {
    if (typeof fn !== 'function') continue;
    calls.length = 0;
    if (/^on[A-Z]/.test(name)) {
      const got = [];
      const off = fn((...a) => got.push(a));
      assert.equal(typeof off, 'function', name);
      const [channel, handler] = [...listeners].at(-1);
      handler({ sender: null }, 'x', 1);
      assert.deepEqual(got, [['x', 1]], name);
      off();
      assert.equal(listeners.has(channel), false, `${name} listener removed`);
    } else {
      fn('a', 'b', 'c');
      assert.ok(calls.length >= 1, `${name} did nothing`);
    }
  }
});
