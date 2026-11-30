// scripts/changed-coverage.mjs: which lines a change adds, which of them no
// test runs, and the pull request comment that reports it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addedCoverage, addedLines, commentBody, percent, uncoveredLines } from '../../scripts/changed-coverage.mjs';

const DIFF = `diff --git a/electron/a.js b/electron/a.js
index 1111111..2222222 100644
--- a/electron/a.js
+++ b/electron/a.js
@@ -3,0 +4,2 @@ function a() {
+  one();
+  two();
@@ -10 +12 @@ function b() {
-  old();
+  replaced();
diff --git a/src/gone.js b/src/gone.js
deleted file mode 100644
--- a/src/gone.js
+++ /dev/null
@@ -1,2 +0,0 @@
-x();
-y();
diff --git a/src/new.jsx b/src/new.jsx
new file mode 100644
--- /dev/null
+++ b/src/new.jsx
@@ -0,0 +1 @@
+export const New = () => null;
diff --git a/src/only-removed.js b/src/only-removed.js
--- a/src/only-removed.js
+++ b/src/only-removed.js
@@ -5 +4,0 @@
-gone();
`;

test('addedLines: the new-side lines of each hunk, per file', () => {
  assert.deepEqual(addedLines(DIFF), {
    'electron/a.js': [4, 5, 12],
    'src/new.jsx': [1],
  });
});

test('addedLines: a hunk header without a count adds one line', () => {
  assert.deepEqual(addedLines('+++ b/src/x.js\n@@ -1 +7 @@\n+x();\n'), { 'src/x.js': [7] });
});

test('addedLines: paths with spaces and an empty diff', () => {
  assert.deepEqual(addedLines('+++ b/src/a b.js\n@@ -0,0 +1,1 @@\n+a();\n'), { 'src/a b.js': [1] });
  assert.deepEqual(addedLines(''), {});
});

test('uncoveredLines: only executable added lines that never ran', () => {
  const lines = { 'electron/a.js': { 4: 3, 5: 0, 7: 0 } };
  const out = uncoveredLines({ 'electron/a.js': [4, 5, 6, 12] }, (f) => lines[f] ?? null);
  // 6 and 12 aren't executable (a comment, a closing brace); 7 isn't changed.
  assert.deepEqual(out, { 'electron/a.js': [5] });
});

test('uncoveredLines: a changed file no test loads is uncovered as a whole', () => {
  assert.deepEqual(
    uncoveredLines({ 'src/new.jsx': [1, 2] }, () => null),
    { 'src/new.jsx': 'not loaded' },
  );
});

test('uncoveredLines: everything covered is an empty result', () => {
  assert.deepEqual(
    uncoveredLines({ 'src/a.js': [1] }, () => ({ 1: 1 })),
    {},
  );
});

test('addedCoverage: counts executable added lines; a file no test loads counts every added line as missed', () => {
  const hits = { 'electron/a.js': { 4: 3, 5: 0, 7: 0 } };
  const out = addedCoverage({ 'electron/a.js': [4, 5, 6], 'src/new.jsx': [1, 2] }, (f) => hits[f] ?? null);
  assert.deepEqual(out, {
    covered: 1,
    total: 4,
    missed: { 'electron/a.js': [5], 'src/new.jsx': 'not loaded' },
  });
  assert.deepEqual(
    addedCoverage({}, () => null),
    { covered: 0, total: 0, missed: {} },
  );
});

test('percent: rounds down, so a single missed line never shows as 100%', () => {
  assert.equal(percent(1999, 2000), '99.95%');
  assert.equal(percent(99999, 100000), '99.99%');
  assert.equal(percent(3, 3), '100%');
  assert.equal(percent(0, 0), '100%');
  assert.equal(percent(9829, 10000, 1), '98.2%');
});

test('commentBody: every added line tested', () => {
  const body = commentBody({ covered: 42, total: 42, missed: {} }, { covered: 982, total: 1000, files: 120 });
  assert.ok(body.startsWith('<!-- coverage -->\n'), 'the marker CI finds the comment by');
  assert.match(body, /\| Added lines that run in a test \| ✅ \*\*100%\*\* \(42 of 42\) \|/);
  assert.match(body, /\| Whole app \(the 120 files the tests load\) \| 98\.2% of lines \|/);
  assert.doesNotMatch(body, /Lines no test runs/);
});

test('commentBody: missed lines are listed per file, and the check fails', () => {
  const body = commentBody(
    { covered: 40, total: 43, missed: { 'electron/a.js': [5, 9], 'src/new.jsx': 'not loaded' } },
    { covered: 1, total: 3, files: 2 },
  );
  assert.match(body, /\| ❌ \*\*93\.02%\*\* \(40 of 43\) \|/);
  assert.match(body, /must be 100%/);
  assert.match(body, /- `electron\/a\.js`: lines 5, 9\n- `src\/new\.jsx`: no test loads this file/);
});

test('commentBody: a change that adds no code to electron/ or src/', () => {
  const body = commentBody({ covered: 0, total: 0, missed: {} }, { covered: 5, total: 10, files: 1 });
  assert.match(body, /\| ✅ No added code in `electron\/` or `src\/` \|/);
});
