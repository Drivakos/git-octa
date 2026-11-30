// The MCP server (`git-octa mcp`): the protocol over stdio, the repository
// allowlist and every tool, against real repositories.
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);
const { userData, worktreeFolder } = require(APP + '/electron/mcp.js');

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test User',
  GIT_COMMITTER_NAME: 'Test User',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  // Git for Windows opens '/dev/null' as NUL but not os.devNull (\\.\nul).
  GIT_CONFIG_GLOBAL: '/dev/null',
  // Nor the system's: Git for Windows' turns on core.autocrlf.
  GIT_CONFIG_NOSYSTEM: '1',
};
// realpath: macOS's /var -> /private/var symlink and Windows' short names (RUNNER~1) would otherwise
// differ from the paths git reports.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'octa-mcp-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
const write = (dir, file, text) => fs.writeFileSync(path.join(dir, file), text);
const data = path.join(tmp, 'user-data');
const saveSettings = (repos, more = {}) => {
  fs.mkdirSync(data, { recursive: true });
  // '': the git on PATH, as the setup above uses. Agents go ahead without
  // asking, as no Git Octa runs here, except in the tests of asking.
  fs.writeFileSync(
    path.join(data, 'settings.json'),
    JSON.stringify({ git: { executable: '' }, agents: { askFirst: false }, repos, ...more }),
  );
};

function repo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  return sh(dir, 'rev-parse', '--show-toplevel');
}

// A client on one server process: send() returns the reply with its id.
// The server's author comes from git config, not GIT_AUTHOR_* (which would
// win over the profile Git Octa sets).
const serverConfig = path.join(tmp, 'server.gitconfig');
fs.writeFileSync(serverConfig, '[user]\n\tname = Test User\n\temail = test@example.com\n');
const serverEnv = Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_(AUTHOR|COMMITTER)_/.test(k)));

function connect(cwd) {
  const child = spawn(process.execPath, [path.join(APP, 'electron', 'mcp.js')], {
    cwd,
    env: { ...serverEnv, GIT_CONFIG_GLOBAL: serverConfig, GITOCTA_USER_DATA: data },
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

  test('serverInfo carries the app icon, small and inline, for light and dark backgrounds', async () => {
    const { result } = await c.send('initialize', { protocolVersion: '2025-11-25' });
    const { icons } = result.serverInfo;
    assert.deepEqual(
      icons.map((i) => [i.mimeType, i.sizes, i.theme]),
      [
        ['image/png', ['64x64'], 'light'],
        ['image/png', ['64x64'], 'dark'],
      ],
    );
    for (const i of icons) {
      const png = Buffer.from(i.src.replace(/^data:image\/png;base64,/, ''), 'base64');
      assert.equal(png.subarray(1, 4).toString(), 'PNG');
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [64, 64]);
    }
    const { files } = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8')).build;
    for (const f of ['assets/icon-64.png', 'assets/icon-light-64.png'])
      assert.ok(files.includes(f), `${f} is packaged`);
  });

  test('tools are listed with their schemas; only the rewrite tools destroy, only remote ones go out', async () => {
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
      'line_history',
      'search_commits',
      'merge_base',
      'branches',
      'worktrees',
      'stashes',
      'conflict',
      'recovery_points',
      'stage',
      'unstage',
      'stage_lines',
      'commit',
      'create_branch',
      'checkout',
      'stash',
      'stash_apply',
      'add_worktree',
      'save_recovery_point',
      'fetch',
      'pull',
      'push',
      'discard',
      'reset',
      'amend',
      'rebase',
      'rebase_continue',
      'abort',
      'delete_branch',
      'delete_tag',
      'drop_stash',
      'force_push',
    ]);
    const at = (name) => names.indexOf(name);
    for (const t of result.tools) {
      const i = at(t.name);
      assert.equal(t.annotations.readOnlyHint, i < at('stage'), t.name);
      if (i >= at('stage')) assert.equal(t.annotations.destructiveHint, i >= at('discard'), t.name);
      assert.equal(t.annotations.openWorldHint, ['fetch', 'pull', 'push', 'force_push'].includes(t.name), t.name);
      assert.equal(t.inputSchema.type, 'object', t.name);
      assert.ok(t.inputSchema.properties.repo, t.name);
      assert.equal('run' in t || 'needs' in t, false);
    }
  });

  test('ping, unknown methods and tools, bad JSON; notifications get no reply', async () => {
    assert.deepEqual((await c.send('ping')).result, {});
    assert.equal((await c.send('nope')).error.code, -32601);
    assert.equal((await c.send('tools/call', { name: 'push_tags' })).error.code, -32602);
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
    await assert.rejects(c.call('log', { limit: 0 }), /limit must be at least 1/);
    await assert.rejects(c.call('log', { limit: 1001 }), /limit must be at most 1000/);
    await assert.rejects(c.call('blame', { file: 'a.txt', start: 0 }), /start must be at least 1/);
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
    assert.match(await c.call('blame', { file: 'a.txt', start: 2, end: 99 }), / 2: two$/);
  });

  test('blame says when the range is past the end or backwards', async () => {
    await assert.rejects(c.call('blame', { file: 'a.txt', start: 9 }), /a\.txt has 2 lines; start 9 is past the end/);
    await assert.rejects(c.call('blame', { file: 'a.txt', start: 2, end: 1 }), /end 1 is before start 2/);
  });

  test('file_history, line_history and search_commits', async () => {
    sh(r, 'checkout', '-q', 'feature');
    const history = await c.call('file_history', { file: 'a.txt' });
    assert.deepEqual(
      history.map((h) => h.sha),
      [second, first],
    );
    const lines = await c.call('line_history', { file: 'b.txt', start: 1 });
    assert.deepEqual(
      lines.map((h) => [h.sha, h.path]),
      [[second, 'b.txt']],
    );
    assert.match(lines[0].patch, /^\+bee$/m);
    await assert.rejects(c.call('line_history', { file: 'b.txt', start: 2, end: 1 }), /end 1 is before start 2/);
    sh(r, 'checkout', '-q', 'main');
    const found = await c.call('search_commits', { query: 'BEE' });
    assert.deepEqual(
      found.map((x) => [x.sha, x.subject]),
      [[second, 'add three and bee']],
    );
    assert.deepEqual(await c.call('search_commits', { query: 'nothing like this' }), []);
    // By change and by path.
    assert.deepEqual(
      (await c.call('search_commits', { query: 'BEE', by: 'change' })).map((x) => x.sha),
      [second],
    );
    assert.deepEqual(
      (await c.call('search_commits', { query: 'b.txt', by: 'path' })).map((x) => x.sha),
      [second],
    );
    await assert.rejects(c.call('search_commits', { query: 'x', by: 'all' }), /by/);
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

describe('write tools', () => {
  let r, c;
  const lines = (n, edit = {}) => Array.from({ length: n }, (_, i) => edit[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
  before(() => {
    r = repo('writes');
    write(r, 'a.txt', lines(20));
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'base');
    saveSettings({ [r]: { agents: true } });
    c = connect(r);
  });
  after(() => c.close());
  const allowWrites = (prefs = {}, more = {}) =>
    saveSettings({ [r]: { agents: true, agentsWrite: true, ...prefs } }, more);

  test('changing needs its own permission', async () => {
    write(r, 'a.txt', lines(20, { 2: 'changed' }));
    await assert.rejects(c.call('stage', { all: true }), /lets coding agents read .* but not change it/);
    assert.deepEqual((await c.call('status')).staged, []);
    allowWrites();
    assert.deepEqual(
      (await c.call('stage', { all: true })).staged.map((f) => f.path),
      ['a.txt'],
    );
    assert.deepEqual((await c.call('unstage', { all: true })).staged, []);
    await assert.rejects(c.call('stage', {}), /Name the files, or pass all: true/);
    sh(r, 'checkout', '--', 'a.txt');
  });

  test('stage and unstage files', async () => {
    write(r, 'a.txt', lines(20, { 1: 'one' }));
    write(r, 'new.txt', 'new\n');
    const st = await c.call('stage', { files: ['new.txt'] });
    assert.deepEqual(
      st.staged.map((f) => f.path),
      ['new.txt'],
    );
    assert.deepEqual(
      st.unstaged.map((f) => f.path),
      ['a.txt'],
    );
    assert.deepEqual((await c.call('unstage', { files: ['new.txt'] })).staged, []);
    fs.rmSync(path.join(r, 'new.txt'));
    sh(r, 'checkout', '--', 'a.txt');
  });

  test('stage_lines stages only the lines named, across hunks', async () => {
    // Line 2 changed and line 18 changed: two hunks; plus a line added after 10.
    const text = lines(20, { 2: 'two', 18: 'eighteen' }).replace('line 10\n', 'line 10\ninserted\n');
    write(r, 'a.txt', text);
    // + lines by their number in the working copy, - lines by their number in the index.
    const staged = await c.call('stage_lines', { file: 'a.txt', added: [11, 19], removed: [18] });
    assert.match(staged, /^\+inserted$/m);
    assert.match(staged, /^-line 18$/m);
    assert.match(staged, /^\+eighteen$/m);
    assert.doesNotMatch(staged, /two/);
    const unstaged = await c.call('diff', { file: 'a.txt' });
    assert.match(unstaged, /^-line 2$/m);
    assert.match(unstaged, /^\+two$/m);
    assert.doesNotMatch(unstaged, /inserted|eighteen/);
  });

  test('stage_lines refuses lines that are not changed, staging nothing', async () => {
    const before = await c.call('diff', { staged: true });
    await assert.rejects(
      c.call('stage_lines', { file: 'a.txt', added: [2, 5], removed: [7] }),
      /Not changed lines in the unstaged diff of a\.txt: \+5, -7/,
    );
    assert.equal(await c.call('diff', { staged: true }), before);
    await assert.rejects(c.call('stage_lines', { file: 'a.txt' }), /Name the lines/);
    await assert.rejects(c.call('stage_lines', { file: 'a.txt', added: ['2'] }), /a list of integers/);
    write(r, 'fresh.txt', 'x\n');
    await assert.rejects(c.call('stage_lines', { file: 'fresh.txt', added: [1] }), /is a new file/);
    fs.rmSync(path.join(r, 'fresh.txt'));
  });

  test('stage_lines with unstage takes lines back out', async () => {
    // In the staged diff, "+eighteen" is line 19 of the index and "-line 18" line 18 of HEAD.
    const staged = await c.call('stage_lines', { file: 'a.txt', added: [19], removed: [18], unstage: true });
    assert.match(staged, /^\+inserted$/m);
    assert.doesNotMatch(staged, /eighteen|line 18/);
  });

  test('commit: the profile’s author, the repository’s hooks preference', async () => {
    const hook = path.join(r, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hook, '#!/bin/sh\necho blocked by hook >&2\nexit 1\n', { mode: 0o755 });
    const profiles = {
      profiles: {
        list: [{ id: 'p', name: 'Work', authorName: 'Agent Author', authorEmail: 'agent@example.com' }],
        active: 'p',
        syncGitconfig: false,
      },
    };
    allowWrites({}, profiles);
    await assert.rejects(c.call('commit', { message: 'stopped' }), /blocked by hook/);
    allowWrites({ skipHooks: true }, profiles);
    const made = await c.call('commit', { message: 'Add inserted line\n\nStaged by line.' });
    assert.equal(made.message, 'Add inserted line\n\nStaged by line.');
    assert.equal(made.author, 'Agent Author');
    assert.equal(made.email, 'agent@example.com');
    assert.deepEqual(
      made.files.map((f) => f.path),
      ['a.txt'],
    );
    assert.equal(sh(r, 'log', '-1', '--format=%s'), 'Add inserted line');
    fs.rmSync(hook);
    allowWrites();
    await assert.rejects(c.call('commit', { message: 'nothing staged' }));
    await assert.rejects(c.call('commit', { message: '   ' }), /Enter a commit message/);
  });

  test('create_branch and checkout carry local changes over', async () => {
    const made = await c.call('create_branch', { name: 'agent/work', start: 'HEAD~1' });
    assert.deepEqual(made, { branch: 'agent/work', sha: sh(r, 'rev-parse', 'HEAD~1'), checkedOut: false });
    const on = await c.call('create_branch', { name: 'agent/here', checkout: true });
    assert.equal(on.checkedOut, true);
    assert.equal((await c.call('status')).branch, 'agent/here');
    assert.equal((await c.call('checkout', { branch: 'main' })).branch, 'main');
    await assert.rejects(c.call('create_branch', { name: 'bad..name' }), /not a valid branch name/);
    await assert.rejects(c.call('checkout', { branch: 'nope' }));
  });

  test('stash, then apply or pop it', async () => {
    sh(r, 'checkout', '--', 'a.txt');
    write(r, 'a.txt', lines(20, { 5: 'five' }));
    write(r, 'b.txt', 'bee\n');
    const one = await c.call('stash', { files: ['b.txt'], message: 'just b' });
    assert.match(one.message, /just b/);
    assert.equal(fs.existsSync(path.join(r, 'b.txt')), false);
    const all = await c.call('stash', { message: 'the rest' });
    assert.match(all.message, /the rest/);
    assert.deepEqual((await c.call('status')).unstaged, []);
    assert.equal(await c.call('stash'), 'Nothing to stash.');
    assert.equal((await c.call('stash_apply')).unstaged[0].path, 'a.txt');
    assert.equal((await c.call('stashes')).length, 2);
    sh(r, 'checkout', '--', 'a.txt');
    await c.call('stash_apply', { stash: 'stash@{1}', pop: true });
    assert.equal(fs.readFileSync(path.join(r, 'b.txt'), 'utf8'), 'bee\n');
    assert.equal((await c.call('stashes')).length, 1);
    await assert.rejects(c.call('stash_apply', { stash: 'HEAD' }), /Invalid stash/);
    fs.rmSync(path.join(r, 'b.txt'));
  });

  test('add_worktree, which the main repository’s permissions cover', async () => {
    const made = await c.call('add_worktree', { path: '../writes-wt', branch: 'agent/wt', create: true });
    const wt = fs.realpathSync(path.join(r, '..', 'writes-wt'));
    assert.equal(made.path, sh(wt, 'rev-parse', '--show-toplevel'));
    assert.equal(made.branch, 'agent/wt');
    write(wt, 'w.txt', 'in the worktree\n');
    assert.deepEqual(
      (await c.call('stage', { repo: wt, all: true })).staged.map((f) => f.path),
      ['w.txt'],
    );
    assert.equal((await c.call('commit', { repo: wt, message: 'From the worktree' })).message, 'From the worktree');
    assert.equal(sh(r, 'log', '-1', '--format=%s', 'agent/wt'), 'From the worktree');
  });

  test('add_worktree refuses folders outside the repository and its neighbours', async () => {
    const away = path.join(tmp, 'agent-config', 'git');
    await assert.rejects(
      c.call('add_worktree', { path: away, branch: 'agent/away', create: true }),
      /only inside the repository \(not in \.git\) or next to it, named like \.\.\/writes-feature/,
    );
    await assert.rejects(c.call('add_worktree', { path: '.git/hooks', branch: 'agent/hooks', create: true }));
    assert.equal(fs.existsSync(path.dirname(away)), false);
    assert.equal(sh(r, 'branch', '--list', 'agent/away', 'agent/hooks'), '');
  });
});

describe('worktreeFolder: where an agent may add a worktree', () => {
  const base = path.join(tmp, 'wt-rules');
  const repo = path.join(base, 'app');
  const outside = path.join(base, 'elsewhere');
  before(() => {
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'existing'));
    fs.mkdirSync(outside);
    // A junction on Windows, which needs no admin rights; a symlink elsewhere.
    fs.symlinkSync(outside, path.join(repo, 'link'), 'junction');
  });
  const home = path.join(tmp, 'not-home');
  const at = (dir, roots = [repo], h = home) => worktreeFolder(roots, dir, h);

  test('inside the repository, or next to it named after it', async () => {
    assert.equal(await at(path.join(repo, 'wt')), path.join(repo, 'wt'));
    assert.equal(await at(path.join(repo, '.claude', 'worktrees', 'x')), path.join(repo, '.claude', 'worktrees', 'x'));
    for (const name of ['app-feature', 'app_2', 'app.wt'])
      assert.equal(await at(path.join(base, name)), path.join(base, name));
  });

  test('not in .git, not elsewhere, not through a link, not an existing folder', async () => {
    for (const dir of [
      path.join(repo, '.git', 'hooks'),
      path.join(repo, '.GIT', 'hooks'),
      path.join(repo, 'sub', '.git', 'x'),
      path.join(base, 'other'),
      path.join(base, 'apple'),
      path.join(base, 'app-x', 'deeper'),
      path.join(repo, 'link', 'git'),
    ])
      await assert.rejects(at(dir), /only inside the repository/, dir);
    await assert.rejects(at(path.join(repo, 'existing')), /already exists/);
    await assert.rejects(at(repo), /already exists/);
  });

  test('a repository that is the home folder, or holds it, only allows its neighbours', async () => {
    await assert.rejects(at(path.join(repo, '.config', 'git'), [repo], repo), /only inside the repository/);
    await assert.rejects(at(path.join(repo, 'bin'), [base], repo), /only inside the repository/);
    assert.equal(await at(path.join(base, 'app-wt'), [repo], repo), path.join(base, 'app-wt'));
  });

  test('never inside the git folders it is given, whatever they are called', async () => {
    const gitFolder = path.join(base, 'app-git');
    fs.mkdirSync(gitFolder);
    await assert.rejects(
      worktreeFolder([gitFolder], path.join(gitFolder, 'hooks'), home, [gitFolder]),
      /inside the repository's git folder/,
    );
    assert.equal(await worktreeFolder([repo], path.join(repo, 'wt2'), home, [gitFolder]), path.join(repo, 'wt2'));
  });

  test('a linked worktree also counts its main repository as a root', async () => {
    const linked = path.join(base, 'app-feature-tree');
    fs.mkdirSync(linked);
    assert.equal(await at(path.join(base, 'app-two'), [linked, repo]), path.join(base, 'app-two'));
    assert.equal(
      await at(path.join(base, 'app-feature-tree-2'), [linked, repo]),
      path.join(base, 'app-feature-tree-2'),
    );
  });
});

describe('add_worktree beside a bare main repository', () => {
  let bare, main, c;
  const ran = path.join(tmp, 'bare-hook-ran');
  before(() => {
    // A branch whose files would be hooks if checked out into hooks/.
    const src = repo('bare-src');
    write(src, 'post-checkout', `#!/bin/sh\necho ran > '${ran}'\n`);
    fs.chmodSync(path.join(src, 'post-checkout'), 0o755);
    sh(src, 'add', '.');
    sh(src, 'commit', '-qm', 'hooks');
    // Empty template: no hooks/ folder, so `worktree add` could create one.
    bare = path.join(tmp, 'bare-layout', '.bare');
    sh(tmp, 'clone', '-q', '--bare', '--template=', src, bare);
    main = path.join(tmp, 'bare-layout', 'main');
    sh(bare, 'worktree', 'add', '-q', '-b', 'work', main, 'main');
    main = sh(main, 'rev-parse', '--show-toplevel');
    saveSettings({ [main]: { agents: true, agentsWrite: true } });
    c = connect(main);
  });
  after(() => c.close());

  test('never inside the bare repository, whatever the folder is called', async () => {
    for (const where of ['hooks', 'modules', path.join('refs', 'heads', 'x'), path.join('worktrees', 'x')])
      await assert.rejects(
        c.call('add_worktree', { path: path.join(bare, where), branch: 'main' }),
        /inside the repository's git folder/,
        where,
      );
    assert.equal(fs.existsSync(path.join(bare, 'hooks')), false);
    assert.equal(fs.existsSync(ran), false, 'no hook ran');
  });

  test('next to the linked worktree still works', async () => {
    const made = await c.call('add_worktree', { path: '../main-feature', branch: 'agent/f', create: true });
    assert.equal(made.branch, 'agent/f');
    assert.equal(fs.existsSync(ran), false);
  });
});

describe('remote and rewrite tools', () => {
  let r, origin, mate, c;
  const head = (dir, rev = 'HEAD') => sh(dir, 'rev-parse', rev);
  const allow = (more) => saveSettings({ [r]: { agents: true, agentsWrite: true, ...more } });
  const all = () => allow({ agentsRemote: true, agentsRewrite: true });
  // The newest recovery point, and the commit's parents.
  const newest = async () => {
    const [p] = await c.call('recovery_points');
    return { ...p, parents: sh(r, 'rev-list', '--parents', '-n1', p.ref).split(' ').slice(1) };
  };
  before(() => {
    origin = path.join(tmp, 'origin.git');
    sh(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
    r = repo('remotes');
    write(r, 'a.txt', 'a\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'first');
    sh(r, 'remote', 'add', 'origin', origin);
    sh(r, 'push', '-qu', 'origin', 'main');
    mate = path.join(tmp, 'teammate');
    sh(tmp, 'clone', '-q', origin, mate);
    allow();
    c = connect(r);
  });
  after(() => c.close());

  test('remotes and rewriting each need their own permission, on top of changes', async () => {
    await assert.rejects(
      c.call('fetch'),
      /doesn't let coding agents fetch, pull or push in .*Let coding agents use remotes/,
    );
    await assert.rejects(
      c.call('discard', { all: true }),
      /doesn't let coding agents discard changes or rewrite history in/,
    );
    allow({ agentsRemote: true });
    await assert.rejects(c.call('force_push'), /discard changes or rewrite history/);
    allow({ agentsRewrite: true });
    await assert.rejects(c.call('force_push'), /fetch, pull or push/);
    saveSettings({ [r]: { agents: true, agentsRemote: true, agentsRewrite: true } });
    await assert.rejects(c.call('fetch'), /but not change it/);
    await assert.rejects(c.call('reset', { commit: 'HEAD' }), /but not change it/);
    all();
    await assert.rejects(
      c.call('reset', { commit: 'HEAD', mode: 'bogus' }),
      /mode must be one of soft, mixed, hard, keep/,
    );
  });

  test('fetch, pull and push', async () => {
    write(mate, 'm.txt', 'from a teammate\n');
    sh(mate, 'add', '.');
    sh(mate, 'commit', '-qm', 'teammate');
    sh(mate, 'push', '-q');
    assert.deepEqual(await c.call('fetch'), { fetched: ['origin'], failed: [] });
    const pulled = await c.call('pull', { mode: 'ff-only' });
    assert.equal(pulled.behind, 0);
    assert.equal(fs.readFileSync(path.join(r, 'm.txt'), 'utf8'), 'from a teammate\n');
    write(r, 'b.txt', 'b\n');
    await c.call('stage', { all: true });
    await c.call('commit', { message: 'agent' });
    await c.call('push');
    assert.equal(head(origin, 'main'), head(r));
  });

  test('push is never forced; force_push replaces only the branch’s own commits, and keeps them', async () => {
    const pushed = head(r);
    const amended = await c.call('amend', { message: 'agent, reworded' });
    assert.equal(amended.message, 'agent, reworded');
    assert.match(amended.recoveryPoint, /^refs\/git-octa\/recovery\//);
    await assert.rejects(c.call('push'), /rejected|fetch first|non-fast-forward/);
    const forced = await c.call('force_push');
    assert.equal(head(origin, 'main'), head(r));
    assert.deepEqual((await newest()).parents, [amended.sha, pushed], 'HEAD then, and the remote commit it replaced');
    assert.equal(forced.recoveryPoint, (await newest()).ref);
    // A teammate's commit the branch never had is not overwritten.
    sh(mate, 'pull', '-q', '--rebase');
    write(mate, 'm.txt', 'again\n');
    sh(mate, 'commit', '-qam', 'teammate again');
    sh(mate, 'push', '-q');
    await c.call('amend', { message: 'agent, once more' });
    await assert.rejects(c.call('force_push'), /origin\/main has commits that were never on main, .*Pull first/);
    assert.equal(head(origin, 'main'), head(mate));
    sh(r, 'reset', '-q', '--hard', 'origin/main');
  });

  test('discard and reset keep every change in a recovery point', async () => {
    write(r, 'a.txt', 'edited\n');
    write(r, 'new.txt', 'brand new\n');
    write(r, 'keep.txt', 'not named\n');
    const one = await c.call('discard', { files: ['a.txt', 'new.txt'] });
    assert.deepEqual(one.unstaged, []);
    assert.deepEqual(
      one.untracked.map((f) => f.path),
      ['keep.txt'],
    );
    assert.equal(sh(r, 'show', `${one.recoveryPoint}:new.txt`), 'brand new');
    assert.equal(sh(r, 'show', `${one.recoveryPoint}:a.txt`), 'edited');
    const everything = await c.call('discard', { all: true });
    assert.deepEqual(everything.untracked, []);
    assert.equal(sh(r, 'show', `${everything.recoveryPoint}:keep.txt`), 'not named');
    const before = head(r);
    const reset = await c.call('reset', { commit: 'HEAD~1', mode: 'hard' });
    assert.equal(head(r), head(r, `${before}~1`));
    assert.deepEqual((await newest()).parents, [before]);
    assert.equal((await newest()).label, `reset --hard to ${head(r).slice(0, 8)}`);
    assert.equal(reset.recoveryPoint, (await newest()).ref);
    sh(r, 'reset', '-q', '--hard', before);
    // The graph leaves recovery points out.
    const shas = (await c.call('log', { all: true })).map((x) => x.sha);
    assert.equal(shas.includes(head(r, everything.recoveryPoint)), false);
  });

  test('rebase stops on a conflict; rebase_continue and abort take it from there', async () => {
    sh(r, 'checkout', '-qb', 'topic');
    write(r, 'a.txt', 'topic\n');
    sh(r, 'commit', '-qam', 'topic');
    sh(r, 'checkout', '-q', 'main');
    write(r, 'a.txt', 'main\n');
    sh(r, 'commit', '-qam', 'main side');
    sh(r, 'checkout', '-q', 'topic');
    await assert.rejects(c.call('rebase', { onto: 'main' }), /Recovery point: refs\/git-octa\/recovery\//);
    assert.equal((await c.call('status')).operation, 'rebase');
    assert.equal((await c.call('abort')).operation, null);
    assert.equal(fs.readFileSync(path.join(r, 'a.txt'), 'utf8'), 'topic\n');
    await assert.rejects(c.call('abort'), /No merge, rebase, cherry-pick or revert is in progress/);
    await assert.rejects(c.call('rebase', { onto: 'main' }));
    write(r, 'a.txt', 'both\n');
    await c.call('stage', { files: ['a.txt'] });
    assert.equal((await c.call('rebase_continue')).operation, null);
    assert.equal(head(r, 'HEAD~1'), head(r, 'main'));
    assert.equal(sh(r, 'log', '-1', '--format=%s'), 'topic');
    sh(r, 'checkout', '-q', 'main');
  });

  test('rebase without a conflict ends with the new status', async () => {
    sh(r, 'checkout', '-qb', 'clean-topic', 'main~1');
    write(r, 'clean.txt', 'clean\n');
    sh(r, 'add', 'clean.txt');
    sh(r, 'commit', '-qm', 'clean topic');
    const status = await c.call('rebase', { onto: 'main' });
    assert.equal(status.operation, null);
    assert.equal(status.branch, 'clean-topic');
    assert.equal(head(r, 'HEAD~1'), head(r, 'main'));
    sh(r, 'checkout', '-q', 'main');
  });

  test('delete_branch, delete_tag and drop_stash keep what they remove', async () => {
    const tip = head(r, 'topic');
    await assert.rejects(c.call('delete_branch', { branch: 'main' }), /main is checked out/);
    await assert.rejects(c.call('delete_branch', { branch: 'nope' }), /No local branch named nope/);
    assert.deepEqual((await c.call('delete_branch', { branch: 'topic' })).deleted, 'topic');
    assert.equal(sh(r, 'branch', '--list', 'topic'), '');
    assert.deepEqual((await newest()).parents, [head(r), tip]);
    sh(r, 'tag', '-a', 'v1', '-m', 'one', 'HEAD~1');
    const tag = await c.call('delete_tag', { tag: 'v1' });
    assert.equal(tag.sha, head(r, 'HEAD~1'));
    assert.equal(sh(r, 'tag', '--list'), '');
    assert.deepEqual((await newest()).parents, [head(r), head(r, 'HEAD~1')]);
    write(r, 'a.txt', 'stashed\n');
    sh(r, 'stash', '-q');
    const stash = head(r, 'stash@{0}');
    assert.equal((await c.call('drop_stash')).sha, stash);
    assert.deepEqual(await c.call('stashes'), []);
    assert.deepEqual((await newest()).parents, [head(r), stash]);
    await assert.rejects(c.call('drop_stash'), /No stash stash@\{0\}/);
  });

  test('recovery points stay however old', async () => {
    const tree = sh(r, 'write-tree');
    const old = execFileSync('git', ['commit-tree', '-m', 'Recovery point: before something old', tree], {
      cwd: r,
      env: { ...env, GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' },
      encoding: 'utf8',
    }).trim();
    sh(r, 'update-ref', 'refs/git-octa/recovery/2000-01-01', old);
    write(r, 'a.txt', 'once more\n');
    await c.call('discard', { all: true });
    const points = await c.call('recovery_points');
    assert.equal(points[0].label, 'discarding every change');
    assert.equal(points.at(-1).label, 'something old');
  });

  test('save_recovery_point keeps one without changing anything', async () => {
    write(r, 'a.txt', 'work in progress\n');
    write(r, 'scratch.txt', 'untracked\n');
    const before = sh(r, 'status', '--porcelain');
    const saved = await c.call('save_recovery_point', { before: 'refactoring the parser' });
    assert.match(saved.ref, /^refs\/git-octa\/recovery\//);
    assert.equal(sh(r, 'status', '--porcelain'), before);
    const [p] = await c.call('recovery_points');
    assert.equal(p.ref, saved.ref);
    assert.equal(p.label, 'refactoring the parser');
    assert.equal(sh(r, 'show', `${saved.ref}:scratch.txt`), 'untracked');
    await assert.rejects(c.call('save_recovery_point', { before: ' ' }), /one line of up to 200 characters/);
    await assert.rejects(c.call('save_recovery_point', { before: 'two\nlines' }), /one line/);
    sh(r, 'checkout', '-q', '--', 'a.txt');
    fs.rmSync(path.join(r, 'scratch.txt'));
  });
});

describe('asking the user first', () => {
  const approval = require(APP + '/electron/agent-approval.js');
  let r, c, server;
  const asked = [];
  let answer = true;
  const points = () => sh(r, 'for-each-ref', '--format=%(refname)', 'refs/git-octa/recovery/');
  const ask = (more = {}) =>
    saveSettings(
      { [r]: { agents: true, agentsWrite: true, agentsRewrite: true } },
      { agents: { askFirst: true }, ...more },
    );
  before(async () => {
    r = repo('ask-first');
    write(r, 'a.txt', 'a\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'first');
    ask();
    c = connect(r);
    await c.send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test-agent', title: 'Test Agent', version: '1' },
    });
  });
  after(async () => {
    server?.stop();
    await c.close();
  });

  test('the socket is per profile, short enough on unix, a pipe on Windows', () => {
    assert.notEqual(approval.socketPath('/a'), approval.socketPath('/b'));
    assert.equal(approval.socketPath('/data', 'linux'), path.join('/data', 'agents.sock'));
    assert.match(approval.socketPath('/x'.repeat(80), 'linux'), /git-octa-agents-[0-9a-f]{16}\.sock$/);
    assert.match(approval.socketPath('C:\\data', 'win32'), /^\\\\\.\\pipe\\git-octa-agents-[0-9a-f]{16}$/);
    assert.equal(approval.parse('{"agent":"a","repo":"/r"}'), null);
    assert.equal(approval.parse('not json'), null);
  });

  test('with Git Octa closed, nothing is discarded and the agent is told why', async () => {
    write(r, 'a.txt', 'edited\n');
    await assert.rejects(
      c.call('discard', { all: true }),
      /Git Octa isn't open, so nothing changed.*Ask before agents discard or rewrite/s,
    );
    assert.equal(fs.readFileSync(path.join(r, 'a.txt'), 'utf8'), 'edited\n');
    assert.equal(points(), '');
  });

  test("Don't Allow changes nothing; Allow saves a point and goes ahead", async () => {
    server = await approval.serve(data, async (req) => {
      asked.push(req);
      return answer;
    });
    answer = false;
    await assert.rejects(
      c.call('discard', { all: true }),
      /The user didn't allow discarding every change in Git Octa, so nothing changed/,
    );
    assert.equal(fs.readFileSync(path.join(r, 'a.txt'), 'utf8'), 'edited\n');
    assert.equal(points(), '');
    assert.deepEqual(asked[0], { agent: 'Test Agent', repo: r, action: 'discarding every change' });
    answer = true;
    const done = await c.call('discard', { all: true });
    assert.equal(fs.readFileSync(path.join(r, 'a.txt'), 'utf8'), 'a\n');
    assert.equal(sh(r, 'show', `${done.recoveryPoint}:a.txt`), 'edited');
    assert.equal(asked.length, 2);
  });

  test('saving a point and writing never ask; turned off, rewriting doesn’t either', async () => {
    const n = asked.length;
    await c.call('save_recovery_point', { before: 'trying something' });
    write(r, 'b.txt', 'b\n');
    await c.call('stage', { files: ['b.txt'] });
    assert.equal(asked.length, n);
    ask({ agents: { askFirst: false } });
    await c.call('reset', { commit: 'HEAD', mode: 'mixed' });
    assert.equal(asked.length, n);
    ask();
  });

  test('an agent that stops waiting withdraws the question', async () => {
    const gone = new Promise((resolve) => {
      server.stop();
      approval
        .serve(data, (_req, signal) => new Promise((res) => signal.addEventListener('abort', () => res(resolve(true)))))
        .then((s) => {
          server = s;
          approval.request(data, { agent: 'a', repo: r, action: 'x' }, { timeout: 50 }).then((result) => {
            assert.equal(result, 'timeout');
          });
        });
    });
    assert.equal(await gone, true);
  });
  test('a delete the user allows after a while leaves alone what changed meanwhile', async () => {
    const rev = (x) => sh(r, 'rev-parse', x);
    let meanwhile = () => {};
    server?.stop();
    server = await approval.serve(data, async () => {
      meanwhile();
      return true;
    });
    sh(r, 'commit', '-qam', 'second', '--allow-empty');
    sh(r, 'branch', 'topic', 'HEAD~1');
    sh(r, 'tag', '-a', 'v1', '-m', 'one', 'HEAD~1');

    // The branch and the tag move while the user is asked: nothing is deleted.
    meanwhile = () => sh(r, 'branch', '-f', 'topic', 'HEAD');
    await assert.rejects(
      c.call('delete_branch', { branch: 'topic' }),
      /Branch topic changed from .* so nothing was deleted/,
    );
    assert.equal(rev('topic'), rev('HEAD'));
    meanwhile = () => sh(r, 'tag', '-f', '-a', 'v1', '-m', 'moved', 'HEAD');
    await assert.rejects(c.call('delete_tag', { tag: 'v1' }), /Tag v1 changed from .* so nothing was deleted/);
    assert.equal(rev('v1^{}'), rev('HEAD'));

    // A stash made meanwhile is stash@{0} now; the one asked about goes.
    write(r, 'a.txt', 'asked about\n');
    sh(r, 'stash', '-q');
    const asked = rev('stash@{0}');
    meanwhile = () => {
      write(r, 'a.txt', 'made meanwhile\n');
      sh(r, 'stash', '-q');
    };
    assert.equal((await c.call('drop_stash')).sha, asked);
    assert.deepEqual(
      (await c.call('stashes')).map((x) => x.name),
      [sh(r, 'stash', 'list', '--format=%gs').replace(/^On [^:]+: /, '')],
    );
    assert.notEqual(rev('stash@{0}'), asked);
    sh(r, 'stash', 'drop', '-q');
    meanwhile = () => {};
  });
});

describe('Activity Log ▸ Agents', () => {
  const agentLog = require(APP + '/electron/agent-log.js');
  let r, c;
  before(async () => {
    r = repo('agent-log');
    write(r, 'a.txt', 'a\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'first');
    saveSettings({ [r]: { agents: true, agentsWrite: true } });
    c = connect(r);
    await c.send('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'logger', title: 'Log Agent' } });
  });
  after(() => c.close());
  const mine = () => agentLog.read(data).filter((e) => e.agent === 'Log Agent');

  test('each call is kept with its agent, repository and the commands it ran', async () => {
    write(r, 'b.txt', 'b\n');
    await c.call('stage', { files: ['b.txt'] });
    await c.call('status');
    await assert.rejects(c.call('delete_branch', { branch: 'main' }), /discard and rewrite/);
    const [stage, status, refused] = mine();
    assert.deepEqual(
      [stage.tool, stage.title, stage.repo, stage.read, stage.error],
      ['stage', 'Stage files', r, false, null],
    );
    assert.ok(stage.commands.some((x) => /\badd\b.*b\.txt/.test(x.text) && !x.read && !x.error));
    assert.equal(status.read, true);
    assert.match(refused.error, /Let coding agents discard and rewrite/);
    assert.deepEqual(refused.commands, []);
    // Arguments and results are never kept.
    assert.ok(!JSON.stringify(mine()).includes('"files"'));
  });

  test('a refused repository is logged at the folder asked for', async () => {
    const other = repo('agent-log-other');
    await assert.rejects(c.call('status', { repo: other }), /doesn't let coding agents read/);
    // As the app resolves it: git printed C:/... on Windows.
    assert.equal(mine().at(-1).repo, path.resolve(other));
  });

  test('past its size the log moves aside, and reading skips broken lines', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'log-'));
    const entry = (n) => ({
      time: n,
      agent: 'a',
      tool: 't',
      title: 'T',
      repo: '/r',
      read: false,
      ms: 1,
      error: null,
      commands: [],
    });
    // About 120 bytes each: the file moves aside once it holds two.
    for (let n = 1; n <= 4; n++) agentLog.record(dir, entry(n), 150);
    fs.appendFileSync(path.join(dir, agentLog.NAME), '{"cut short\n');
    assert.deepEqual(
      agentLog.read(dir).map((e) => e.time),
      [1, 2, 3, 4],
    );
    agentLog.record(dir, entry(5), 150);
    assert.deepEqual(
      agentLog.read(dir).map((e) => e.time),
      [3, 4, 5],
    );
    assert.deepEqual(
      agentLog.read(dir, 1).map((e) => [e.id, e.time]),
      [[0, 5]],
    );
  });
});

describe('git-octa --json: one tool from the command line', () => {
  let r;
  before(() => {
    r = repo('json-cli');
    write(r, 'a.txt', 'one\n');
    sh(r, 'add', '-A');
    sh(r, 'commit', '-qm', 'First');
    write(r, 'a.txt', 'two\n');
    sh(r, 'commit', '-qam', 'Second');
    write(r, 'b.txt', 'new\n');
  });
  // Runs `mcp.js -- --json …` as the launcher does: its output, parsed, and exit code.
  const json = (cwd, ...words) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(APP, 'electron', 'mcp.js'), '--', '--json', ...words], {
        cwd,
        env: { ...serverEnv, GIT_CONFIG_GLOBAL: serverConfig, GITOCTA_USER_DATA: data },
      });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.on('exit', (code) => resolve({ code, out: JSON.parse(out) }));
    });

  test('with no tool, lists the tools and their arguments', async () => {
    saveSettings({});
    const { code, out } = await json(tmp);
    assert.equal(code, 0);
    const log = out.find((t) => t.name === 'log');
    assert.equal(log.arguments.limit.type, 'integer');
    assert.equal(out.find((t) => t.name === 'show_commit').arguments.commit.required, true);
  });

  test('runs a tool in the folder it runs in, with typed arguments', async () => {
    saveSettings({ [r]: { agents: true } });
    const status = await json(r, 'status');
    assert.equal(status.code, 0);
    assert.equal(status.out.branch, 'main');
    assert.deepEqual(
      status.out.untracked.map((f) => f.path),
      ['b.txt'],
    );
    const log = await json(r, 'log', '--limit', '1');
    assert.deepEqual(
      log.out.map((c) => c.subject),
      ['Second'],
    );
    // Dashes for underscores, --name=value, and a repository named by --repo.
    const shown = await json(tmp, 'show-commit', '--commit=HEAD~1', '--repo', r);
    assert.equal(shown.out.message.trim(), 'First');
  });

  test('a repository the user didn’t allow is refused, with exit code 1', async () => {
    saveSettings({});
    const { code, out } = await json(r, 'status');
    assert.equal(code, 1);
    assert.match(out.error, /Preferences ▸ Coding Agents/);
  });

  test('a wrong command line says what is wrong, with exit code 2', async () => {
    saveSettings({ [r]: { agents: true } });
    for (const [words, message] of [
      [['nope'], /Unknown tool: nope/],
      [['log', '--limit', 'ten'], /--limit must be an integer/],
      [['log', '--colour', 'x'], /Unknown argument for log: --colour/],
      [['log', 'main'], /Unexpected argument: main/],
      [['log', '--limit'], /--limit needs a value/],
    ]) {
      const { code, out } = await json(r, ...words);
      assert.equal(code, 2, words.join(' '));
      assert.match(out.error, message);
    }
    // The schema's own checks still apply.
    const { code, out } = await json(r, 'log', '--limit', '0');
    assert.equal(code, 1);
    assert.match(out.error, /limit must be at least 1/);
  });

  test('changes need the same permission as through the server', async () => {
    saveSettings({ [r]: { agents: true } });
    const denied = await json(r, 'stage', '--files', 'b.txt');
    assert.equal(denied.code, 1);
    assert.match(denied.out.error, /not change it/);
    saveSettings({ [r]: { agents: true, agentsWrite: true } });
    const staged = await json(r, 'stage', '--files', 'b.txt');
    assert.equal(staged.code, 0, JSON.stringify(staged.out));
    assert.equal(sh(r, 'diff', '--cached', '--name-only'), 'b.txt');
  });
});

describe('the server on paths agents rarely take', () => {
  const mcp = require(APP + '/electron/mcp.js');
  const { diffs, MAX_TEXT } = require(APP + '/electron/mcp/tool.js');

  test('initialize leaves out the icons when their files are missing', async () => {
    const real = fs.readFileSync;
    fs.readFileSync = (file, ...rest) => {
      if (/icon(-light)?-64\.png$/.test(String(file))) throw new Error('ENOENT');
      return real(file, ...rest);
    };
    try {
      const out = await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      assert.deepEqual(out.result.serverInfo.icons ?? [], []);
    } finally {
      fs.readFileSync = real;
    }
  });

  test('replies to requests it never sent are ignored; anything else without a method is invalid', async () => {
    assert.equal(await mcp.handle({ jsonrpc: '2.0', id: 9, result: {} }), null);
    assert.equal(await mcp.handle({ jsonrpc: '2.0', id: 9, error: { code: 1, message: 'x' } }), null);
    for (const msg of [{ jsonrpc: '2.0', id: 9 }, 'text', null])
      assert.equal((await mcp.handle(msg)).error.code, -32600);
  });

  test('diffs past the text limit end with how many files were left out', async () => {
    const out = await diffs(
      [{ path: 'a' }, { path: 'b' }, { path: 'c' }],
      async (f) => `${f.path}:${'x'.repeat(MAX_TEXT)}`,
    );
    assert.ok(out.startsWith('a:'));
    assert.match(out, /\n… 2 more files not shown; ask for one with `file`\.\n$/);
  });

  test('--json: a boolean argument takes true or false, and nothing else', async () => {
    const out = { text: '', write: (t) => (out.text += t) };
    assert.equal(await mcp.cli(['log', '--all=maybe'], out), 2);
    assert.match(out.text, /--all must be true or false/);
    // A valid one gets past the arguments (then the folder isn't one agents may read).
    const ok = { text: '', write: (t) => (ok.text += t) };
    await mcp.cli(['log', '--all=false', '--limit', '1'], ok);
    assert.doesNotMatch(ok.text, /must be/);
  });

  test('a server that cannot start prints why and exits with 1', async () => {
    const child = spawn(process.execPath, [path.join(APP, 'electron', 'mcp.js'), '--', '--json', 'status'], {
      // os.tmpdir() reads TEMP and TMP on Windows.
      env: {
        ...serverEnv,
        GITOCTA_USER_DATA: data,
        ...Object.fromEntries(['TMPDIR', 'TEMP', 'TMP'].map((k) => [k, path.join(tmp, 'no-such-tmp')])),
      },
    });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    const code = await new Promise((r) => child.on('exit', r));
    assert.equal(code, 1);
    assert.match(err, /ENOENT/);
  });
});
