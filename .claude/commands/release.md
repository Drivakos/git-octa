---
description: Release Git Octa — tag the version, let GitHub Actions build every OS into a draft in Drivakos/git-octa, then publish it and update the website
argument-hint: '[version, e.g. 0.12.0; defaults to package.json]'
---

Release Git Octa. GitHub Actions builds the installers
(`.github/workflows/build.yml`): pushing the tag `vX.Y.Z` tests and builds
Linux, Windows and macOS (signed and notarized), and only when all three
succeed creates a draft release in this public repository, `Drivakos/git-octa`
(`build.publish` in `package.json`). This command prepares and pushes the
tag, checks the run and the draft, publishes on the user's yes and updates
the website. It runs on any OS.

Version: `$ARGUMENTS`, or the `version` in `package.json` when empty. Below,
`$V` is that version without a leading `v`, and `$TAG` is `v$V`.

Stop and report at the first failing step. Never pass `--clobber` to
`gh release upload`, and never delete releases, release assets or tags
yourself.

## How releases and updates work

Installed apps ask GitHub anonymously for the newest release of both this
repository, `Drivakos/git-octa`, and `Drivakos/git-octa-releases`, and offer
the higher version (this repository wins a tie). A repository that is
private, empty or gone is skipped while the other answers. Releases are
published here. `git-octa-releases` held them up to 0.12.2 and gets nothing
new: builds 0.8.2 to 0.11.x read it alone and update from it to 0.12.2, which
reads both (0.8.1 and earlier read only this repository), so never delete it, make it private or publish to it.

```
tag vX.Y.Z on main ─▶ Build workflow: check tag ─▶ tests ─▶ Linux ─┐
                                                          Windows ─┼─▶ draft vX.Y.Z ── publish ──▶ "latest" release
                                                          macOS ───┘   in git-octa                       │
                                        (any build fails: no draft at all)                                  ▼
                                               installed apps: check at launch + every minute, download on click
```

1. The version bump goes through a pull request. Once it's merged, `vX.Y.Z`
   is tagged on `main` and pushed.
2. The tag starts the Build workflow. `check-tag` refuses a tag that isn't on
   `main`, doesn't match `package.json` or has no `CHANGELOG.md` section. Then
   the pull request checks run, then the three builds. The release job runs
   only when every one of them succeeded: it checks that all of the OSes'
   files are there and creates one draft with all of them. Drafts are
   invisible to installed apps.
3. The user publishes the draft as the latest release. From then on,
   installed apps see it.
4. Whoever publishes pushes the website's changelog to its `main`.

### What's in a build

`build.publish` in `package.json` decides where an installed app looks.
electron-builder writes it into the app as `Resources/app-update.yml`
(`repo: git-octa`). It writes this only for formats that can update
themselves (dmg/zip, NSIS, AppImage, deb, rpm), never for `--dir` builds.
`REPOS` in `electron/updates.js` lists where the app looks, and
`git-octa` there must match it.

| OS      | Feed file          | Installed by the updater      | Link to the release page only |
| ------- | ------------------ | ----------------------------- | ----------------------------- |
| macOS   | `latest-mac.yml`   | the `.zip` (dmg and zip apps) | —                             |
| Windows | `latest.yml`       | the NSIS `.exe`               | the portable `.zip`           |
| Linux   | `latest-linux.yml` | AppImage, deb, rpm            | the `.tar.gz`                 |

Each `latest*.yml` lists the version and the SHA-512 of every installer next
to it. The `.blockmap` files allow partial downloads. If a feed file and its
installers come from different builds, the update fails its checksum. That's
why a release holds one build's files only, and an OS's files are uploaded
together or not at all.

A complete release has these 21 files:

- macOS: `git-octa-$V-mac-{arm64,x64}.{dmg,zip}`, their `.blockmap` files and
  `latest-mac.yml`
- Windows: `git-octa-$V-win-{x64,arm64}.exe`, their `.blockmap` files,
  `git-octa-$V-win-x64.zip` and `latest.yml`
- Linux: `git-octa-$V-linux-x86_64.AppImage`, `git-octa-$V-linux-amd64.deb`,
  `git-octa-$V-linux-x86_64.rpm`, `git-octa-$V-linux-x64.tar.gz` and
  `latest-linux.yml`
- `git-source-<dugite tag>.tar`: the bundled git's source, which the GPL
  requires next to the installers (THIRD_PARTY_NOTICES.md promises it)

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
  The workflow's `mac-release` job signs and notarizes, and fails rather than
  ship an unsigned app.
- **The releases repository stays public.** If it is private, every check
  fails with a 404.
- **Versions only go up.** An app offers a release only when its version is
  higher than the app's own.
- Apps from 0.8.1 or earlier read only this repository. Their macOS builds
  were ad-hoc signed, so on macOS they may still need a manual install.
- **Secrets:** the `production` environment, which only `v*` tags may use,
  holds the Mac signing and notarization secrets. The release job creates
  the draft with the workflow's own token (Contents: write).

## 1. Check the machine

- The working tree is clean (`git status --porcelain` empty) and the branch
  is `main`. `git fetch origin --tags`.
- GitHub account: on macOS run `zsh -ic 'gprofile list'` and switch with
  `zsh -ic 'gprofile me'` if it isn't active. Elsewhere, `gh auth status`
  must show the Drivakos account.
- `gh repo view Drivakos/git-octa --json visibility` and the same for
  `Drivakos/git-octa-releases` both answer `PUBLIC`. Installed apps can't
  read a private one.
- If `$TAG` already exists (`git rev-parse -q --verify "refs/tags/$TAG"`),
  skip to step 3.

## 2. Tag the release

1. `git pull --ff-only`, then note the commit: `TESTED=$(git rev-parse HEAD)`.
2. **Coverage since the last release:** every line added to `electron/` or
   `src/` since the previous tag must run in a test, the same rule CI applies
   to each pull request. Run `npm run test:coverage` (every suite, the UI
   included, recording coverage), then
   `node scripts/changed-coverage.mjs $(git describe --tags --abbrev=0)`.
   A UI test that only times out under coverage passes on a second
   `npm run test:coverage`. If the check lists lines, stop and report them:
   they get tests in a pull request before the release. The tag's workflow
   runs every other suite on Linux, macOS and Windows, both gits included.
3. If `package.json` isn't at `$V` yet, the bump goes through a pull
   request like any change (never a commit on `main`):
   `git switch -c release/$TAG`, then
   `npm version $V --no-git-tag-version`, then commit `package.json`,
   `package-lock.json` and `CHANGELOG.md` as `chore(release): $V`.
   `npm version` stops before bumping when `CHANGELOG.md` has nothing
   under **Unreleased**: stop and ask the user what's new for users in
   this release. Otherwise it moves the Unreleased entries under `$V` and
   writes the website's `src/data/changelog.json`
   (`scripts/changelog.mjs`). Leave that file uncommitted: step 5 writes
   it again and pushes it once the release is published.
   Push the branch, open its pull request titled `chore(release): $V`,
   and stop: ask the user to squash-merge it once CI passes. Then
   `git switch main && git pull --ff-only` and check `package.json` is
   at `$V`.
4. The tag must go on a commit the coverage check ran on. If
   `git log --oneline $TESTED..HEAD` shows anything besides
   `chore(release): $V`, something else merged while step 3 waited: run
   step 2 again on this commit, and stop if it fails.
   Then ask the user before tagging: pushing the tag starts the release.
   On a yes, `git tag $TAG` on that merged commit and `git push origin $TAG`.

## 3. Check the Build run

Find the tag's run:
`gh run list -R Drivakos/git-octa --workflow build.yml --branch $TAG --json databaseId,status,conclusion,url`.

- **Still running** (it takes a while: tests, then three builds and Mac
  notarization): give the user its URL and stop. `/release $V` again once it
  has finished picks up here.
- **Failed:** report the failed job and step with its error
  (`gh run view <id> --log-failed`). No release was created. The fix goes
  through a pull request; then release a new version (a tag isn't moved).
  If the only failure is the release job's "`$TAG` already exists" (the job
  ran again after creating the draft), go on to step 4, which checks that
  draft. If CI itself can't build (an outage, the Mac runner or notarization
  down), the manual fallback at the end of this file builds the same
  release from the machines.
- **Succeeded:** go on.

## 4. Check the draft and publish

1. List the releases for the tag, drafts included:

   ```bash
   gh api repos/Drivakos/git-octa/releases --jq ".[] | select(.tag_name==\"$TAG\") | {id, draft, assets: [.assets[].name]}"
   ```

   There is exactly one, a draft, with the 21 files listed above. If it is
   already published with those 21 files, an earlier run published it: skip
   to step 5. Anything else: stop and report.
2. List the assets and ask the user whether to publish. Only on a yes:
   `gh release edit $TAG -R Drivakos/git-octa --draft=false --latest`.
   Installed apps see it from then on.

## 5. Update the website

Once the release is published, `/changelog` on the website must list it.
Whoever publishes does this, from a checkout of `main` that has `$V`'s
section in `CHANGELOG.md`. `$W` is `GITOCTA_WEBSITE`, or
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

## 6. Clean up and report

- `git status` is clean and the branch is `main`.
- Delete the release's bump branch, `release/$TAG`, now that its pull request
  is merged: check `gh pr view release/$TAG --json state` says `MERGED` and
  the local tip equals its `headRefOid`, then `git branch -D release/$TAG`
  and, if `git ls-remote --heads origin release/$TAG` still lists it,
  `git push origin --delete release/$TAG`.
- Report: the version, the Build run's URL, whether the release is published
  or still a draft, and the website commit that was pushed (or why the
  website wasn't updated).

## Manual fallback: build on the machines

Only when the Build workflow can't build the tag and the user asks for this.
Each OS builds its own installers on its own machine (macOS the Mac ones,
Windows the Windows ones, Linux the Linux ones) and adds them to one draft,
never replacing a file already there. Every machine builds the tag:
`git checkout $TAG`, never a later commit.

### Build this OS's installers

Delete the old build output first so no earlier version gets uploaded:
`rm -rf release`. Then `npm ci`.

- **macOS** (signed and notarized with the `git-octa` notarytool keychain
  profile; run `git checkout package.json` even when the build fails):

  ```bash
  npm pkg delete build.mac.identity
  npm pkg set build.mac.hardenedRuntime=true build.forceCodeSigning=true --json
  APPLE_KEYCHAIN_PROFILE=git-octa npm run dist:mac
  git checkout package.json
  ```

  Then for `release/mac-arm64/Git Octa.app` and `release/mac/Git Octa.app`:
  `spctl -a -vv "<app>"` says `accepted` and `source=Notarized Developer ID`,
  and `codesign -dv --verbose=4 "<app>" 2>&1 | grep '^TeamIdentifier='`
  prints the same team as a released app (e.g. the installed
  `/Applications/Git Octa.app`). The build signs with whichever Developer ID
  the keychain offers, and another team's app can't update existing
  installs: if the teams differ, stop.
- **Windows:** `npm run dist:win`.
- **Linux:** `npm run dist:linux`.

Every built app's `app-update.yml` has `repo: git-octa`
(`release/*-unpacked/resources/` or `<app>/Contents/Resources/`), and every
file of this OS in the list above exists in `release/`. If one is missing,
stop. Then `node scripts/fetch-git.mjs --source release` writes the git
source tar.

### Add the files to the draft release

1. **Find or create the release, right before uploading.** Another machine
   may have created the draft and uploaded its builds meanwhile, so list
   every release for the tag again now (the command in step 4).
   - **One release:** use it. If it is already published, stop and ask
     before adding anything to it.
   - **More than one:** stop and ask which to use. Never create another.
   - **None:** create the draft, then list again; if there are now two,
     stop and ask:

     ```bash
     NOTES=$(mktemp)
     node scripts/changelog.mjs notes $V > "$NOTES"
     gh release create $TAG -R Drivakos/git-octa --draft --title "Git Octa $V" --notes-file "$NOTES"
     rm -f "$NOTES"
     ```

2. **Append, never replace.** If none of this OS's files are on the release,
   upload them all in one `gh release upload $TAG <files…> -R Drivakos/git-octa`
   (no `--clobber`). If some already are and this machine's upload stopped
   partway (each one's `digest` equals the file in `release/`, checked as in
   item 3), upload only the missing ones from that same `release/`, without
   rebuilding. Otherwise upload nothing for this OS and say which exist.
   Upload `git-source-*.tar` on its own only when the release
   doesn't have it. Never touch other OSes' files.
3. **Verify the upload.** Each asset's `digest` (`gh release view … --json assets`)
   equals `sha256:` plus the local `shasum -a 256` (`sha256sum` on Windows
   and Linux).

When all 21 files are on the draft, continue with step 4.
