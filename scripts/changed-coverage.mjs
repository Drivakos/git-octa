// Every line a change adds to electron/ or src/ must run in a test.
//
//   node scripts/changed-coverage.mjs <base>
//
// Reads the coverage of `npm run test:coverage` (or a CI run with
// NODE_V8_COVERAGE set, then `c8 report`) and the diff from <base> to HEAD.
// Lines that aren't code (comments, blank lines, a lone brace) don't count.
// A changed file that no test loads fails as a whole. Exits 1 when any added
// line never ran, listing each one (as annotations on GitHub Actions).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FINAL = path.join(ROOT, 'tests', '.out', 'coverage', 'coverage-final.json');
const OURS = /^(electron|src)\/.*\.(js|mjs|jsx)$/;

// The new-side line numbers each file gets in a `git diff --unified=0`.
export function addedLines(diff) {
  const out = {};
  let file = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6) : null;
      continue;
    }
    const hunk = file && /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (!count) continue;
    out[file] ??= [];
    for (let n = start; n < start + count; n++) out[file].push(n);
  }
  return out;
}

// `lineHits(file)`: {line: times run} for the code lines of a file the tests
// loaded, or null if none did. Returns the added code lines that never ran,
// or 'not loaded', per file.
export function uncoveredLines(changed, lineHits) {
  const out = {};
  for (const [file, lines] of Object.entries(changed)) {
    const hits = lineHits(file);
    if (!hits) {
      out[file] = 'not loaded';
      continue;
    }
    const missed = lines.filter((n) => hits[n] === 0);
    if (missed.length) out[file] = missed;
  }
  return out;
}

function main([base]) {
  if (!base) throw new Error('usage: node scripts/changed-coverage.mjs <base>');
  if (!fs.existsSync(FINAL)) throw new Error('No coverage yet: run `npm run test:coverage`.');

  // c8's own reporting library merges a file's copies (unit tests, and the
  // interface's bundle mapped back to src/).
  const libCoverage = createRequire(createRequire(import.meta.url).resolve('c8'))('istanbul-lib-coverage');
  const map = libCoverage.createCoverageMap({});
  const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
  for (const [file, data] of Object.entries(JSON.parse(fs.readFileSync(FINAL, 'utf8'))))
    if (OURS.test(rel(file))) map.addFileCoverage(data);
  const byRel = new Map(map.files().map((f) => [rel(f), f]));

  const diff = execFileSync(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--unified=0',
      '--no-color',
      '--diff-filter=d',
      `${base}...HEAD`,
      '--',
      'electron',
      'src',
    ],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const changed = Object.fromEntries(Object.entries(addedLines(diff)).filter(([f]) => OURS.test(f)));
  const missed = uncoveredLines(changed, (f) =>
    byRel.has(f) ? map.fileCoverageFor(byRel.get(f)).getLineCoverage() : null,
  );

  const total = Object.values(changed).reduce((n, l) => n + l.length, 0);
  const files = Object.keys(missed);
  if (!files.length) {
    console.log(`Every added line in electron/ and src/ runs in a test (${total} lines checked).`);
    return 0;
  }
  const annotate = !!process.env.GITHUB_ACTIONS;
  console.log('Added lines no test runs:');
  for (const file of files) {
    if (missed[file] === 'not loaded') {
      console.log(`  ${file}: no test loads this file`);
      if (annotate) console.log(`::error file=${file},line=1::No test loads this file`);
      continue;
    }
    console.log(`  ${file}: ${missed[file].join(', ')}`);
    if (annotate) for (const n of missed[file]) console.log(`::error file=${file},line=${n}::No test runs this line`);
  }
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
