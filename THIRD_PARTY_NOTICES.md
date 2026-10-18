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

The scripts that build these binaries are in dugite-native at the tag above.
To get the exact source of the bundled git, open an issue on
<https://github.com/Drivakos/git-octa/issues>.

## Bundled in the app's interface

| Component | Version | License |
|---|---|---|
| React, React DOM | 19.3.0 | MIT ([text](licenses/react-LICENSE.txt), [text](licenses/react-dom-LICENSE.txt)) |
| scheduler | 0.28.0 | MIT ([text](licenses/scheduler-LICENSE.txt)) |
| highlight.js | 11.11.1 | BSD-3-Clause ([text](licenses/highlight.js-LICENSE.txt)) |
| [Feather](https://github.com/feathericons/feather) icons (some icon paths in `src/icons.jsx` are adapted from them) | 4.29.2 | MIT ([text](licenses/feather-icons-LICENSE.txt)) |

## Electron

Git Octa runs on [Electron](https://www.electronjs.org/) (MIT), which
includes Chromium and Node.js. Their notices ship with every installer as
`LICENSE.electron.txt` and `LICENSES.chromium.html` (on macOS, in the app's
`Contents/Resources`).
