<picture><source media="(prefers-color-scheme: light)" srcset="assets/icon-light.png" /><img src="assets/icon.png" alt="" width="96" align="right" /></picture>

# Git Octa

A free desktop Git client with a clear commit graph, a real merge editor, and
safe Git access for your coding agents. It's built with Electron and React on
top of the `git` command line, and works with public and private repositories
alike; credentials come from your SSH keys/agent, your git credential helper,
or an in-app prompt.

## Help

Questions, bugs and feature requests: <help@gitocta.com>, or Help ▸ Contact
Support in the app, which fills in your version and OS. The user guide is at
<https://gitocta.com/docs>.

## License and trademarks

The code is MIT licensed ([LICENSE](LICENSE)). The name Git Octa and the
octopus logo are trademarks and aren't covered by that license: forks are
welcome under their own name and icon ([TRADEMARKS.md](TRADEMARKS.md)).
Bundled third-party software is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Run

```bash
npm install
npm start          # builds the UI and opens the app
```

If `npm install` skipped Electron's download step (the app fails with
"Electron failed to install correctly"), fetch the binary once with:

```bash
node node_modules/electron/install.js
```

### Desktop launcher (Linux)

```bash
bin/install-desktop.sh              # adds "Git Octa" to the app menu
bin/install-desktop.sh --uninstall  # removes it
```

The menu entry runs `bin/git-octa`.

### Open from the command line and links

In an installed Git Octa, choose **Install Command Line Tool…** (the Git Octa
menu on macOS, File on Windows and Linux) once. Then, in a terminal:

```bash
git-octa .                # the repository this folder (or file) is in
git-octa ~/src/app        # any path; a running Git Octa opens it in a tab
```

The command goes in `/usr/local/bin` on macOS (it asks for an administrator
password if that folder isn't writable), `~/.local/bin` on Linux, and
`%LOCALAPPDATA%\git-octa\bin` on Windows, which is added to your PATH (open a
new terminal to pick it up). It holds the app's path, so run Install Command
Line Tool again if you move the app. To remove it, delete that file.

From a checkout, use the launcher in `bin/`:

```bash
bin/git-octa .            # the repository this folder (or file) is in
bin/git-octa ~/src/app    # any path; a running Git Octa opens it in a tab
```

On Windows, run `bin\git-octa.cmd .` (Command Prompt or PowerShell). Both
launchers run `bin/launch.js` with Node, which rebuilds the interface first if
anything in `src/` changed since the last build.

Links of the form `git-octa://open?path=<folder>` open a repository, and
`&commit=<sha>` or `&branch=<name>` select that commit or branch tip in the
graph. Installed builds register the `git-octa://` scheme. A link to a folder
Git Octa hasn't opened before asks first.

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

[`.github/workflows/build.yml`](.github/workflows/build.yml) tests and builds
all three on GitHub Actions for release tags only, so pushes to branches and
pull requests use no Actions minutes. To build without releasing, start it
from Actions ▸ Build ▸ Run workflow; the files are on the run's page under
Artifacts. Push a tag to publish them in a draft release:

```bash
git tag v0.1.0 && git push origin v0.1.0
```

Releases are published to
[Drivakos/git-octa-releases](https://github.com/Drivakos/git-octa-releases),
a repository that holds only the installers, which installed apps read
anonymously for updates. The
workflow's release job needs a `RELEASES_TOKEN` secret in the `production`
environment: a fine-grained token
with Contents: write on that repository only. To build and upload by hand
instead, run `/release` in Claude Code on each OS
([.claude/commands/release.md](.claude/commands/release.md)): it builds that
OS's installers and adds them to the draft release without replacing files
already there.

Release notes come from [CHANGELOG.md](CHANGELOG.md), written for users: add
an entry under **Unreleased** with each user-visible change. `npm version`
refuses to bump while Unreleased is empty, then moves its entries under the
new version and writes the website's `src/data/changelog.json`
([`scripts/changelog.mjs`](scripts/changelog.mjs)).

Installed apps only see the release once you publish the draft. Each release
must carry the `latest.yml`, `latest-mac.yml` and `latest-linux.yml` files
and the `.blockmap` files the build makes, since in-app updates read them.

Installers come with their own git (GitHub's dugite-native build, downloaded
by [`scripts/fetch-git.mjs`](scripts/fetch-git.mjs)), so git doesn't need to
be installed. Preferences ▸ Experimental switches to the git on your PATH or
any other git. A development build uses `vendor/git` when `npm run fetch-git`
has downloaded it, and the git on your PATH otherwise.

### Updates

A packaged Git Octa looks for a new release in both
[Drivakos/git-octa-releases](https://github.com/Drivakos/git-octa-releases)
and this repository, and offers the higher version, at launch and then every 4 hours (Preferences ▸ General ▸ Check for updates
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

Only builds from the release that added the second repository look here:
earlier ones read git-octa-releases alone, so keep publishing each release
there until few installs are left on them. A repository that is private or
has no release is skipped while the other answers.

Versions up to 0.7.0 have no in-app updates, and versions up to 0.8.1 look
for releases in the source repository instead of git-octa-releases. Moving
from them to the first release published to git-octa-releases is a manual
download.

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

Set the GitHub client ID (see [GitHub](#github)) in `electron/hosting/github.js`, the
Bitbucket OAuth client (see [Bitbucket](#bitbucket)) in `electron/hosting/bitbucket.js`,
and the GitLab application ID (see [GitLab](#gitlab)) in `electron/hosting/gitlab.js`
before building, because an installed app doesn't see `GITOCTA_GITHUB_CLIENT_ID`,
`GITOCTA_BITBUCKET_CLIENT_ID` or `GITOCTA_GITLAB_CLIENT_ID`.

To run the UI suite against a packaged build instead of the dev Electron, build
one that accepts `--inspect`, which Playwright needs (release builds turn it off):

```bash
npx electron-builder --linux dir -c.electronFuses.enableNodeCliInspectArguments=true
GITOCTA_APP_BIN=release/linux-unpacked/git-octa npm run test:ui
```

## Features

The window has repo tabs, a toolbar with `repository › branch` pickers and
Undo / Redo / Pull / Push / Branch / Stash / Pop / Terminal / Search, the branch
panel on the left, the commit graph in the middle and the commit panel on the
right.

- Tabs: several repositories open at once; tabs are restored on restart (Ctrl+T new tab)
- Tab groups: right-click a tab › Add tab to group; name and colour the group, click its label to collapse it, drag tabs in and out, or drop one tab on the middle of another to group them (restored on restart)
- Open, clone (HTTPS or SSH, public or private; shallow by depth or date, one
  branch, sparse, extra `git clone` flags) and init repositories; recent list.
  Clone also lists the repositories of your connected GitHub, GitLab,
  Bitbucket and Azure DevOps accounts, with a search. Init picks the default
  branch, a .gitignore template and a license (both from GitHub's templates)
  and makes the first commit; it can also create the repository on GitHub,
  GitLab (in your namespace or a group), Bitbucket (in a workspace and
  project), Bitbucket Data Center or Azure DevOps (in a project), clone it and
  push that commit
- Commit graph: lane-coloured branch/tag labels joined to their commit, avatar
  nodes, a "Work in progress" node linked to HEAD, optional Author / Changes / Date / SHA
  columns, a compact graph column and layout. Hovering a branch label dims the
  other branches' rows; a commit without labels shows its branch's label, faded,
  while hovered or selected. Auto-Focus Branches shows only the checked-out
  branch, its upstream and the branch it is based on, and follows you as you
  switch
- Commit search (Ctrl+F) by message, author or SHA; step through matches with ↑/↓ or Enter/Shift+Enter
- Working copy: unstaged / staged lists (Path or Tree view), stage / unstage /
  discard per file or per hunk, stage all, discard all, commit with summary
  counter, amend
- Diffs: Hunk, Inline (whole file) and Split views with changed-word
  highlighting, next/previous change, word wrap, Open File
- Blame (who changed each line) and file History (every commit touching a file)
- Click the HEAD commit's message to reword it; "Push after committing" option
- Right-click menus with Reset ▸ Soft / Mixed / Hard,
  Rebase onto, Fast-forward, Set Upstream, Save as a patch
- Branches are created and renamed inline in the graph's branch column
- Conflicts: "Merging X into Y" view, Take current / Take incoming, Mark
  resolved / Mark all resolved, in-app merge editor, abort; rebase continue
- GitHub profile pictures for commit authors and co-authors: noreply emails
  map directly; in repositories with a github.com remote, other emails use
  GitHub's email avatar URL (no API request). Optional Gravatar fallback (Preferences ▸ UI
  Customization; off by default because it sends hashed author emails to
  gravatar.com)
- Undo / Redo (Ctrl+Z / Ctrl+Shift+Z) for commit, amend, checkout, branch
  create / rename / delete and reset
- Branches: create anywhere, checkout (local, remote, detached) with
  "Stash & Checkout" when local changes are in the way, rename, delete, merge
- Remotes: fetch all, pull (fast-forward if possible / fast-forward only /
  rebase), push (sets upstream on first push, offers force-with-lease when
  rejected), add / remove remotes, delete remote branches. A push, pull or
  fetch that hangs (say, on ssh) can be cancelled from the status bar;
  background fetches stop after 5 minutes
- Stashes: stash (incl. untracked), apply, pop, delete, view contents
- Git LFS: track a file, an extension or a folder from the file menu, or a
  pattern; fetch, pull, push, checkout and prune from the LFS section, which
  also opens .gitattributes in the editor
- Submodules: add, initialize, update, open; a panel with the submodule's
  state (in sync, out of sync, uncommitted changes, not initialized), its
  URL, Commit Changes, Discard Changes in Submodule and Delete
- Name your work on the graph's "Work in progress" row (it is also the commit summary):
  Stash uses that name in one click and Pop / Apply put it back. Click a
  stash's message to reword it in place
- Conflict warnings: an indicator next to the branch picker checks, in
  memory (`git merge-tree`), whether the branch would conflict with its
  target. The target is where the branch was created from, git's
  `%(is-base)` guess, or the upstream for main. Its popover offers Rebase /
  Merge now, target branch rules and per-repository opt-out
- Branch labels show ahead / behind their upstream; double-click pulls or pushes
- Tags: create (lightweight or annotated), push, delete
- Commit actions: cherry-pick, revert, reset soft / mixed / hard, copy SHA
- Conflicts: take current / take incoming, edit in place, abort
- Terminal button opens your terminal in the repository; zoom (Ctrl+= / Ctrl+-)
- Dark and Light themes (or follow the system)
- Dashboard on a new tab: Open / Clone / Create, Favorite and Recent
  repositories with each one's branch, ahead / behind and uncommitted changes,
  Fetch all and Pull all
- Preferences (gear or Ctrl+,):
  - General: auto-prune, submodules, `.orig` files, how many commits to load
  - Profiles: author identities to switch between, kept in `~/.gitconfig` or not
  - SSH: the local agent or a chosen / generated key pair, and adding its
    public key to your GitHub, GitHub Enterprise Server, GitLab, Bitbucket or
    Bitbucket Data Center account
  - Integrations: a page per host (GitHub, GitHub Enterprise Server, GitLab, GitLab Self-Managed,
    Bitbucket, Bitbucket Data Center, Azure DevOps) with the connected
    account, its sign-in or token, and its SSH key
  - AI, External Tools (merge, diff, editor, terminal), Notifications
  - UI Customization: dates, toolbar labels, columns, notifications position
  - Commit Signing, Editor (font, line numbers, line endings) and
    Experimental (which git executable to run)
  - Per repository: Encoding, Gitflow, Git Hooks, Commit (template, squash
    merges), Conflict Warnings, LFS and Sparse Checkout
- External diff tool for any change: file menus or Ctrl+D
- AI commit and stash messages with your own API key: OpenAI, Anthropic,
  Google Gemini, Azure OpenAI, Ollama or any OpenAI-compatible URL. Requests
  go straight from the app to the provider; the key is encrypted with the OS
  keychain. Click the sparkles in the commit box
- Coding agents (Claude Code, Codex or any MCP client) work with repositories
  through `git-octa mcp`. Preferences ▸ Coding Agents adds Git Octa to Claude
  Code or Codex in one click (installing the `git-octa` command if needed) and
  sets, per repository, whether agents may read, change, use remotes, or
  discard and rewrite. Agents can use it to keep recovery points
  (`save_recovery_point`), and before anything is discarded or rewritten Git
  Octa asks you in its window (Ask before agents discard or rewrite, on by
  default; agents can't discard or rewrite while the app is closed) and saves
  a recovery point. Points stay until you delete them; the left panel's
  Recovery Points restore files, put the branch back, or clean up the old
  ones (the app asks over a local socket, `electron/agent-approval.js`)
- Command palette (Ctrl+Shift+P) and keyboard shortcuts; Ctrl+/ lists them
- Updates from inside the app: the status bar offers a new release, downloads
  it and restarts into it (see [Updates](#updates))
- Pull requests from GitHub, GitLab (merge requests), Bitbucket (Cloud and
  Data Center) and Azure DevOps, and GitHub and GitLab issues, in the left
  panel, with saved filters, pull request and issue views (checks, reviews,
  comments, merge) and Create Pull Request. See [GitHub](#github),
  [GitLab](#gitlab), [Bitbucket](#bitbucket) and [Azure DevOps](#azure-devops)

## Private repositories

Nothing special is needed. When git or ssh needs a username, token, password,
or key passphrase, the app shows a prompt (`electron/askpass*.js`). To avoid
being asked every time for HTTPS remotes, configure a credential helper, e.g.:

```bash
git config --global credential.helper libsecret   # or: store, cache
```

## GitHub

Preferences ▸ Integrations connects a GitHub account. It is used for the Pull
Requests and GitHub Issues sections and, when git asks for a github.com
username or password over HTTPS, it answers with the connected token instead
of showing a prompt. Git Octa talks to GitHub directly; there is no Git Octa
server.

- **Connect to GitHub** signs in through the browser:
  GitHub asks you to authorize Git Octa, then sends the browser back to
  the app, which comes to the front connected. Builds without a client
  secret use GitHub's device flow instead: the app shows a code to enter on
  github.com/login/device and waits while you approve it. The sign-in asks
  for `offline_access`, so GitHub gives an 8-hour token with a refresh
  token (valid for six months). Git Octa renews the token before it
  expires, and once more when GitHub turns it down, without asking. Only
  when the refresh token no longer works does Integrations say to connect
  again.
- **Personal access token**: paste one instead (classic with the `repo`
  scope, or fine-grained with pull request and issue access). Preferences ▸
  SSH ▸ Add to GitHub also needs `write:public_key`, which Connect to GitHub
  asks for.
- Without either, `GITHUB_TOKEN` / `GH_TOKEN` or your GitHub CLI login is
  used for the API only, never for git.

### Setting up "Connect to GitHub"

Browser sign-in needs a GitHub OAuth app. Git Octa has no server, so the
app exchanges the code for a token itself.

1. Create an OAuth app at <https://github.com/settings/applications/new>.
   Set the **Authorization callback URL** to `http://127.0.0.1/callback`
   (GitHub accepts any port on a loopback address, and Git Octa picks a
   free one each time).
2. Tick **Enable Device Flow** too, for the fallback, and register it.
3. Copy its **Client ID**, and generate a **client secret** for the browser
   flow. Start the app with them:

   ```bash
   GITOCTA_GITHUB_CLIENT_ID=<client id> GITOCTA_GITHUB_CLIENT_SECRET=<client secret> npm start
   ```

   or set them as `CLIENT_ID` and `CLIENT_SECRET` in `electron/hosting/github.js`.

The client ID is public. GitHub still requires the secret to finish a
browser sign-in, even with PKCE, and anything shipped in a desktop app can
be read out of it; the GitHub CLI ships its own the same way. The secret
alone can't sign anyone in (the user still authorizes in the browser, and
the code is bound to that sign-in by PKCE), but someone could make another
app that looks like yours. Leave the secret out to keep it private: sign-in
then uses the device flow.

Without a client ID the Connect to GitHub button is disabled and a pasted
token is the way in.

### GitHub Enterprise Server

Preferences ▸ Integrations ▸ GitHub Enterprise Server connects one server of
your own. Enter its address (e.g. `https://github.example.com`) and a
personal access token (Settings ▸ Developer settings) with the `repo`,
`read:org`, `workflow` and `write:public_key` scopes. Git Octa calls its REST
API at `<address>/api/v3`.

- Remotes on that host are recognized over HTTPS (on the same port) and SSH,
  and get the same Pull Requests and GitHub Issues sections, Clone list,
  Init and Preferences ▸ SSH ▸ Add to GitHub Enterprise Server as github.com.
- The saved token answers git's HTTPS prompts for that host.
- There is no browser sign-in, and the environment and GitHub CLI tokens
  aren't used for it.
- Pictures from the server aren't shown (the app only loads images from
  known hosts); people show an initial instead.

## Bitbucket

Preferences ▸ Integrations also connects Bitbucket Cloud (bitbucket.org) and
one Bitbucket Data Center server. Their remotes get the same Pull Requests
section, pull request view and Create Pull Request panel as GitHub's, and
the saved credentials answer git's HTTPS prompts for that host. There is no
Issues section: Bitbucket Cloud removed its issue tracker and its API in
August 2026, and Data Center has no issues of its own (both use Jira).

What differs from GitHub:

- Pull requests have no labels or assignees, so those fields and the
  "Assigned To Me" filter don't show. Saved filters use `@me`, which means
  your account on each remote's own host.
- "Close" is "Decline". Bitbucket Cloud can't reopen a declined pull
  request; Data Center can.
- Merge methods are the ones the target branch (Cloud) or repository (Data
  Center) allows: merge commit, squash, rebase or fast-forward.
- Data Center lists changed files without line counts, and shows its merge
  checks (approvals, builds, tasks) above the merge button.

### Bitbucket Cloud

- **API token**: create one at
  <https://id.atlassian.com/manage-profile/security/api-tokens> ("Create API
  token with scopes", app Bitbucket) with `read:user:bitbucket`,
  `read:workspace:bitbucket`, `read:project:bitbucket`,
  `read:repository:bitbucket`, `write:repository:bitbucket`,
  `admin:repository:bitbucket` (creating repositories from Init),
  `read:pullrequest:bitbucket`, `write:pullrequest:bitbucket`,
  `read:ssh-key:bitbucket` and `write:ssh-key:bitbucket` (Preferences ▸ SSH ▸
  Add to Bitbucket). Enter it with your Atlassian account's email: the REST
  API takes email and token, and git takes the token with the username
  `x-bitbucket-api-token-auth`.
- **Connect to Bitbucket** signs in through the browser with Git Octa's
  OAuth client. Access tokens last two hours; Git Octa refreshes them.

### Using your own OAuth client

Builds ship with Git Octa's client. To use your own (a fork, or a different
name on Bitbucket's consent screen):

1. In a Bitbucket workspace you administer, open Workspace settings ▸ Apps
   and features ▸ OAuth clients ▸ Create OAuth client.
2. Under **Authorization**, tick Authorization code (refresh tokens come with
   it) and add one callback URL: `http://127.0.0.1:47290/callback`. Git Octa
   sends no `redirect_uri`, so Bitbucket uses that URL, and the port is fixed
   (`GITOCTA_BITBUCKET_CALLBACK_PORT` changes it).
3. Under **Scopes**, tick Account read and write (write adds SSH keys),
   Workspace membership read, Projects read, Repositories admin (creating
   repositories from Init) and Pull requests write. Bitbucket Cloud has no
   issues API any more, so leave Issues off.
4. Start the app with its key and secret:

   ```bash
   GITOCTA_BITBUCKET_CLIENT_ID=<key> GITOCTA_BITBUCKET_CLIENT_SECRET=<secret> npm start
   ```

   or set them as `CLIENT_ID` and `CLIENT_SECRET` in `electron/hosting/bitbucket.js`.

Bitbucket needs the secret for every token request, so the button stays off
without one. As with GitHub, a secret shipped in a desktop app can be read out
of it.

**TODO: PKCE.** The sign-in sends no PKCE `code_challenge` yet. Bitbucket
Cloud's documentation doesn't say whether it supports PKCE (only Data Center's
does), and the only way to check is a real sign-in: send a `code_challenge`
(S256) with the authorize request, then confirm the token request fails with a
wrong `code_verifier` and succeeds with the right one. Add it once that's
confirmed. Until then, a process that takes port 47290 first can't catch the
code: Connect fails with "Port 47290 is in use" before the browser opens.

### Bitbucket Data Center

Enter the server's address (with its context path, if any, e.g.
`https://git.example.com/bitbucket`), your username and an HTTP access token
(Bitbucket profile ▸ Manage account ▸ HTTP access tokens) with Project read
and Repository write permissions. Remotes on that host, over HTTPS
(`…/scm/PROJECT/repo.git`) or SSH (`ssh://git@host:7999/project/repo.git`),
are recognized.

- Creating repositories from Init needs a token with Project admin and
  Repository admin. Init offers the projects you may create repositories in,
  and your personal project; a new repository follows its project's
  permissions, so there is no public / private choice.
- HTTP access tokens can't make changes on behalf of the user, so the server
  may refuse Preferences ▸ SSH ▸ Add to Bitbucket Data Center. Add the key
  under Manage account ▸ SSH keys then.

## GitLab

Preferences ▸ Integrations ▸ GitLab connects a gitlab.com account, and
GitLab Self-Managed one server of your own. Their projects' merge requests
show in the Pull Requests section and their issues in GitLab Issues, with the
same views as GitHub's, and the saved token answers git's HTTPS prompts for
that host (username `oauth2`).

- **Personal access token** with the `api` scope (the only one that writes
  merge requests, issues and SSH keys). Create it under Edit profile ▸ Access
  tokens. For Self-Managed, enter the server's address too, with its path if
  GitLab runs under one (e.g. `https://example.com/gitlab`).
- **Connect to GitLab** (gitlab.com only) signs in through the browser with
  PKCE, so no client secret is needed. Builds don't ship a GitLab OAuth
  application yet: create one (User settings ▸ Applications, not
  confidential, scope `api`, redirect URI `http://127.0.0.1:47291/callback`)
  and start the app with `GITOCTA_GITLAB_CLIENT_ID=<application id>`, or set
  `CLIENT_ID` in `electron/hosting/gitlab.js`. Access tokens last two hours;
  Git Octa refreshes them.

What differs from GitHub:

- A project with issues turned off has no Issues section.
- GitLab's REST API can't request changes, so a review is a comment or an
  approval.
- Merge methods follow the project: merge commit or fast-forward, and squash
  unless the project never squashes. "Rebase" isn't offered.

## Azure DevOps

Preferences ▸ Integrations ▸ Azure DevOps keeps an organization and a
personal access token (User settings ▸ Personal access tokens) with Code
(Read, write & manage) and Project and Team (Read). Azure Repos remotes
(`dev.azure.com`, `*.visualstudio.com` and their SSH addresses) get the Pull
Requests section and views; Clone and Init use that organization; and the
token answers git's HTTPS prompts. Remotes in other organizations work when
the token covers them.

- Work items stay in Azure Boards, so there is no Issues section.
- "Close" is "Abandon". Request Changes votes "Waiting for author".
- Files are listed without line counts, and reviewers come from the
  project's default team.
- Azure DevOps has no API for SSH keys: copy the public key from its
  Integrations page and add it under User settings ▸ SSH public keys.
- Azure DevOps Server (on-premises) isn't supported yet.

## Layout

- `electron/main.js` – start-up: sets up git and the credential helper, registers the handlers, opens the window
- `electron/window.js` – the window (crash and hang recovery, messages to the page); `electron/open-repos.js` – the
  repositories open in tabs and the `.git` watcher
- `electron/handlers/` – the page's IPC channels, one file per area (git, repositories, preferences, hosting, agents,
  dashboard, AI, reports…); `channel.js` checks every sender and wraps results
- `electron/external-tools.js` (terminals, editors), `electron/profiles.js`, `electron/ssh-keys.js`,
  `electron/git-executable.js`, `electron/fonts.js` – what the Preferences pages run
- `electron/ai.js` – AI providers and prompts; `electron/settings.js` – settings and encrypted API keys
- `electron/git.js` – every git operation the UI can run (argument-validated, no shell), put together from
  `electron/git/`: one module per domain (history, working copy, commits, branches, remotes, stash…), plus
  `run.js` (spawning git, timeouts, cancel), `validate.js` (argument checks) and `ops.js`, the operations the
  renderer can call
- `electron/askpass-server.js`, `electron/askpass.js` – credential prompts
- `electron/hosting.js` – pull requests and issues of the hosted remotes, from the providers in
  `electron/hosting/`: `github.js` (github.com and Enterprise Server), `gitlab.js` (gitlab.com and Self-Managed), `bitbucket.js` (Cloud),
  `bitbucket-dc.js` (Data Center) and `azure.js` (Azure DevOps), each with its API calls, sign-in and
  HTTPS credentials; `shared.js` has what they share (the browser sign-in, remote URL parsing)
- `src/` – React UI (`App.jsx` holds the shared state and wires the pieces below; `graph.js` lays out lanes)
- `src/hooks/` – state with its effects, one area each: the interface's preferences (`usePreferences`), the selection and open diff (`useSelection`), the open repository's data, tabs, theme, toasts, hosting, auto-fetch, search, keyboard shortcuts
- `src/storage.js` – the interface's preferences, saved in `settings.json` through the main process; `src/selection.js` – the graph's selection rules
- `src/actions/` – git actions by domain, `src/menus/` – context menus, `src/commands.jsx` – the command palette and shortcut handlers; all built from a `ctx` that `App.jsx` passes on each render

## Tests

```bash
npm test               # every suite
npm run test:git       # git layer, graph layout and diff parsing (temp repos)
npm run test:renderer  # the interface's pure helpers: graph layout, merge editor, diffs and more
npm run test:ui        # builds, then runs the UI tests (Playwright, tests/e2e/)
npm run test:coverage  # every suite, then what they ran of electron/ and src/
```

The UI tests' windows are invisible and never take the focus, so the computer stays usable while they run. `E2E_SHOW=1 npm run test:ui` shows them.

`npm run test:coverage` counts the main process and the interface, whose bundle is built unminified with source maps for it. It prints the least covered files and writes `tests/.out/coverage/index.html` (line by line) and `uncovered-functions.json`. `node scripts/coverage.mjs` prints the last run's report again.

The git suite uses `node:test`. Run one test by name; steps that build on each
other are grouped in a chain, so name the chain to run them:

```bash
node --test --test-name-pattern="Auto-Focus" tests/git-ops.test.mjs
```

Before committing, lint, format and type-check the code (CI checks all three):

```bash
npm run lint       # ESLint, including the React hooks rules
npm run format     # Prettier
npm run typecheck  # the IPC contract
```

`electron/ipc.d.ts` lists every IPC channel and its arguments. `npm run
typecheck` checks the handlers in `electron/handlers/`, the preload bridge and `src/api.js`
against it, and the git suite checks that every channel has a handler and
that every operation the renderer names exists.

The UI tests are Playwright specs in `tests/e2e/`, one file per feature. Each
file starts its own Git Octa on a fresh demo repository with a
password-protected local git server, under `tests/.out/e2e/<file>/`, with its
own data folder, global git config, GPG home and SSH key folder there, so your
settings, keys and saved credentials are never touched. The tests in a file run
in order and share that app; a failure stops only its own file. A file fails
too when the page logged an error or warning.

```bash
npx playwright test tests/e2e/stash.spec.mjs     # one feature (after npm run build)
npx playwright test -g "interactive rebase"      # tests by name
```

`tests/e2e/harness.mjs` holds the helpers the tests use (`run` and `waitFor`
evaluate in the page, `mainEval` in the main process, which answers native
dialogs). Screenshots and the app's log for each file are in its folder.
