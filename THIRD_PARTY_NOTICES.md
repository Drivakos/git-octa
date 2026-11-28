# Third-party notices

Git Octa is MIT licensed (see [LICENSE](LICENSE)). The installers also
contain the third-party software below, each under its own license. The full
license texts are in [licenses/](licenses), which the installers ship next to
this file.

## Bundled git

Git Octa ships a git build from GitHub's
[dugite-native](https://github.com/desktop/dugite-native) release
[v2.53.0-4](https://github.com/desktop/dugite-native/releases/tag/v2.53.0-4)
(downloaded and checksum-checked by `scripts/fetch-git.mjs`). Git Octa runs
it as a separate program; none of its code is linked into Git Octa.

| Component | Version | License | Source |
|---|---|---|---|
| Git | 2.53.0 | GPL-2.0-only ([text](licenses/git-COPYING.txt)) | <https://github.com/git/git/tree/v2.53.0> |
| Git LFS | 3.7.1 | MIT ([text](licenses/git-lfs-LICENSE.md)) | <https://github.com/git-lfs/git-lfs/tree/v3.7.1> |
| Git Credential Manager | 2.9.0 | MIT ([text](licenses/git-credential-manager-LICENSE.txt)) | <https://github.com/git-ecosystem/git-credential-manager/tree/v2.9.0> |

On Windows, git is Git for Windows' MinGit, which also contains libraries
such as curl, OpenSSL, OpenSSH, PCRE2 and zlib. Their license texts ship
inside the bundle itself (`git/LICENSE.txt`, `git/mingw64/share/licenses/`
and `git/usr/share/licenses/`). Source:
<https://github.com/git-for-windows/git>.

### Source code

Every Git Octa release at <https://github.com/Drivakos/git-octa/releases>
(and, up to 0.12.2, <https://github.com/Drivakos/git-octa-releases/releases>)
has the source of
this git attached next to the installers, as `git-source-v2.53.0-4.tar`. It
holds git 2.53.0 (built unpatched for macOS and Linux), Git for Windows
2.53.0.windows.4 (the MinGit in the Windows builds) and the dugite-native
scripts that build them.

**Written offer.** For at least three years after we last distribute a
version of Git Octa, we will give anyone who asks a complete machine-readable
copy of the corresponding source code of every GPL-licensed program in that
version's installers, including the other GPL components of MinGit, for no
more than our cost of physically performing the distribution. Write to
<help@gitocta.com>.

## Bundled in the app's interface

| Component | Version | License |
|---|---|---|
| React, React DOM | 19.3.0 | MIT ([text](licenses/react-LICENSE.txt), [text](licenses/react-dom-LICENSE.txt)) |
| scheduler | 0.28.0 | MIT ([text](licenses/scheduler-LICENSE.txt)) |
| highlight.js | 11.11.1 | BSD-3-Clause ([text](licenses/highlight.js-LICENSE.txt)) |
| [DOMPurify](https://github.com/cure53/DOMPurify) (Cure53) | 3.4.17 | MPL-2.0 OR Apache-2.0, used under Apache-2.0 ([text](licenses/dompurify-LICENSE.txt)) |
| [Feather](https://github.com/feathericons/feather) icons (some icon paths in `src/icons.jsx` are adapted from them) | 4.29.2 | MIT ([text](licenses/feather-icons-LICENSE.txt)) |

## In-app updates

The main process uses [electron-updater](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater)
to download and install new releases. It ships in `app.asar` with the
packages it uses. All license texts are in
[one file](licenses/electron-updater-LICENSES.txt).

| Component | Version | License |
|---|---|---|
| electron-updater | 6.8.9 | MIT |
| builder-util-runtime | 9.7.0 | MIT |
| fs-extra, jsonfile, universalify | 10.1.0, 6.2.1, 2.0.1 | MIT |
| graceful-fs | 4.2.11 | ISC |
| js-yaml | 4.3.2 | MIT |
| argparse | 2.0.1 | Python-2.0 |
| lazy-val | 1.0.5 | MIT |
| lodash.escaperegexp, lodash.isequal | 4.1.2, 4.5.0 | MIT |
| semver | 7.7.4 | ISC |
| tiny-typed-emitter | 2.1.0 | MIT |
| debug, ms | 4.4.3, 2.1.3 | MIT |
| sax | 1.6.1 | BlueOak-1.0.0 |

## Electron

Git Octa runs on [Electron](https://www.electronjs.org/) (MIT), which
includes Chromium and Node.js. Their notices ship with every installer as
`LICENSE.electron.txt` and `LICENSES.chromium.html` (on macOS, in the app's
`Contents/Resources`).
