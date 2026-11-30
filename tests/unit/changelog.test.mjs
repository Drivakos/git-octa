// scripts/changelog.mjs: parsing CHANGELOG.md, refusing entries that read
// like code or a vulnerability, cutting a release and the website's JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, lint, release, notes, forWebsite } from '../../scripts/changelog.mjs';

const SAMPLE = `# Changelog

- an intro bullet, not an entry

## Unreleased

### New

- Pick a color for each tab group.

## 1.0.0 - 2026-01-02

### Fixed

- Pull works again
  after a failed fetch.

### Security

- Security improvements.
`;

test('parses versions, sections and wrapped entries', () => {
  const r = parse(SAMPLE);
  assert.deepEqual(
    r.map((x) => [x.version, x.date]),
    [
      ['Unreleased', null],
      ['1.0.0', '2026-01-02'],
    ],
  );
  assert.deepEqual(r[1].sections[0], { title: 'Fixed', items: ['Pull works again after a failed fetch.'] });
  assert.deepEqual(lint(r), []);
});

test('rejects unknown headings and malformed versions', () => {
  assert.throws(() => parse('## 1.0 - 2026-01-01\n'), /expected/);
  assert.throws(() => parse('## 1.0.0 - 2026-01-01\n\n### Changed\n'), /isn't one of/);
});

test('refuses entries that mention code or vulnerability details', () => {
  const bad = (item, section = 'Fixed') => lint(parse(`## 1.0.0 - 2026-01-01\n\n### ${section}\n\n- ${item}\n`));
  assert.match(bad('Fixed a crash in electron/git/run.js')[0], /source/);
  assert.match(bad('Reverted 3f9a2c1d')[0], /commit hash/);
  assert.match(bad('checkForUpdates() no longer throws')[0], /function call/);
  assert.match(bad('Closed an XSS hole in pull request bodies')[0], /vulnerability/);
  assert.match(bad('Tokens are stored safely', 'Security')[0], /Security improvements/);
  assert.deepEqual(bad('Run `git-octa .` in a terminal'), []);
});

test('release moves Unreleased under the version, once', () => {
  const out = release(SAMPLE, '1.1.0', '2026-02-03');
  const r = parse(out);
  assert.deepEqual(r[0], { version: 'Unreleased', date: null, sections: [] });
  assert.equal(r[1].version, '1.1.0');
  assert.deepEqual(r[1].sections[0].items, ['Pick a color for each tab group.']);
  assert.equal(release(out, '1.1.0', '2026-02-04'), out);
  assert.throws(() => release(out, '1.2.0', '2026-02-05'), /Nothing under Unreleased/);
});

test('a CRLF changelog (a Windows checkout) reads the same, and its release keeps CRLF', () => {
  const crlf = SAMPLE.replace(/\n/g, '\r\n');
  assert.deepEqual(parse(crlf), parse(SAMPLE));
  const out = release(crlf, '1.1.0', '2026-02-03');
  assert.equal(out, release(SAMPLE, '1.1.0', '2026-02-03').replace(/\n/g, '\r\n'));
  assert.deepEqual(parse(out)[0], { version: 'Unreleased', date: null, sections: [] });
});

test('notes and the website JSON leave Unreleased out', () => {
  const r = parse(SAMPLE);
  assert.equal(
    notes(r, '1.0.0'),
    '### Fixed\n\n- Pull works again after a failed fetch.\n\n### Security\n\n- Security improvements.\n',
  );
  assert.deepEqual(
    forWebsite(r).releases.map((x) => x.version),
    ['1.0.0'],
  );
});

test("the repository's CHANGELOG.md passes", () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'CHANGELOG.md');
  assert.deepEqual(lint(parse(fs.readFileSync(file, 'utf8'))), []);
});
