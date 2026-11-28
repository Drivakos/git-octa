// electron-builder hook that checks every build ships Electron's and
// Chromium's license notices (THIRD_PARTY_NOTICES.md promises them).
//
// electron-builder (26.18 and later) keeps them from the Electron it unpacked,
// so they always match the Electron inside the app: on Windows and Linux in the
// app folder (LICENSE renamed to LICENSE.electron.txt), on macOS in the app's
// Resources.
import fs from 'node:fs';
import path from 'node:path';

const NOTICES = ['LICENSE.electron.txt', 'LICENSES.chromium.html'];
const isMac = (platform) => platform === 'darwin' || platform === 'mas';

// Fails the build rather than ship an app without the notices.
export async function afterPack({ appOutDir, electronPlatformName, packager }) {
  const dir = isMac(electronPlatformName)
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : appOutDir;
  const missing = NOTICES.filter((name) => !(fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.size > 0));
  if (missing.length) throw new Error(`The build is missing ${missing.join(' and ')} in ${dir}`);
}
