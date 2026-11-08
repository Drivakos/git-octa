// @ts-check
// Font families for Preferences > Editor, each marked monospace or not
// (fontconfig's spacing: 100 mono, 90 dual-width). Null without fontconfig;
// the page then asks Chromium.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileP = promisify(execFile);

async function list() {
  const [r, match] = await Promise.all([
    execFileP('fc-list', ['--format', '%{family[0]}\t%{spacing}\n'], { encoding: 'utf8' }).catch(() => null),
    execFileP('fc-match', ['monospace', '--format', '%{family[0]}'], { encoding: 'utf8' }).catch(() => null),
  ]);
  if (!r?.stdout) return null;
  /** @type {Map<string, boolean>} */
  const fonts = new Map();
  for (const line of r.stdout.split('\n')) {
    const [family, spacing] = line.split('\t');
    if (!family) continue;
    const mono = spacing === '100' || spacing === '90';
    fonts.set(family, fonts.get(family) || mono);
  }
  return {
    fonts: [...fonts].map(([family, mono]) => ({ family, mono })).sort((a, b) => a.family.localeCompare(b.family)),
    monospace: match?.stdout.trim() || null,
  };
}

module.exports = { list };
