// The Pull menu and cancelling a stuck fetch.
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test('Pull dropdown offers fetch and the three pull modes', async () => {
  await run(`document.querySelector('.tool-caret').click()`);
  await waitFor(`$t('.context-menu button', 'Pull (rebase)')`, 'pull menu');
  await shot('07-pull-menu');
  await key('Escape');
});

test('a fetch stuck on ssh shows Cancel in the status bar, which stops it', async () => {
  {
    // A fetch stuck on an ssh that never answers: Cancel in the status bar stops it.
    gitc(demo, 'remote', 'add', 'hung', 'ssh://example.invalid/x');
    gitc(demo, 'config', 'core.sshCommand', 'sleep 3138 #');
    await run(`document.querySelector('.tool-caret').click()`);
    await waitFor(`$t('.context-menu button', 'Fetch All')`, 'pull menu');
    await run(`$click('.context-menu button', 'Fetch All')`);
    await waitFor(`$t('.statusbar .sb-cancel', 'Cancel')`, 'Cancel in the status bar');
    await shot('07b-cancel-fetch');
    await run(`$click('.statusbar .sb-cancel', 'Cancel')`);
    await waitFor(
      `$t('.toast, .sb-note', 'Cancelled') && !document.querySelector('.statusbar .spinner')`,
      'fetch cancelled',
    );
    gitc(demo, 'config', '--unset', 'core.sshCommand');
    gitc(demo, 'remote', 'remove', 'hung');
  }
});
