// Throwaway folders and repositories for the regression tests. scratch() makes a
// temporary folder, removed when the file's tests end, and runs git (the
// tests' and the app's) with a fixed identity and an empty global config, so
// the user's own settings never change what a test sees.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { after } from 'node:test';

export function scratch(name) {
  // realpath: macOS's /var -> /private/var link would otherwise differ from the paths git reports.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `octa-${name}-`)));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = path.join(root, '.gitconfig');
  fs.writeFileSync(config, '');
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Ada Lovelace',
    GIT_AUTHOR_EMAIL: 'ada@example.com',
    GIT_COMMITTER_NAME: 'Ada Lovelace',
    GIT_COMMITTER_EMAIL: 'ada@example.com',
  });
  return root;
}

export const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// A bare "origin" and a clone of it with one commit on main, pushed.
export function cloneWithOrigin(root, name = 'repo') {
  const origin = path.join(root, `${name}-origin.git`);
  const work = path.join(root, name);
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, work);
  git(work, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  fs.writeFileSync(path.join(work, 'a.txt'), 'one\n');
  git(work, 'add', 'a.txt');
  git(work, 'commit', '-q', '-m', 'one');
  git(work, 'push', '-q', '-u', 'origin', 'main');
  return { origin, work };
}
