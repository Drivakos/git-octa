// Regression, fixed in 0.9.0: the OS empties its temp folder while the app runs
// (macOS deletes files older than 3 days), which took the credential helper's
// script and socket with it, so git could no longer ask for a password until
// the app restarted. The next git command now puts them back.
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const askpass = require(path.resolve(import.meta.dirname, '..', '..', 'electron', 'askpass-server.js'));
const prompt = "Password for 'https://x@github.com': ";
let server;
before(async () => {
  server = await askpass.start(
    () => null,
    async (p) => (p.includes('github.com') ? 'connected-token' : null),
  );
});
after(() => server.stop());

test('the next git command puts back a helper the OS deleted, and git gets its answer', async () => {
  fs.rmSync(path.dirname(server.env.GIT_ASKPASS), { recursive: true, force: true });
  const pass = server.grant({ auto: true, command: 'fetch' });
  try {
    assert.ok(fs.existsSync(server.env.GIT_ASKPASS), 'the helper is back');
    if (process.platform === 'win32') return;
    // As git runs it: the script, which reaches the server's socket.
    const value = await new Promise((resolve) =>
      execFile(server.env.GIT_ASKPASS, [prompt], { env: { ...process.env, ...server.env, ...pass.env } }, (err, out) =>
        resolve(err ? `exit ${err.code}` : out.trim()),
      ),
    );
    assert.equal(value, 'connected-token');
  } finally {
    pass.revoke();
  }
});
