#!/usr/bin/env node
// Downloads the git that ships inside Git Octa (GitHub's dugite-native build)
// into vendor/git/<platform>-<arch>/, where electron-builder picks it up.
//
//   node scripts/fetch-git.mjs                 this machine's platform and arch
//   node scripts/fetch-git.mjs --all-arches    every arch Git Octa ships for this platform
//   node scripts/fetch-git.mjs darwin          every arch Git Octa ships for a platform
//   node scripts/fetch-git.mjs win32-arm64 ... one or more platform-arch pairs
//   node scripts/fetch-git.mjs --source <dir> the bundled git's source, for the release
//
// A target already at the pinned version is skipped. To move to a new
// release, update RELEASE and the checksums from its *.tar.gz.sha256 assets,
// and SOURCES from that tag's dependencies.json and git submodule.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RELEASE = { tag: 'v2.53.0-4', build: 'v2.53.0-4098283' };
const TARGETS = {
  'darwin-x64': { asset: 'macOS-x64', sha256: 'ae6686718aa34f4140424db16b92a47dcffd6d1f312eb8b5f3b267f7404e2680' },
  'darwin-arm64': { asset: 'macOS-arm64', sha256: 'f9dc64635a5b62fbd7ad95db73268bbb8912255ac516d65d37bf7af22fcb8ffe' },
  'win32-x64': { asset: 'windows-x64', sha256: '7b76bc5c32c0d7c5984efdc2a8a32697cf1e8a43bc55176fbf9869c0ee995130' },
  'win32-arm64': { asset: 'windows-arm64', sha256: '1abbeb3a2ce06e9b80e75bb888dce959b6c73bdb11ccc670a01a71d64f4422a5' },
  'linux-x64': { asset: 'ubuntu-x64', sha256: 'cca76aa31ad9e835e771ee7f55b73934777fbd8d16757a10d307ba06de860901' },
};

// The source of the GPL code in the bundled git, attached to every release
// (git-source-<tag>.tar) so it sits next to the installers: git itself
// (macOS and Linux, built unpatched from this tag), Git for Windows (the
// MinGit in the Windows builds) and dugite-native's build scripts.
const SOURCES = [
  { file: 'git-v2.53.0.tar.gz', url: 'https://github.com/git/git/archive/refs/tags/v2.53.0.tar.gz' },
  {
    file: 'git-for-windows-v2.53.0.windows.4.tar.gz',
    url: 'https://github.com/git-for-windows/git/archive/refs/tags/v2.53.0.windows.4.tar.gz',
  },
  {
    file: `dugite-native-${RELEASE.tag}.tar.gz`,
    url: `https://github.com/desktop/dugite-native/archive/refs/tags/${RELEASE.tag}.tar.gz`,
  },
];

// Git's system-level config on macOS and Linux (electron/git/run.js points
// GIT_CONFIG_SYSTEM here). It keeps the machine's own /etc/gitconfig and
// stores HTTPS passwords with the bundled Git Credential Manager. (run.js
// also sets GCM_INTERACTIVE=never, so GCM shows no sign-in windows of its
// own: git asks Git Octa instead and GCM saves what the user typed.)
const SYSTEM_CONFIG = (platform) => `# Git Octa's system config for its bundled git (written by scripts/fetch-git.mjs).
[include]
\tpath = /etc/gitconfig
[credential]
\thelper = manager
${platform === 'linux' ? '\tcredentialStore = secretservice\n' : ''}[credential "https://dev.azure.com"]
\tuseHttpPath = true
`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendor = path.join(root, 'vendor', 'git');

function targetsFrom(args) {
  if (!args.length) args = [`${process.platform}-${process.arch}`];
  args = args.map((a) => (a === '--all-arches' ? process.platform : a));
  const out = new Set();
  for (const a of args) {
    const matches = Object.keys(TARGETS).filter((t) => t === a || t.startsWith(`${a}-`));
    if (!matches.length) throw new Error(`No bundled git for ${a}. Known targets: ${Object.keys(TARGETS).join(', ')}`);
    matches.forEach((m) => out.add(m));
  }
  return [...out];
}

async function fetchTarget(target) {
  const { asset, sha256 } = TARGETS[target];
  const dest = path.join(vendor, target);
  const stamp = path.join(dest, '.git-octa-release');
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === `${RELEASE.tag} ${sha256}`) {
    console.log(`${target}: already at ${RELEASE.tag}`);
    return;
  }
  const name = `dugite-native-${RELEASE.build}-${asset}.tar.gz`;
  const url = `https://github.com/desktop/dugite-native/releases/download/${RELEASE.tag}/${name}`;
  console.log(`${target}: downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${target}: download failed (${res.status} ${res.statusText})`);
  const data = Buffer.from(await res.arrayBuffer());
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== sha256)
    throw new Error(`${target}: checksum mismatch for ${name}\n  expected ${sha256}\n  got      ${actual}`);

  // Unpack next to the destination, then swap it in, so a failed run never
  // leaves a half-extracted git behind.
  const staging = `${dest}.partial`;
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(staging, name), data);
  // Relative paths and cwd: GNU tar on Windows reads "C:\..." as a remote host.
  const tar = spawnSync('tar', ['-xzf', name], { cwd: staging, stdio: 'inherit' });
  if (tar.error || tar.status !== 0)
    throw new Error(`${target}: tar failed${tar.error ? `: ${tar.error.message}` : ''}`);
  fs.rmSync(path.join(staging, name));

  // On Windows the bundled MinGit's own etc/gitconfig already sets
  // credential.helper = manager.
  if (!target.startsWith('win32-'))
    fs.writeFileSync(path.join(staging, 'etc', 'gitconfig'), SYSTEM_CONFIG(target.split('-')[0]));
  fs.writeFileSync(path.join(staging, '.git-octa-release'), `${RELEASE.tag} ${sha256}\n`);

  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(staging, dest);
  console.log(`${target}: git ${RELEASE.tag} in ${path.relative(root, dest)}`);
}

async function fetchSource(outDir) {
  const name = `git-source-${RELEASE.tag}.tar`;
  const staging = fs.mkdtempSync(path.join(path.resolve(outDir), '.git-source-'));
  try {
    for (const { file, url } of SOURCES) {
      console.log(`source: downloading ${url}`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`source: download failed for ${url} (${res.status} ${res.statusText})`);
      fs.writeFileSync(path.join(staging, file), Buffer.from(await res.arrayBuffer()));
    }
    fs.writeFileSync(
      path.join(staging, 'README.txt'),
      `Source code of the git bundled in Git Octa (dugite-native ${RELEASE.tag}).\n\n` +
        SOURCES.map(({ file, url }) => `${file}\n  from ${url}\n`).join('') +
        '\nGit and Git for Windows are licensed under GPL-2.0-only. See THIRD_PARTY_NOTICES.md in the app.\n',
    );
    const tar = spawnSync('tar', ['-cf', path.join('..', name), ...SOURCES.map((s) => s.file), 'README.txt'], {
      cwd: staging,
      stdio: 'inherit',
    });
    if (tar.error || tar.status !== 0)
      throw new Error(`source: tar failed${tar.error ? `: ${tar.error.message}` : ''}`);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  console.log(`source: ${path.join(outDir, name)}`);
}

try {
  const args = process.argv.slice(2);
  if (args[0] === '--source') {
    if (!args[1]) throw new Error('Usage: node scripts/fetch-git.mjs --source <dir>');
    await fetchSource(args[1]);
  } else {
    for (const t of targetsFrom(args)) await fetchTarget(t);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
