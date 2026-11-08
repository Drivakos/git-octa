// The coverage report of `npm run test:coverage`: what the tests ran of
// electron/ and src/, from c8's coverage-final.json. The interface's coverage
// comes from its bundle, mapped back to src/ (tests/e2e/harness.mjs).
//
// Writes tests/.out/coverage/index.html and uncovered-functions.json, and
// prints a summary, the least covered files and the files no test loads.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, 'tests', '.out', 'coverage');
// c8's own reporting libraries.
const require = createRequire(createRequire(import.meta.url).resolve('c8'));
const libCoverage = require('istanbul-lib-coverage');
const libReport = require('istanbul-lib-report');
const reports = require('istanbul-reports');

const OURS = /^(electron|src)\//;
const SOURCE = /\.(js|mjs|jsx)$/;
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

const final = path.join(DIR, 'coverage-final.json');
if (!fs.existsSync(final)) {
  console.error('No coverage yet: run `npm run test:coverage`.');
  process.exit(1);
}
const all = JSON.parse(fs.readFileSync(final, 'utf8'));
const map = libCoverage.createCoverageMap({});
for (const [file, data] of Object.entries(all)) if (OURS.test(rel(file))) map.addFileCoverage(data);

const walk = (d) =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name);
    return e.isDirectory() ? walk(p) : SOURCE.test(e.name) ? [p] : [];
  });
const sources = ['electron', 'src'].flatMap((d) => walk(path.join(ROOT, d)));
const covered = new Set(map.files());
const neverLoaded = sources.filter((f) => !covered.has(f));

const context = libReport.createContext({ dir: DIR, coverageMap: map, defaultSummarizer: 'nested' });
reports.create('html', { skipEmpty: false }).execute(context);
reports.create('json-summary').execute(context);

// A src/ file can come twice, from the unit tests and from the bundle's source
// map, with slightly different function locations. Lines merge cleanly; a
// function counts once per name and first line, run if either copy ran.
const functionsOf = (fc) => {
  const fns = new Map();
  for (const [k, fn] of Object.entries(fc.fnMap)) {
    const key = `${fn.name}:${fn.loc.start.line}`;
    fns.set(key, (fns.get(key) ?? 0) + fc.f[k]);
  }
  return fns;
};
const pctOf = (covered, total) => (total ? Math.round((covered / total) * 10000) / 100 : 100);

const rows = map.files().map((f) => {
  const fc = map.fileCoverageFor(f);
  const lines = fc.toSummary().lines;
  const fns = functionsOf(fc);
  const missed = [...fns].filter(([, n]) => !n).map(([k]) => k);
  return { file: rel(f), lines, fns: { total: fns.size, covered: fns.size - missed.length }, missed };
});
const sum = (k, field) => rows.reduce((n, r) => n + r[k][field], 0);
const lines = { covered: sum('lines', 'covered'), total: sum('lines', 'total') };
const fns = { covered: sum('fns', 'covered'), total: sum('fns', 'total') };
const show = (x) => `${pctOf(x.covered, x.total)}% (${x.covered}/${x.total})`;
console.log(`Lines ${show(lines)} · Functions ${show(fns)}`);
console.log(`(${rows.length} files loaded by the tests)\n`);

rows.sort((a, b) => a.lines.pct - b.lines.pct);
console.log('Least covered (lines %, functions %):');
for (const r of rows.slice(0, 40))
  console.log(
    `  ${String(r.lines.pct).padStart(6)}  ${String(pctOf(r.fns.covered, r.fns.total)).padStart(6)}  ${r.file}`,
  );
fs.writeFileSync(
  path.join(DIR, 'uncovered-functions.json'),
  JSON.stringify(Object.fromEntries(rows.filter((r) => r.missed.length).map((r) => [r.file, r.missed])), null, 1),
);
if (neverLoaded.length) {
  console.log('\nNo test loads:');
  for (const f of neverLoaded) console.log(`  ${rel(f)}`);
}
console.log(`\nReport: ${rel(path.join(DIR, 'index.html'))}`);
