// The MCP server (`git-octa mcp`): the protocol over stdio, the repository
// allowlist and every tool, against real repositories.
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const { userData } = require(APP + '/electron/mcp.js');

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test User',
  GIT_COMMITTER_NAME: 'Test User',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
// realpath: macOS's /var -> /private/var symlink would otherwise differ from the paths git reports.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'octa-mcp-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
const write = (dir, file, text) => fs.writeFileSync(path.join(dir, file), text);
const data = path.join(tmp, 'user-data');
const saveSettings = (repos) => {
  fs.mkdirSync(data, { recursive: true });
  // '': the git on PATH, as the setup above uses.
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ git: { executable: '' }, repos }));
};

function repo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  return sh(dir, 'rev-parse', '--show-toplevel');
}

// A client on one server process: send() returns the reply with its id.
function connect(cwd) {
  const child = spawn(process.execPath, [path.join(APP, 'electron', 'mcp.js')], {
    cwd,
    env: { ...env, GITOCTA_USER_DATA: data },
  });
  const waiting = new Map();
  const lines = [];
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    for (let nl = buf.indexOf('\n'); nl !== -1; nl = buf.indexOf('\n')) {
      const msg = JSON.parse(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      lines.push(msg);
      waiting.get(msg.id)?.(msg);
    }
  });
  let nextId = 1;
  const raw = (text) => child.stdin.write(`${text}\n`);
  const send = (method, params) => {
    const id = nextId++;
    raw(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return new Promise((resolve) => waiting.set(id, resolve));
  };
  // The tool's text, parsed when it is JSON; failures throw their text.
  const call = async (name, args = {}) => {
    const { result, error } = await send('tools/call', { name, arguments: args });
    if (error) throw new Error(`rpc ${error.code}: ${error.message}`);
    const text = result.content[0].text;
    if (result.isError) throw new Error(text);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  };
  const close = () =>
    new Promise((resolve) => {
      child.on('exit', resolve);
      child.stdin.end();
    });
  return { send, call, raw, lines, close };
}

describe('userData', () => {
  test('GITOCTA_USER_DATA first, then Electron’s folder per platform', () => {
    assert.equal(userData({ GITOCTA_USER_DATA: '/x' }, 'linux', '/home/me'), '/x');
    assert.equal(
      userData({}, 'darwin', '/Users/me'),
      path.join('/Users/me', 'Library', 'Application Support', 'Git Octa'),
    );
    assert.equal(userData({ APPDATA: 'C:\\AppData' }, 'win32', 'C:\\me'), path.join('C:\\AppData', 'Git Octa'));
    assert.equal(userData({}, 'linux', '/home/me'), path.join('/home/me', '.config', 'Git Octa'));
    assert.equal(userData({ XDG_CONFIG_HOME: '/cfg' }, 'linux', '/home/me'), path.join('/cfg', 'Git Octa'));
  });
});

describe('protocol', () => {
  let c;
  before(() => {
    saveSettings({});
    c = connect(tmp);
  });
  after(() => c.close());

  test('initialize keeps a known protocol version and offers the newest otherwise', async () => {
    const known = await c.send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    });
    assert.equal(known.result.protocolVersion, '2025-06-18');
    assert.deepEqual(known.result.capabilities, { tools: {} });
    assert.equal(known.result.serverInfo.name, 'git-octa');
    const other = await c.send('initialize', { protocolVersion: '1999-01-01' });
    assert.equal(other.result.protocolVersion, '2025-11-25');
  });

  test('tools are listed read-only, with their schemas', async () => {
    const { result } = await c.send('tools/list');
    const names = result.tools.map((t) => t.name);
    assert.deepEqual(names, [
      'status',
      'log',
      'show_commit',
      'commit_diff',
      'diff',
      'compare',
      'blame',
      'file_history',
      'search_commits',
      'merge_base',
      'branches',
      'worktrees',
      'stashes',
      'conflict',
    ]);
    for (const t of result.tools) {
      assert.equal(t.annotations.readOnlyHint, true, t.name);
      assert.equal(t.inputSchema.type, 'object', t.name);
      assert.ok(t.inputSchema.properties.repo, t.name);
      assert.equal('run' in t, false);
    }
  });

  test('ping, unknown methods and tools, bad JSON; notifications get no reply', async () => {
    assert.deepEqual((await c.send('ping')).result, {});
    assert.equal((await c.send('nope')).error.code, -32601);
    assert.equal((await c.send('tools/call', { name: 'push' })).error.code, -32602);
    const before = c.lines.length;
    c.raw('{"jsonrpc":"2.0","method":"notifications/initialized"}');
    c.raw('not json');
    const parse = await new Promise((resolve) => {
      const wait = () => (c.lines.length > before ? resolve(c.lines.at(-1)) : setTimeout(wait, 10));
      wait();
    });
    assert.equal(parse.error.code, -32700);
    await c.send('ping');
    assert.equal(c.lines.length, before + 2, 'only the parse error and the ping were answered');
  });
});

describe('allowlist', () => {
  let allowed, other, c;
  before(() => {
    allowed = repo('allowed');
    write(allowed, 'a.txt', 'a\n');
    sh(allowed, 'add', '.');
    sh(allowed, 'commit', '-qm', 'first');
    other = repo('other');
    saveSettings({ [allowed]: { agents: true } });
    c = connect(allowed);
  });
  after(() => c.close());

  test('refuses a repository the user has not allowed', async () => {
    await assert.rejects(c.call('status', { repo: other }), /doesn't let coding agents read/);
    await assert.rejects(c.call('status', { repo: tmp }), /Not a Git repository/);
  });

  test('defaults to the folder the agent runs in, and takes any folder inside', async () => {
    assert.equal((await c.call('status')).branch, 'main');
    fs.mkdirSync(path.join(allowed, 'sub'));
    assert.equal((await c.call('status', { repo: path.join(allowed, 'sub') })).branch, 'main');
  });

  test('a linked worktree counts as its main repository', async () => {
    const wt = path.join(tmp, 'allowed-wt');
    sh(allowed, 'worktree', 'add', '-q', '-b', 'side', wt);
    assert.equal((await c.call('status', { repo: wt })).branch, 'side');
  });

  test('reads the settings again, so allowing needs no restart', async () => {
    await assert.rejects(c.call('status', { repo: other }));
    saveSettings({ [allowed]: { agents: true }, [other]: { agents: true } });
    assert.equal((await c.call('status', { repo: other })).oid, null);
  });

  test('checks arguments against the schema', async () => {
    await assert.rejects(c.call('show_commit', {}), /Missing argument: commit/);
    await assert.rejects(c.call('status', { force: true }), /Unknown argument: force/);
    await assert.rejects(c.call('log', { limit: '5' }), /limit must be an integer/);
    await assert.rejects(c.call('log', { branches: [1] }), /a list of strings/);
    await assert.rejects(c.call('show_commit', { commit: '--output=/tmp/x' }), /Invalid name/);
  });
});

describe('tools', () => {
  let r, c, first, second;
  before(() => {
    r = repo('tools');
    write(r, 'a.txt', 'one\ntwo\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'first commit');
    first = sh(r, 'rev-parse', 'HEAD');
    sh(r, 'checkout', '-qb', 'feature');
    write(r, 'a.txt', 'one\ntwo\nthree\n');
    write(r, 'b.txt', 'bee\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'add three and bee', '-m', 'With a body.');
    second = sh(r, 'rev-parse', 'HEAD');
    sh(r, 'checkout', '-q', 'main');
    saveSettings({ [r]: { agents: true } });
    c = connect(r);
  });
  after(() => c.close());

  test('log: the current branch, others by name, or everything', async () => {
    assert.deepEqual(
      (await c.call('log')).map((x) => x.subject),
      ['first commit'],
    );
    const feature = await c.call('log', { branches: ['feature'] });
    assert.deepEqual(
      feature.map((x) => x.sha),
      [second, first],
    );
    assert.equal(feature[0].description, 'With a body.');
    assert.equal((await c.call('log', { all: true, limit: 1 })).length, 1);
    await assert.rejects(c.call('log', { branches: ['nope'] }), /No branch named nope/);
  });

  test('show_commit and commit_diff take any revision', async () => {
    const info = await c.call('show_commit', { commit: 'feature' });
    assert.equal(info.sha, second);
    assert.equal(info.message, 'add three and bee\n\nWith a body.');
    assert.deepEqual(
      info.files.map((f) => `${f.status} ${f.path}`),
      ['M a.txt', 'A b.txt'],
    );
    const diff = await c.call('commit_diff', { commit: 'feature' });
    assert.match(diff, /\+three/);
    assert.match(diff, /\+bee/);
    const one = await c.call('commit_diff', { commit: 'feature~0', file: 'b.txt' });
    assert.doesNotMatch(one, /three/);
  });

  test('diff: unstaged and new files, or what is staged', async () => {
    write(r, 'a.txt', 'one\nTWO\n');
    write(r, 'new.txt', 'fresh\n');
    const unstaged = await c.call('diff');
    assert.match(unstaged, /\+TWO/);
    assert.match(unstaged, /\+fresh/);
    assert.equal(await c.call('diff', { staged: true }), 'No changes.');
    sh(r, 'add', 'a.txt');
    assert.match(await c.call('diff', { staged: true }), /\+TWO/);
    assert.match(await c.call('diff', { file: 'new.txt' }), /\+fresh/);
    sh(r, 'reset', '-q');
    sh(r, 'checkout', '-q', '--', 'a.txt');
    fs.rmSync(path.join(r, 'new.txt'));
  });

  test('compare and merge_base', async () => {
    assert.equal(await c.call('merge_base', { a: 'main', b: 'feature' }), first);
    const all = await c.call('compare', { from: 'main', to: 'feature', merge_base: true });
    assert.match(all, /\+bee/);
    const one = await c.call('compare', { from: first, to: second, file: 'a.txt' });
    assert.match(one, /\+three/);
    assert.doesNotMatch(one, /bee/);
  });

  test('blame, with a line range and at a commit', async () => {
    const lines = (await c.call('blame', { file: 'a.txt', commit: 'feature' })).split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[2], new RegExp(`^${second.slice(0, 8)} \\d{4}-\\d{2}-\\d{2} Test User 3: three$`));
    assert.match(await c.call('blame', { file: 'a.txt', start: 2, end: 2 }), / 2: two$/);
  });

  test('file_history and search_commits', async () => {
    sh(r, 'checkout', '-q', 'feature');
    const history = await c.call('file_history', { file: 'a.txt' });
    assert.deepEqual(
      history.map((h) => h.sha),
      [second, first],
    );
    sh(r, 'checkout', '-q', 'main');
    const found = await c.call('search_commits', { query: 'BEE' });
    assert.deepEqual(
      found.map((x) => [x.sha, x.subject]),
      [[second, 'add three and bee']],
    );
    assert.deepEqual(await c.call('search_commits', { query: 'nothing like this' }), []);
  });

  test('branches, worktrees, stashes', async () => {
    const refs = await c.call('branches');
    assert.deepEqual(refs.local.map((b) => b.name).sort(), ['feature', 'main']);
    assert.equal((await c.call('worktrees'))[0].path, r);
    write(r, 'a.txt', 'stashed\n');
    sh(r, 'stash', '-q');
    assert.equal((await c.call('stashes'))[0].ref, 'stash@{0}');
    sh(r, 'stash', 'drop', '-q');
  });

  test('conflict: the file with diff3 markers', async () => {
    sh(r, 'checkout', '-qb', 'clash');
    write(r, 'a.txt', 'one\nours\n');
    sh(r, 'commit', '-qam', 'ours');
    try {
      sh(r, 'merge', 'feature');
    } catch {
      // the merge stops on the conflict
    }
    const merged = await c.call('conflict', { file: 'a.txt' });
    assert.match(merged, /<<<<<<< current\n[\s\S]*\|\|\|\|\|\|\| base\n[\s\S]*=======\n[\s\S]*>>>>>>> incoming/);
    assert.equal((await c.call('status')).operation, 'merge');
    sh(r, 'merge', '--abort');
    assert.match(await c.call('conflict', { file: 'b.txt' }), /has no conflict/);
  });
});
