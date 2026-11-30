// scripts/changed-coverage.mjs: which lines a change adds, and which of them
// no test runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addedLines, uncoveredLines } from '../../scripts/changed-coverage.mjs';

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
