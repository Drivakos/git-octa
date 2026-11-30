// Every line a change adds to electron/ or src/ must run in a test.
//
//   node scripts/changed-coverage.mjs <base> [--comment <file>]
//
// Reads the coverage of `npm run test:coverage` (or a CI run with
// NODE_V8_COVERAGE set, then `c8 report`) and the diff from <base> to HEAD.
// Lines that aren't code (comments, blank lines, a lone brace) don't count.
// A changed file that no test loads fails as a whole. Exits 1 when any added
// line never ran, listing each one (as annotations on GitHub Actions).
// --comment writes the pull request comment that reports it, pass or fail.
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

// How many executable added lines ran, out of how many, and the missed ones
// (uncoveredLines). Every added line of a file no test loads counts as missed.
export function addedCoverage(changed, lineHits) {
  let covered = 0;
  let total = 0;
  for (const [file, lines] of Object.entries(changed)) {
    const hits = lineHits(file);
    const code = hits ? lines.filter((n) => hits[n] !== undefined) : lines;
    total += code.length;
    covered += hits ? code.filter((n) => hits[n] > 0).length : 0;
  }
  return { covered, total, missed: uncoveredLines(changed, lineHits) };
}

// Rounded down, so one missed line in a large change never reads 100%.
export function percent(covered, total, decimals = 2) {
  if (covered === total) return '100%';
  const scale = 10 ** decimals;
  // Integers divided once: exact whenever the true result is whole.
  return `${Math.floor((covered * 100 * scale) / total) / scale}%`;
}

// The pull request comment. CI finds its earlier comment by the first line.
export function commentBody({ covered, total, missed }, whole) {
  const files = Object.keys(missed);
  const added = !total
    ? '✅ No added code in `electron/` or `src/`'
    : `${files.length ? '❌' : '✅'} **${percent(covered, total)}** (${covered} of ${total})`;
  const out = [
    '<!-- coverage -->',
    '### Test coverage',
    '',
    '| | |',
    '| --- | --- |',
    `| Added lines that run in a test | ${added} |`,
    `| Whole app (the ${whole.files} files the tests load) | ${percent(whole.covered, whole.total, 1)} of lines |`,
  ];
  if (files.length) {
    out.push('', 'Every line a pull request adds to `electron/` or `src/` must run in a test: this must be 100%.', '');
    out.push('Lines no test runs:', '');
    for (const f of files)
      out.push(
        missed[f] === 'not loaded'
          ? `- \`${f}\`: no test loads this file`
          : `- \`${f}\`: lines ${missed[f].join(', ')}`,
      );
  }
  return out.join('\n') + '\n';
}

function main(args) {
  const at = args.indexOf('--comment');
  const commentFile = at === -1 ? null : args.splice(at, 2)[1];
  const [base] = args;
  if (!base || (at !== -1 && !commentFile))
    throw new Error('usage: node scripts/changed-coverage.mjs <base> [--comment <file>]');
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
  const result = addedCoverage(changed, (f) =>
    byRel.has(f) ? map.fileCoverageFor(byRel.get(f)).getLineCoverage() : null,
  );
  const { missed } = result;
  if (commentFile) {
    const { lines } = map.getCoverageSummary();
    const whole = { covered: lines.covered, total: lines.total, files: map.files().length };
    fs.writeFileSync(commentFile, commentBody(result, whole));
  }

  const files = Object.keys(missed);
  if (!files.length) {
    console.log(`Every added line in electron/ and src/ runs in a test (${result.total} lines checked).`);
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
