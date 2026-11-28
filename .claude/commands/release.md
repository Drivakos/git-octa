---
description: Build this OS's Git Octa installers and add them to the draft release in Drivakos/git-octa-releases
argument-hint: '[version, e.g. 0.8.2; defaults to package.json]'
---

Release Git Octa from this machine. Each OS builds only its own installers:
macOS builds the Mac ones, Windows the Windows ones, Linux the Linux ones.
Every machine adds its files to the same draft release in the public
`Drivakos/git-octa-releases` repository (`build.publish` in `package.json`).
It never replaces a file that is already there.

Version: `$ARGUMENTS`, or the `version` in `package.json` when empty. Below,
`$V` is that version without a leading `v`, and `$TAG` is `v$V`.

Stop and report at the first failing step. Never pass `--clobber` to
`gh release upload`, and never delete release assets yourself.

## How releases and updates work

Installed apps ask GitHub anonymously for the newest release of both the
public `Drivakos/git-octa-releases` and the source repository
`Drivakos/git-octa`, and offer the higher version (the source repository wins
a tie). A repository that is private, empty or gone is skipped while the
other answers. While `git-octa` is private its releases can't be read, so
installers are published only to `git-octa-releases`, which holds only
releases: no source code. Once `git-octa` is public, each release goes to both
until few installs are left on builds that read `git-octa-releases` alone
(every build before the one that added the second repository). Never delete or
make private `git-octa-releases` while those are in use.

```
Mac  ── /release ──┐
Windows ─ /release ┼─▶ draft vX.Y.Z in git-octa-releases ── publish ──▶ "latest" release
Linux ─── /release ┘     (each OS appends its own files)                       │
                                                                               ▼
                               installed apps: check at launch + every minute, download on click
```

1. The first machine runs the tests, bumps `package.json` in a pull request,
   and once it's merged tags `vX.Y.Z` on `main` and pushes the tag. Every
   machine builds that tag.
2. Each machine adds its installers and its `latest*.yml` to one draft.
   Drafts are invisible to installed apps.
3. Once all three `latest*.yml` are on the draft, it is published as the
   latest release. From then on, installed apps see it.
4. The machine that publishes pushes the website's changelog to its `main`.

### What's in a build

`build.publish` in `package.json` decides where an installed app looks.
electron-builder writes it into the app as `Resources/app-update.yml`
(`repo: git-octa-releases`). It writes this only for formats that can update
themselves (dmg/zip, NSIS, AppImage, deb, rpm), never for `--dir` builds.
`REPOS` in `electron/updates.js` lists where the app looks, and
`git-octa-releases` there must match it.

| OS      | Feed file          | Installed by the updater      | Link to the release page only |
| ------- | ------------------ | ----------------------------- | ----------------------------- |
| macOS   | `latest-mac.yml`   | the `.zip` (dmg and zip apps) | —                             |
| Windows | `latest.yml`       | the NSIS `.exe`               | the portable `.zip`           |
| Linux   | `latest-linux.yml` | AppImage, deb, rpm            | the `.tar.gz`                 |

Each `latest*.yml` lists the version and the SHA-512 of every installer next
to it. The `.blockmap` files allow partial downloads. If a feed file and its
installers come from different builds, the update fails its checksum. That's
why an OS's files are uploaded together or not at all.

### What the installed app does (`electron/updates.js`)

- **When:** 10 s after launch, then every minute, while Preferences > General >
  "Check for updates automatically" is on. Help > Check for Updates… checks
  at any time. Development (unpackaged) builds never check on their own.
- **Self-updating installs** (Mac, Windows installer, AppImage, deb, rpm):
  the app asks both repositories for their latest release, points
  electron-updater at the one with the higher version, and that reads that
  OS's `latest*.yml`. It compares the versions, and the status bar
  shows "Update to X". Nothing downloads until the user clicks. Then it reads
  "Restart to update to X", which quits, installs and reopens the app. The deb
  and rpm ask for an administrator password.
- **Other installs** (Windows zip, Linux tar.gz): the app asks
  `api.github.com/repos/<repository>/releases/latest` of both and
  shows "Git Octa X is available", which opens the release page.
- **Failures:** a failed check shows "Couldn't check for updates" in red in
  the status bar, with the reason in its tooltip. Clicking it tries again. A
  404 means the releases repository has no published release, or is private.
- No request carries a token. Drafts and pre-releases are never offered.

### Rules that keep updates working

- **macOS signing:** an update installs only if it is Developer ID signed by
  the same team as the running app. An ad-hoc signed app (a plain local
  `npm run dist:mac`) can never update itself, and nothing can update to one.
  That's why step 3 signs and notarizes.
- **The releases repository stays public.** If it is private, every check
  fails with a 404.
- **Versions only go up.** An app offers a release only when its version is
  higher than the app's own.
- Apps from 0.8.1 or earlier look in the source repository, which was
  private when they shipped, so they never see an update. They need one
  manual install of 0.8.2 or later.
- **CI** (`.github/workflows/build.yml`) can do the same on a `v*` tag. It
  builds every OS and creates the draft in `git-octa-releases`, with the same
  title and notes as `/release`. If that release already exists, CI stops
  rather than mix its builds with the ones there. It needs the
  `RELEASES_TOKEN` secret in the `production` environment: a fine-grained
  token with Contents: write on that
  repository only. While CI is blocked, `/release` on each machine replaces
  it.

## 1. Check the machine

- Platform: `uname -s` (`Darwin`, `Linux`, or `MINGW*`/`MSYS*` in Git Bash on
  Windows). Anything else: stop.
- The working tree is clean (`git status --porcelain` empty) and the branch
  is `main`. `git fetch origin --tags`.
- GitHub account: on macOS run `zsh -ic 'gprofile list'` and switch with
  `zsh -ic 'gprofile me'` if it isn't active. Elsewhere, `gh auth status`
  must show the Drivakos account.
- `gh repo view Drivakos/git-octa-releases --json visibility` answers
  `PUBLIC`. Installed apps can't read a private one.

## 2. Tag the release, or build the existing tag

- **`$TAG` doesn't exist yet** (this is the first machine):
  1. `git pull --ff-only`.
  2. Run the release tests: `npm run test:git`, `npm run test:git:bundled`
     and `npm run test:coverage` (every suite, the UI included, recording
     coverage). On macOS, run the git suites with
     `TMPDIR=$(cd "$TMPDIR" && pwd -P)`. A UI test that only times out
     under coverage passes on a second `npm run test:coverage`.
  3. **Coverage since the last release:** every line added to `electron/`
     or `src/` since the previous tag must run in a test, the same rule CI
     applies to each pull request:
     `node scripts/changed-coverage.mjs $(git describe --tags --abbrev=0)`.
     If it lists lines, stop and report them: they get tests in a pull
     request before the release.
  4. If `package.json` isn't at `$V` yet, the bump goes through a pull
     request like any change (never a commit on `main`):
     `git switch -c release/$TAG`, then
     `npm version $V --no-git-tag-version`, then commit `package.json`,
     `package-lock.json` and `CHANGELOG.md` as `chore(release): $V`.
     `npm version` stops before bumping when `CHANGELOG.md` has nothing
     under **Unreleased**: stop and ask the user what's new for users in
     this release. Otherwise it moves the Unreleased entries under `$V` and
     writes the website's `src/data/changelog.json`
     (`scripts/changelog.mjs`). Leave that file uncommitted: step 6 writes
     it again and pushes it once the release is published.
     Push the branch, open its pull request titled `chore(release): $V`,
     and stop: ask the user to squash-merge it once CI passes. Then
     `git switch main && git pull --ff-only` and check `package.json` is
     at `$V`.
  5. `git tag $TAG` on that merged commit and `git push origin $TAG`.
- **`$TAG` exists** (another machine made it): `git checkout $TAG`. Build
  from the tag, never from a later commit.

## 3. Build this OS's installers

Delete the old build output first so no earlier version gets uploaded:
`rm -rf release`. Then `npm ci`.

### macOS: signed and notarized

The Mac app must be Developer ID signed by the same team as the installed
one, or in-app updates refuse to install it. Notarization uses the
`git-octa` notarytool keychain profile.

```bash
npm pkg delete build.mac.identity
npm pkg set build.mac.hardenedRuntime=true build.forceCodeSigning=true --json
APPLE_KEYCHAIN_PROFILE=git-octa npm run dist:mac
git checkout package.json
```

Run `git checkout package.json` even when the build fails. Then check the
Apple Silicon and Intel apps (`release/mac-arm64/Git Octa.app` and
`release/mac/Git Octa.app`):

- `spctl -a -vv "<app>"` says `accepted` and `source=Notarized Developer ID`.
- `<app>/Contents/Resources/app-update.yml` has `repo: git-octa-releases`.

Files to upload: `git-octa-$V-mac-{arm64,x64}.{dmg,zip}`, their `.blockmap`
files and `latest-mac.yml`.

### Windows

```bash
npm run dist:win
```

Check `release/win-unpacked/resources/app-update.yml` has
`repo: git-octa-releases`.

Files to upload: `git-octa-$V-win-{x64,arm64}.exe`, their `.blockmap` files,
`git-octa-$V-win-x64.zip` and `latest.yml`.

### Linux

```bash
npm run dist:linux
```

Check `release/linux-unpacked/resources/app-update.yml` has
`repo: git-octa-releases`.

Files to upload: `git-octa-$V-linux-x86_64.AppImage`,
`git-octa-$V-linux-amd64.deb`, `git-octa-$V-linux-x86_64.rpm`,
`git-octa-$V-linux-x64.tar.gz` and `latest-linux.yml`.

Every file in this OS's list must exist in `release/`. If one is missing,
stop.

### Every OS: the bundled git's source

The GPL requires the bundled git's source next to the installers
(THIRD_PARTY_NOTICES.md promises it on every release):

```bash
node scripts/fetch-git.mjs --source release
```

It writes `release/git-source-<dugite tag>.tar`. It goes up with this
OS's files only if the release doesn't have it yet (step 4).

## 4. Add the files to the draft release

1. **Find or create the release, right before uploading.** Another machine
   may have created the draft and uploaded its builds while this one was
   testing or building, so check now. A check earlier in this run doesn't
   count. List every release for the tag, drafts included:

   ```bash
   gh api repos/Drivakos/git-octa-releases/releases --jq ".[] | select(.tag_name==\"$TAG\") | {id, draft, assets: [.assets[].name]}"
   ```

   - **One release:** use it. If it is already published (`draft` false),
     stop and ask before adding anything to it.
   - **More than one:** stop and ask which to use. `gh release upload $TAG`
     could pick any of them. Never create another.
   - **None:** create the draft. Its notes are `$V`'s section of
     `CHANGELOG.md`, written for users:

     ```bash
     node scripts/changelog.mjs notes $V > "$TMPDIR/notes.md"
     gh release create $TAG -R Drivakos/git-octa-releases --draft --title "Git Octa $V" --notes-file "$TMPDIR/notes.md"
     ```

     Then list the releases again. If there are now two, another machine
     created one at the same moment: stop and ask.

2. **Check what is there.**
   `gh release view $TAG -R Drivakos/git-octa-releases --json assets --jq '.assets[].name'`.

3. **Append, never replace.**
   - None of this OS's files are on the release: upload them all in one
     `gh release upload $TAG <files…> -R Drivakos/git-octa-releases`
     (no `--clobber`).
   - All or some of them are already there: upload **nothing** for this OS,
     and say which ones exist. A `latest*.yml` holds the SHA-512 of the
     installers next to it, so mixing an earlier upload with this build
     breaks updates. If the existing files are wrong, the user deletes them
     on GitHub and runs `/release` again.
   - Files of the other OSes are never touched.
   - `git-source-*.tar` is the same on every OS: upload it on its own
     (`gh release upload`, no `--clobber`) when the release doesn't have
     it, and skip it when it does.

4. **Verify the upload.** For each uploaded file, the asset's `digest`
   (`gh release view … --json assets`) equals `sha256:` plus the local
   `shasum -a 256` (`sha256sum` on Windows and Linux).

## 5. Publish when every OS is in

The release is complete when it has `latest-mac.yml`, `latest.yml` and
`latest-linux.yml`, each with all of its installers, and `git-source-*.tar`.

- **Complete:** list the assets and ask the user whether to publish. Only on
  a yes: `gh release edit $TAG -R Drivakos/git-octa-releases --draft=false --latest`.
  Installed apps see it from then on. Then update the website (step 6).
- **Incomplete:** say which OS is still missing and that `/release $V` on
  that machine adds it. Skip step 6: the machine that publishes does it.

## 6. Update the website

Once the release is published, `/changelog` on the website must list it.
Whichever machine publishes does this, so it can't rely on the file step 2
wrote on the first machine. `$W` is `GITOCTA_WEBSITE`, or
`../git-octa-website` when it's unset. If `$W` doesn't exist, stop and say so.

1. **Check the website checkout.** It must be on `main`, and
   `git -C "$W" status --porcelain` may show nothing but
   `src/data/changelog.json`. Otherwise stop and ask: never stash, commit or
   push the user's other work. Drop that file's leftover change
   (`git -C "$W" checkout -- src/data/changelog.json`), then
   `git -C "$W" pull --ff-only`. After the pull, `git -C "$W" log origin/main..main`
   must be empty, so only the changelog goes up.
2. **Write the changelog** from this repository: `node scripts/changelog.mjs website`.
   It reads `CHANGELOG.md`, which has `$V`'s section both on `$TAG` and on `main`.
3. **Commit and push to `main`.** If `src/data/changelog.json` changed,
   commit only that file as `chore: changelog for Git Octa $V`, then
   `git -C "$W" push origin main`. If it didn't change, the website already
   has it: push nothing.

Pushing the website's `main` deploys it. Docs changes (`src/app/docs/page.tsx`)
go in with the features they describe, not here.

## 7. Clean up and report

- If you checked out the tag, `git checkout main`.
- `git status` is clean (`package.json` restored on macOS).
- Report: the version, what was built and uploaded, what was skipped because
  it already existed, whether the release is still a draft, and the website
  commit that was pushed (or why the website wasn't updated).
