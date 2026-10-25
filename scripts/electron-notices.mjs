// electron-builder hooks that ship Electron's and Chromium's license notices
// with every build (THIRD_PARTY_NOTICES.md promises them).
//
// They come from the Electron package electron-builder itself unpacked, so
// they always match the Electron inside the app. On Windows and Linux,
// electron-builder keeps them in the app folder (LICENSE renamed to
// LICENSE.electron.txt). On macOS it deletes them when it builds the .app,
// so afterExtract copies them into the app's Resources first.
import fs from 'node:fs';
import path from 'node:path';

const NOTICES = ['LICENSE.electron.txt', 'LICENSES.chromium.html'];
const isMac = (platform) => platform === 'darwin' || platform === 'mas';

export async function afterExtract({ appOutDir, electronPlatformName, packager }) {
  if (!isMac(electronPlatformName)) return;
  // Still Electron.app here; electron-builder renames it to the product name later.
  const resources = path.join(appOutDir, packager.info.framework.distMacOsAppName, 'Contents', 'Resources');
  fs.copyFileSync(path.join(appOutDir, 'LICENSE'), path.join(resources, 'LICENSE.electron.txt'));
  fs.copyFileSync(path.join(appOutDir, 'LICENSES.chromium.html'), path.join(resources, 'LICENSES.chromium.html'));
}

// Fails the build rather than ship an app without the notices.
export async function afterPack({ appOutDir, electronPlatformName, packager }) {
  const dir = isMac(electronPlatformName)
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : appOutDir;
  const missing = NOTICES.filter((name) => !(fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.size > 0));
  if (missing.length) throw new Error(`The build is missing ${missing.join(' and ')} in ${dir}`);
}
