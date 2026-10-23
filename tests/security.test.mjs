// IPC senders and web permissions (electron/security.js).
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const { PAGE, isAppPage, trustedSender, allowPermission } = require(APP + '/electron/security.js');

const page = pathToFileURL(PAGE).href;

describe('isAppPage', () => {
  test("the app's page, with or without a hash or query", () => {
    assert.equal(PAGE, path.join(APP, 'dist', 'index.html'));
    assert.ok(isAppPage(page));
    assert.ok(isAppPage(page + '#/repo'));
    assert.ok(isAppPage(page + '?x=1'));
  });

  test('other pages, files and schemes', () => {
    for (const url of [
      pathToFileURL(path.join(APP, 'dist', 'other.html')).href,
      pathToFileURL(path.join(APP, 'index.html')).href,
      pathToFileURL(path.join(APP, 'dist', 'index.html', '..', '..', 'evil', 'index.html')).href,
      'https://example.com/dist/index.html',
      'http://localhost/index.html',
      'data:text/html,<p>hi</p>',
      'about:blank',
      'not a url',
      '',
      undefined,
    ])
      assert.equal(isAppPage(url), false, url);
  });
});

describe('trustedSender', () => {
  const webContents = {};
  const win = { webContents, isDestroyed: () => false };
  const frame = (url, parent = null) => ({ url, parent });

  test("the main frame of the app's window, showing its page", () => {
    assert.ok(trustedSender({ sender: webContents, senderFrame: frame(page) }, win));
  });

  test('a sub frame, another page, another window, or no window', () => {
    const top = frame(page);
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame(page, top) }, win), false);
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame('https://example.com/') }, win), false);
    assert.equal(trustedSender({ sender: webContents, senderFrame: null }, win), false);
    assert.equal(trustedSender({ sender: {}, senderFrame: frame(page) }, win), false);
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame(page) }, null), false);
    const closed = { webContents, isDestroyed: () => true };
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame(page) }, closed), false);
  });
});

describe('allowPermission', () => {
  test("notifications for the app's page", () => {
    assert.ok(allowPermission('notifications', page));
  });

  test('every other permission, and notifications for any other page', () => {
    for (const p of ['media', 'geolocation', 'clipboard-read', 'openExternal', 'fullscreen', 'hid', 'usb', 'unknown'])
      assert.equal(allowPermission(p, page), false, p);
    assert.equal(allowPermission('notifications', 'https://example.com/'), false);
    assert.equal(allowPermission('notifications', undefined), false);
  });
});
