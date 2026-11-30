# Building and releasing

How installers are built and published, how installed apps update themselves, and how releases are signed.

## Build installers

[electron-builder](https://www.electron.build) packages the app for Linux,
macOS and Windows. The installers land in `release/`.

```bash
npm run dist:linux   # AppImage, .deb, .rpm, .tar.gz (x64)
npm run dist:mac     # .dmg and .zip, Intel and Apple Silicon
npm run dist:win     # an installer each for x64 and arm64, portable .zip (x64)
```

Each OS builds its own installers. macOS ones need a Mac, Windows ones need
Windows (or Wine), and `.deb` / `.rpm` need `rpmbuild` and the `libcrypt.so.1`
that electron-builder's bundled `fpm` links against (Arch: `libxcrypt-compat`).
`npx electron-builder --linux AppImage` skips those.

Releases are built on GitHub Actions by
[`.github/workflows/build.yml`](../.github/workflows/build.yml). Pushing a
`v*` tag releases:

```bash
git tag v0.12.0 && git push origin v0.12.0
```

1. The tag must be on `main`, match the version in `package.json` and have
   a section in `CHANGELOG.md`, or the run stops before building.
2. The pull request checks run, then Linux, Windows and macOS build their
   installers. macOS signs and notarizes them.
3. Only when all three builds succeed does the release job create a draft
   release with all of their files. If any of them fails, there is no draft.
4. Installed apps see the release once someone publishes the draft.

To build without releasing, start it from Actions ▸ Build ▸ Run workflow;
the unsigned installers are on the run's page under Artifacts.

Releases are published to this repository's
[releases](https://github.com/Drivakos/git-octa/releases), which installed
apps read anonymously for updates. The workflow's release job uses its own
token with Contents: write, in the `production` environment, which only `v*`
tags may use.
`/release` in Claude Code ([.claude/commands/release.md](../.claude/commands/release.md))
walks through the whole release, and has a fallback that builds on each OS's
own machine when CI can't.

Release notes come from [CHANGELOG.md](../CHANGELOG.md), written for users: add
an entry under **Unreleased** with each user-visible change. `npm version`
refuses to bump while Unreleased is empty, then moves its entries under the
new version and writes the website's `src/data/changelog.json`
([`scripts/changelog.mjs`](../scripts/changelog.mjs)).

Installed apps only see the release once you publish the draft. Each release
must carry the `latest.yml`, `latest-mac.yml` and `latest-linux.yml` files
and the `.blockmap` files the build makes, since in-app updates read them.

Installers come with their own git (GitHub's dugite-native build, downloaded
by [`scripts/fetch-git.mjs`](../scripts/fetch-git.mjs)), so git doesn't need to
be installed. Preferences ▸ Experimental switches to the git on your PATH or
any other git. A development build uses `vendor/git` when `npm run fetch-git`
has downloaded it, and the git on your PATH otherwise.

### Updates

A packaged Git Octa looks for a new release in both this repository and
[Drivakos/git-octa-releases](https://github.com/Drivakos/git-octa-releases),
and offers the higher version, at launch and then every 4 hours (Preferences ▸ General ▸ Check for updates
automatically turns that off). The requests are anonymous and show in the
Activity Log. When there is one, the status bar offers **Update**, which
downloads it in the background, then **Restart to update**. Help ▸ Check for
Updates does the same on demand. A failed check shows **Couldn't check for
updates** in the status bar, with the reason in its tooltip; clicking it
checks again.

| Installed from | Updates in the app |
|---|---|
| macOS `.dmg` or `.zip` | Yes. Only signed releases can install updates (see below) |
| Windows installer (`.exe`) | Yes, silently, in the folder it was installed to |
| Linux AppImage | Yes, replaces the file |
| Linux `.deb` or `.rpm` | Yes, asks for an administrator password |
| Windows `.zip`, Linux `.tar.gz` | No, the status bar links to the release page |

Releases up to 0.12.2 were published to git-octa-releases, and from 0.12.2
on to this repository. Builds from 0.12.0 read both; 0.8.2 to 0.11.x read
git-octa-releases alone, update from there to 0.12.2 and then read both, so
keep git-octa-releases public with 0.12.2 as its latest release and publish
nothing new there. A repository that is private or has no release is skipped
while the other answers.

Versions up to 0.7.0 have no in-app updates, and versions up to 0.8.1 read
only this repository, which holds 0.12.1 and 0.12.2 for them. Their macOS
builds were ad-hoc signed, so on macOS they may still need a manual download.

### Signing releases

- **macOS**: release builds are signed with a Developer ID Application
  certificate and notarized, on tag pushes only. Manual workflow runs and
  local `npm run dist:mac` stay ad-hoc signed (`identity: "-"`).
  In-app updates on macOS only install an app signed by the same team as the
  running one, so the release job fails when a secret is missing. Add these
  repository secrets (Settings ▸ Secrets and variables ▸ Actions):

  | Secret | Value |
  |---|---|
  | `MAC_CSC_LINK` | The Developer ID Application certificate and its private key, exported from Keychain Access as a `.p12`, then base64 (`base64 -i cert.p12 \| pbcopy`) |
  | `MAC_CSC_KEY_PASSWORD` | The password you gave the `.p12` |
  | `APPLE_ID` | The Apple ID of your developer account |
  | `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password for it, from <https://account.apple.com> |
  | `APPLE_TEAM_ID` | Your team ID, from <https://developer.apple.com/account> ▸ Membership details |

  The workflow then removes `build.mac.identity`, turns on the hardened
  runtime (with electron-builder's default entitlements: JIT, unsigned
  executable memory and no library validation, which Electron and the
  bundled Git Credential Manager need) and runs `npm run dist:mac`, which
  signs every binary in the app, including the bundled git, and notarizes it.
- **Windows**: not signed, so SmartScreen warns about an unknown publisher on
  the first install (More info ▸ Run anyway). In-app updates still work:
  they check the download against the SHA-512 in `latest.yml`. To sign, build
  with `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`; the updater then also
  checks that each update has the same publisher.
- An unsigned macOS build (local or from a branch) is ad-hoc signed only.
  After downloading one, right-click ▸ Open the first time, or run
  `xattr -dr com.apple.quarantine "/Applications/Git Octa.app"`.

Set the GitHub client ID (see [GitHub](INTEGRATIONS.md#github)) in `electron/hosting/github.js`, the
Bitbucket OAuth client (see [Bitbucket](INTEGRATIONS.md#bitbucket)) in `electron/hosting/bitbucket.js`,
and the GitLab application ID (see [GitLab](INTEGRATIONS.md#gitlab)) in `electron/hosting/gitlab.js`
before building, because an installed app doesn't see `GITOCTA_GITHUB_CLIENT_ID`,
`GITOCTA_BITBUCKET_CLIENT_ID` or `GITOCTA_GITLAB_CLIENT_ID`.

To run the end-to-end suite against a packaged build instead of the dev Electron, build
one that accepts `--inspect`, which Playwright needs (release builds turn it off):

```bash
npx electron-builder --linux dir -c.electronFuses.enableNodeCliInspectArguments=true
GITOCTA_APP_BIN=release/linux-unpacked/git-octa npm run test:e2e
```

