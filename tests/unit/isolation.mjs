// Loaded before every unit test file (npm run test:unit): a unit test starts
// no process and opens no socket. A test that needs either is an integration
// test and belongs in tests/integration/.
//
// Each attempt throws, and the file fails on exit even when the code under
// test caught the error, so a test can't pass by accident.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const seen = [];
const refuse = (what) =>
  function () {
    const err = new Error(`A unit test tried to ${what}; move the test to tests/integration/.`);
    seen.push(err.stack);
    throw err;
  };

const childProcess = require('node:child_process');
for (const fn of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  childProcess[fn] = refuse(`start a process (child_process.${fn})`);
}
const net = require('node:net');
net.Server.prototype.listen = refuse('open a server');
net.Socket.prototype.connect = refuse('open a connection');

process.on('exit', () => {
  if (!seen.length) return;
  console.error(seen.join('\n\n'));
  process.exitCode = 1;
});
