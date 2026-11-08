// Error reports (Preferences > Privacy) against a mock Sentry.
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

const h = useApp();
const { run, never, waitFor, shot, openPrefs } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test('Privacy: nothing offered while reports are off; a fetch that fails on the network offers Report…, whose dialog shows scrubbed data and sends it', async () => {
  // Preferences > Privacy: no report while Report errors is off; with it on, a
  // fetch that fails on the network offers Report…, whose dialog shows the
  // exact data and sends it (to a local stand-in for Sentry, GITOCTA_REPORT_DSN).
  {
    const reports = [];
    const sentry = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        reports.push({ url: req.url, auth: req.headers['x-sentry-auth'], body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
    });
    await new Promise((r) => sentry.listen(port(9476), '127.0.0.1', r));
    gitc(demo, 'remote', 'add', 'broken', 'http://127.0.0.1:9/secret-project.git');
    const fetchAll = async () => {
      await run(`$all('.toast').forEach((t) => t.click())`);
      await run(`document.querySelector('.tool-caret').click()`);
      await waitFor(`$t('.context-menu button', 'Fetch All')`, 'pull menu');
      await run(`$click('.context-menu button', 'Fetch All')`);
      await waitFor(`$t('.toast.error', "Fetch failed for 'broken'")`, 'fetch failed');
    };
    await fetchAll();
    await never(`$t('.toast.error .toast-action', 'Report')`, 'Report offered while reports are off', 300);

    await openPrefs('Privacy');
    await waitFor(`document.querySelector('[data-test=report-enabled]:not(:disabled)')`, 'privacy page');
    await run(`document.querySelector('[data-test=report-enabled]').click()`);
    await waitFor(`document.querySelector('[data-test=report-choose]:not(:disabled)')?.checked`, 'reports on');
    await shot('75-privacy-prefs');
    await run(`$click('.pref-exit')`);

    await fetchAll();
    await waitFor(`$t('.toast.error .toast-action', 'Report')`, 'Report… on the error');
    await run(`$click('.toast.error .toast-action', 'Report')`);
    await waitFor(`document.querySelector('.report [data-test=report-field-error]')`, 'report dialog');
    await run(`document.querySelector('[data-test=report-data-toggle]').click()`);
    await waitFor(
      `document.querySelector('[data-test=report-data]')?.textContent.includes('GitNetworkError')`,
      'exact data',
    );
    const shown = await run(`return document.querySelector('.report').textContent`);
    if (/secret-project|ada@example\.com/.test(shown) || !shown.includes('http://127.0.0.1:9/…'))
      throw new Error('report not scrubbed: ' + shown);
    await shot('76-report-dialog');
    await run(`document.querySelector('[data-test=report-send]').click()`);
    await waitFor(`$t('.toast', 'Report sent')`, 'report sent');
    if (reports.length !== 1 || reports[0].url !== '/api/1/envelope/' || !/sentry_key=testkey/.test(reports[0].auth))
      throw new Error('report request ' + JSON.stringify(reports));
    const event = JSON.parse(reports[0].body.split('\n')[2]);
    if (event.exception.values[0].type !== 'GitNetworkError' || /secret-project/.test(reports[0].body))
      throw new Error('report body ' + reports[0].body);
    await run(`$all('.toast').forEach((t) => t.click())`);

    await openPrefs('Privacy');
    await waitFor(`document.querySelector('[data-test=report-enabled]')`, 'privacy page');
    await run(`document.querySelector('[data-test=report-enabled]').click()`);
    await waitFor(`document.querySelector('[data-test=report-choose]:disabled')`, 'reports off');
    await run(`$click('.pref-exit')`);
    gitc(demo, 'remote', 'remove', 'broken');
    sentry.close();
  }
});
