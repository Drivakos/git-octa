// IPC senders and web permissions (electron/security.js).
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const { PAGE_URL, isAppPage, distFile, trustedSender, allowPermission } = require(APP + '/electron/security.js');

const page = PAGE_URL;
const dist = path.join(APP, 'dist');

describe('isAppPage', () => {
  test("the app's page, with or without a hash or query", () => {
    assert.equal(PAGE_URL, 'app://git-octa/index.html');
    assert.ok(isAppPage(page));
    assert.ok(isAppPage(page + '#/repo'));
    assert.ok(isAppPage(page + '?x=1'));
  });

  test('other pages, hosts and schemes, including the page as a file', () => {
    for (const url of [
      'app://git-octa/other.html',
      'app://evil/index.html',
      'app://git-octa/assets/index.html',
      pathToFileURL(path.join(dist, 'index.html')).href,
      'https://git-octa/index.html',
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

describe('distFile', () => {
  test('app://git-octa/ paths map into dist/', () => {
    assert.equal(distFile('app://git-octa/index.html'), path.join(dist, 'index.html'));
    assert.equal(distFile('app://git-octa/assets/index-x.js?v=1#h'), path.join(dist, 'assets', 'index-x.js'));
    assert.equal(distFile('app://git-octa/assets/a%20b.png'), path.join(dist, 'assets', 'a b.png'));
    // The URL parser resolves dot segments before they get here: still in dist/.
    assert.equal(distFile('app://git-octa/../package.json'), path.join(dist, 'package.json'));
    assert.equal(distFile('app://git-octa/%2e%2e/package.json'), path.join(dist, 'package.json'));
  });

  test('nothing outside dist/, from another host or another scheme', () => {
    for (const url of [
      'app://git-octa/assets/%2e%2e%2f%2e%2e%2fpackage.json',
      'app://git-octa/..%5c..%5cpackage.json',
      'app://git-octa/',
      'app://evil/index.html',
      'file:///etc/passwd',
      'not a url',
    ])
      assert.equal(distFile(url), null, url);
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
