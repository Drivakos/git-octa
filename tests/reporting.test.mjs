// Error reports (electron/reporting.js): what is scrubbed, what is reported,
// and that nothing is sent while reports are off.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const reporting = require(APP + '/electron/reporting.js');

const HOME = '/Users/ada';
const REPO = '/Users/ada/work/secret-project';
let settings;
let requests;
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-report-'));

beforeEach(() => {
  process.env.GITOCTA_REPORT_DSN = 'https://publickey@o1.ingest.example.com/42';
  settings = { enabled: false, choose: true, fields: { git: true, stack: true, settings: true, activity: false } };
  requests = [];
  reporting.reset();
  reporting.configure({
    version: '1.2.3',
    platform: 'darwin',
    osVersion: '15.1',
    arch: 'arm64',
    home: HOME,
    appPath: '/Applications/Git Octa.app/Contents/Resources/app.asar',
    logDir,
    settings: () => settings,
    repos: () => [REPO],
    details: async () => ({
      git: 'The git bundled with Git Octa, version 2.47.1',
      gitContext: { executable: 'bundled', version: '2.47.1' },
      settings: { autoPrune: true, credentialHelpers: ['osxkeychain'] },
    }),
    request: async (url, init) => {
      requests.push({ url, init });
      return { ok: true, status: 200 };
    },
  });
});

const fetchError = () =>
  Object.assign(
    new Error(
      `fatal: unable to access 'https://ada:ghp_secret@github.com/ada/secret-project.git/': SSL certificate problem: unable to get local issuer certificate`,
    ),
    { network: true },
  );

describe('scrub', () => {
  test('URLs keep only their host, without credentials', () => {
    const s = reporting.scrub("fatal: unable to access 'https://ada:ghp_secret@github.com/ada/secret-project.git/'");
    assert.equal(s, "fatal: unable to access 'https://github.com/…'");
  });

  test('scp-style remotes, repositories, the home folder and emails', () => {
    assert.equal(reporting.scrub('git@github.com:ada/secret-project.git'), 'github.com:…');
    assert.equal(
      reporting.scrub(`fatal: not a git repository: ${REPO}/sub`),
      'fatal: not a git repository: <repo>/sub',
    );
    assert.equal(reporting.scrub(`${HOME}/.ssh/id_ed25519`), '~/.ssh/id_ed25519');
    assert.equal(reporting.scrub('Author: ada@example.com'), 'Author: <email>');
  });

  test('ref names in push and fetch results', () => {
    const s = reporting.scrub(
      " ! [rejected]        feature/launch -> feature/launch (fetch first)\n   1a2b3c4..5d6e7f8  main       -> origin/main\nfatal: couldn't find remote ref feature/x",
    );
    assert.doesNotMatch(s, /feature|main/);
    assert.match(s, /\[rejected\]\s+<ref> -> <ref>/);
  });

  test("the app's own page URLs stay whole in stack traces", () => {
    const [frame] = reporting.frames('Error: x\n    at boom (app://git-octa/assets/index-abc.js:1:234)');
    assert.equal(frame.filename, 'app://git-octa/assets/index-abc.js');
    assert.equal(frame.function, 'boom');
  });
});

describe('what is reported', () => {
  test('nothing while Report errors is off, but the error is logged', async () => {
    assert.equal(reporting.fromRequest('fetchRemote', fetchError()), null);
    await reporting.flushLog();
    const log = fs.readFileSync(path.join(logDir, 'errors.log'), 'utf8');
    assert.match(log, /git fetchRemote: fatal: unable to access 'https:\/\/github\.com\/…'/);
    assert.doesNotMatch(log, /secret|ghp_/);
    await assert.rejects(reporting.send(reporting.capture({ kind: 'git', message: 'x' })?.id ?? 'none'));
    assert.equal(requests.length, 0);
  });

  test('a network failure or a bug, never a local git error or a cancelled one', () => {
    settings.enabled = true;
    assert.deepEqual(Object.keys(reporting.fromRequest('fetch', fetchError())), ['id', 'ask']);
    assert.ok(reporting.fromRequest('stage', new TypeError("Cannot read properties of undefined (reading 'x')")));
    assert.equal(reporting.fromRequest('commit', new Error('nothing to commit, working tree clean')), null);
    assert.equal(
      reporting.fromRequest('fetch', Object.assign(new Error('Cancelled'), { cancelled: true, network: true })),
      null,
    );
  });

  test('the same problem is offered once', () => {
    settings.enabled = true;
    assert.ok(reporting.fromRequest('fetch', fetchError()));
    assert.equal(reporting.fromRequest('fetch', fetchError()), null);
  });

  test('ask: true while Choose what to send is on, false when it is off', () => {
    settings.enabled = true;
    assert.equal(reporting.capture({ kind: 'git', op: 'push', message: 'a' }).ask, true);
    settings.choose = false;
    assert.equal(reporting.capture({ kind: 'git', op: 'push', message: 'b' }).ask, false);
  });

  test('nothing when this build has no DSN', () => {
    process.env.GITOCTA_REPORT_DSN = '';
    settings.enabled = true;
    assert.equal(reporting.available(), false);
    assert.equal(reporting.fromRequest('fetch', fetchError()), null);
  });
});

describe('the report', () => {
  test('the preview lists required and optional fields, ticked as in Preferences', async () => {
    settings.enabled = true;
    const { id } = reporting.fromRequest('fetchRemote', fetchError());
    const p = await reporting.preview(id);
    assert.deepEqual(
      p.fields.map((f) => [f.key, f.required]),
      [
        ['error', true],
        ['app', true],
        ['git', false],
        ['settings', false],
      ],
    );
    assert.deepEqual(p.chosen, ['git', 'settings']);
    assert.match(p.fields[0].value, /^fetchRemote: fatal: unable to access 'https:\/\/github\.com\/…'/);
  });

  test('the event holds only the ticked fields; send posts exactly it', async () => {
    settings.enabled = true;
    const { id } = reporting.fromRequest('fetchRemote', fetchError());
    const shown = await reporting.event(id, [], { comment: 'Fails every morning', email: 'me@example.org' });
    assert.equal(shown.contexts.git, undefined);
    assert.equal(shown.extra.settings, undefined);
    assert.equal(shown.extra.comment, 'Fails every morning');
    assert.deepEqual(shown.user, { email: 'me@example.org' });
    assert.equal(shown.exception.values[0].type, 'GitNetworkError');
    assert.deepEqual(shown.tags, { kind: 'git', operation: 'fetchRemote', os: 'macOS', arch: 'arm64' });

    const r = await reporting.send(id, [], { comment: 'Fails every morning', email: 'me@example.org' });
    assert.equal(r.reportId, shown.event_id.slice(0, 8));
    assert.equal(requests.length, 1);
    const { url, init } = requests[0];
    assert.equal(url, 'https://o1.ingest.example.com/api/42/envelope/');
    assert.match(init.headers['X-Sentry-Auth'], /sentry_key=publickey/);
    const [head, item, body] = init.body.split('\n');
    assert.equal(JSON.parse(head).event_id, shown.event_id);
    assert.equal(JSON.parse(item).type, 'event');
    assert.deepEqual(JSON.parse(body), shown);
    assert.doesNotMatch(init.body, /secret|ghp_|ada\//);
  });

  test('a report the user writes goes even while Report errors is off', async () => {
    reporting.capture({ kind: 'git', op: 'fetch', message: 'fatal: early EOF' });
    const id = reporting.startManual();
    const p = await reporting.preview(id);
    assert.equal(p.manual, true);
    assert.ok(p.chosen.includes('errors'));
    const e = await reporting.event(id, p.chosen, { comment: 'Fetch hangs' });
    assert.deepEqual(e.message, { formatted: 'Fetch hangs' });
    assert.deepEqual(e.extra.recent_errors, ['fetch: fatal: early EOF']);
    await reporting.send(id, p.chosen, { comment: 'Fetch hangs' });
    assert.equal(requests.length, 1);
  });

  test('a DSN with a path keeps it before /api/', () => {
    assert.deepEqual(reporting.parseDsn('https://k@sentry.example.com/errors/7'), {
      key: 'k',
      url: 'https://sentry.example.com/errors/api/7/envelope/',
    });
    assert.equal(reporting.parseDsn('not a dsn'), null);
  });
});

describe('errors no page request waits on', () => {
  test('sent at once while Choose what to send is off, otherwise queued to ask about', async () => {
    let notified = 0;
    reporting.configure({ notify: () => notified++ });
    settings = { ...settings, enabled: true, choose: false };
    reporting.report({ kind: 'main', message: 'TypeError: x is undefined', stack: 'at f (/Users/ada/x.js:1:1)' });
    await new Promise((r) => setImmediate(r));
    assert.equal(requests.length, 1);
    assert.equal(notified, 0);
    settings = { ...settings, choose: true };
    reporting.report({ kind: 'crash', message: 'The window stopped working (killed)' });
    assert.equal(notified, 1);
    assert.deepEqual(
      reporting.takePending().map((p) => p.message),
      ['The window stopped working (killed)'],
    );
    assert.deepEqual(reporting.takePending(), []);
    // Off: nothing to send or ask.
    settings = { ...settings, enabled: false };
    reporting.report({ kind: 'main', message: 'RangeError: y' });
    assert.equal(notified, 1);
  });

  test('the recent commands name the git command, even with only options', async () => {
    const activity = require(APP + '/electron/activity.js');
    activity.add({ kind: 'git', text: 'git --version' });
    activity.add({ kind: 'git', text: 'git -c core.quotepath=off status --porcelain' });
    settings = { ...settings, enabled: true, fields: { activity: true } };
    const { id } = reporting.fromRequest('fetchRemote', fetchError());
    const field = (await reporting.preview(id)).fields.find((f) => f.key === 'activity');
    assert.match(field.value, /^git: running$/m);
    assert.match(field.value, /^git status: running$/m);
  });
});
